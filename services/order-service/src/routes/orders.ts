import mongoose from 'mongoose';
import { Router } from 'express';
import {
  BadRequestError,
  ConflictError,
  enqueueEvent,
  makeEvent,
  NotFoundError,
  requireAuth,
  requireRole,
  RoutingKeys,
  validate,
} from '@shopstream/common';
import type { CatalogClient } from '../catalogClient';
import { Cart } from '../models/cart';
import { Order, toOrderDto, type OrderDoc } from '../models/order';
import { adminStatusBody, idempotencyKey, idParams, listOrdersQuery } from '../schemas';
import { canTransition, statusesThatCanBecome, type OrderStatus } from '../stateMachine';

export function orderRoutes(jwtSecret: string, catalog: CatalogClient) {
  const router = Router();
  router.use('/orders', requireAuth(jwtSecret));
  const conn = mongoose.connection;

  /**
   * POST /api/orders — check out the cart.
   * Returns 201 with status PENDING right away; the stock decision arrives later through events.
   * In ONE transaction: save the order, queue order.created (outbox), empty the cart.
   */
  router.post('/orders', requireRole('customer'), async (req, res) => {
    const userId = req.user!.id;
    const keyHeader = req.get('idempotency-key');
    const key = keyHeader === undefined ? undefined : idempotencyKey.parse(keyHeader);
    if (key) {
      const existing = await Order.findOne({ userId, idempotencyKey: key }).lean();
      if (existing) return res.status(200).json(toOrderDto(existing as unknown as OrderDoc)); // same click again
    }

    const cart = await Cart.findOne({ userId }).lean();
    if (!cart || cart.items.length === 0) throw new BadRequestError('Your cart is empty.');

    // Real prices from the catalogue: whatever the browser shows is never trusted.
    const products = await catalog.getProducts(cart.items.map((i) => i.productId), req.correlationId);
    const items = cart.items.map((i) => {
      const p = products.find((x) => x.id === i.productId);
      if (!p || !p.active) throw new ConflictError('A product in your cart is no longer available.');
      if (p.stock < i.quantity) throw new ConflictError(`Only ${p.stock} left of "${p.name}".`); // early, friendly check
      return { productId: p.id, name: p.name, categoryName: p.categoryName, unitPriceCents: p.priceCents, quantity: i.quantity };
    });
    const totalCents = items.reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0);

    const session = await mongoose.startSession();
    let order!: OrderDoc;
    try {
      await session.withTransaction(async () => {
        const [created] = await Order.create(
          [{ userId, items, totalCents, status: 'PENDING', statusHistory: [{ status: 'PENDING', at: new Date() }], idempotencyKey: key }],
          { session },
        );
        order = created.toObject() as unknown as OrderDoc; // a plain object, not a live Mongoose document
        await enqueueEvent(
          conn,
          makeEvent(
            RoutingKeys.OrderCreated,
            { orderId: order._id.toString(), userId, totalCents, items: items.map(({ productId, quantity }) => ({ productId, quantity })) },
            req.correlationId,
          ),
          session,
        );
        await Cart.updateOne({ userId }, { $set: { items: [] } }, { session });
      });
    } catch (err) {
      // Two requests with the same key at the same moment: the unique index lets only one win.
      if ((err as { code?: number }).code === 11000 && key) {
        const existing = await Order.findOne({ userId, idempotencyKey: key }).lean();
        if (existing) return res.status(200).json(toOrderDto(existing as unknown as OrderDoc));
      }
      throw err;
    } finally {
      await session.endSession();
    }
    res.status(201).location(`/api/orders/${order._id}`).json(toOrderDto(order));
  });

  // GET /api/orders — customers: their own; admins: everyone's (optionally by status)
  router.get('/orders', validate({ query: listOrdersQuery }), async (req, res) => {
    const { status, page, limit } = res.locals.query;
    const filter: Record<string, unknown> = req.user!.role === 'admin' ? {} : { userId: req.user!.id };
    if (status) filter.status = status;
    const [items, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    res.json({ items: items.map((o) => toOrderDto(o as unknown as OrderDoc)), page, limit, total });
  });

  /** Someone else's order is "not found" (404), so ids of other people's orders can't be probed. */
  async function findVisibleOrder(id: string, user: { id: string; role: string }) {
    const order = await Order.findById(id).lean();
    if (!order || (user.role !== 'admin' && order.userId !== user.id)) throw new NotFoundError('Order not found.');
    return order as unknown as OrderDoc;
  }

  router.get('/orders/:id', validate({ params: idParams }), async (req, res) => {
    res.json(toOrderDto(await findVisibleOrder(res.locals.params.id, req.user!)));
  });

  /**
   * Changes status atomically: the update only matches if the order is STILL in an allowed status,
   * so two simultaneous changes (e.g. cancel vs. stock.reserved) can't both win.
   */
  async function moveStatus(orderId: string, to: OrderStatus, extraFilter: Record<string, unknown>, buildEvent: (before: OrderDoc) => ReturnType<typeof makeEvent>) {
    const session = await mongoose.startSession();
    try {
      let updated: OrderDoc | null = null;
      await session.withTransaction(async () => {
        const before = (await Order.findOneAndUpdate(
          { _id: orderId, status: { $in: statusesThatCanBecome(to) }, ...extraFilter },
          { $set: { status: to }, $push: { statusHistory: { status: to, at: new Date() } } },
          { session, new: false },
        ).lean()) as unknown as OrderDoc | null;
        if (!before) return;
        await enqueueEvent(conn, buildEvent(before), session);
        updated = { ...before, status: to } as unknown as OrderDoc;
      });
      return updated as unknown as OrderDoc | null;
    } finally {
      await session.endSession();
    }
  }

  // POST /api/orders/:id/cancel — the owner may cancel until it is shipped
  router.post('/orders/:id/cancel', requireRole('customer'), validate({ params: idParams }), async (req, res) => {
    const order = await findVisibleOrder(res.locals.params.id, req.user!);
    if (!canTransition(order.status as OrderStatus, 'CANCELLED')) throw new ConflictError(`A ${order.status} order cannot be cancelled.`);
    const updated = await moveStatus(order._id.toString(), 'CANCELLED', { userId: req.user!.id }, (before) =>
      makeEvent(
        RoutingKeys.OrderCancelled,
        {
          orderId: before._id.toString(),
          userId: before.userId,
          items: before.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          stockWasReserved: before.status === 'CONFIRMED',
        },
        req.correlationId,
      ),
    );
    if (!updated) throw new ConflictError('The order changed in the meantime. Please refresh.');
    res.json(toOrderDto(await findVisibleOrder(order._id.toString(), req.user!)));
  });

  // PATCH /api/orders/:id/status — admin marks SHIPPED, then DELIVERED
  router.patch('/orders/:id/status', requireRole('admin'), validate({ params: idParams, body: adminStatusBody }), async (req, res) => {
    const { id } = res.locals.params;
    const to = res.locals.body.status as OrderStatus;
    const order = await findVisibleOrder(id, req.user!);
    if (!canTransition(order.status as OrderStatus, to)) throw new ConflictError(`Cannot move an order from ${order.status} to ${to}.`);
    const updated = await moveStatus(id, to, {}, (before) =>
      makeEvent(RoutingKeys.OrderStatusChanged, { orderId: id, userId: before.userId, from: before.status, to }, req.correlationId),
    );
    if (!updated) throw new ConflictError('The order changed in the meantime. Please refresh.');
    res.json(toOrderDto(await findVisibleOrder(id, req.user!)));
  });

  return router;
}
