import mongoose from 'mongoose';
import {
  enqueueEvent,
  makeEvent,
  markProcessed,
  RoutingKeys,
  type EventData,
  type EventEnvelope,
  type EventHandler,
} from '@shopstream/common';
import { Product } from '../models/product';
import { Reservation } from '../models/reservation';

/** Adds up quantities per product (the same product could appear twice in one order). */
function totalsByProduct(items: { productId: string; quantity: number }[]) {
  const totals = new Map<string, number>();
  for (const i of items) totals.set(i.productId, (totals.get(i.productId) ?? 0) + i.quantity);
  return totals;
}

/**
 * order.created → try to reserve stock for EVERY item, all or nothing.
 *
 * Everything happens in ONE MongoDB transaction:
 *   1. remember the eventId (unique index) — if it was seen before, stop: this is a duplicate delivery
 *   2. check stock; if anything is short → queue stock.failed and change nothing else
 *   3. otherwise decrement each product with a guard (stock >= qty), save the reservation, queue stock.reserved
 * If anything throws, the whole transaction is rolled back and the message is retried later.
 */
export async function reserveStock(event: EventEnvelope<typeof RoutingKeys.OrderCreated>) {
  const { orderId, items } = event.data;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (!(await markProcessed(mongoose.connection, event, session))) return; // duplicate event
      if (await Reservation.exists({ orderId }).session(session)) return; // this order was already reserved

      const wanted = totalsByProduct(items);
      const products = await Product.find({ _id: { $in: [...wanted.keys()] } }).session(session);
      const shortages: EventData<typeof RoutingKeys.StockFailed>['items'] = [];
      for (const [productId, requested] of wanted) {
        const p = products.find((x) => x._id.toString() === productId);
        const available = p && p.active ? p.stock : 0;
        if (available < requested) shortages.push({ productId, requested, available });
      }

      if (shortages.length > 0) {
        await enqueueEvent(
          mongoose.connection,
          makeEvent(RoutingKeys.StockFailed, { orderId, reason: 'Not enough stock', items: shortages }, event.correlationId),
          session,
        );
        return;
      }

      for (const [productId, quantity] of wanted) {
        // The guard makes the decrement safe even if stock changed since we read it.
        const r = await Product.updateOne({ _id: productId, stock: { $gte: quantity } }, { $inc: { stock: -quantity } }, { session });
        if (r.modifiedCount !== 1) throw new Error(`Stock for ${productId} changed during reservation`); // → rollback + retry
      }
      await Reservation.create([{ orderId, items: [...wanted].map(([productId, quantity]) => ({ productId, quantity })) }], { session });
      await enqueueEvent(mongoose.connection, makeEvent(RoutingKeys.StockReserved, { orderId }, event.correlationId), session);
    });
  } finally {
    await session.endSession();
  }
}

/** order.cancelled → give back the stock of this order's reservation (if there is one). */
export async function releaseStock(event: EventEnvelope<typeof RoutingKeys.OrderCancelled>) {
  const { orderId } = event.data;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (!(await markProcessed(mongoose.connection, event, session))) return;
      const reservation = await Reservation.findOneAndUpdate({ orderId, status: 'RESERVED' }, { $set: { status: 'RELEASED' } }, { session, new: true });
      if (!reservation) return; // nothing was reserved (yet) — order-service handles a late reservation
      for (const item of reservation.items) {
        await Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } }, { session });
      }
      await enqueueEvent(mongoose.connection, makeEvent(RoutingKeys.StockReleased, { orderId }, event.correlationId), session);
    });
  } finally {
    await session.endSession();
  }
}

/** The handler given to consume(): routes each event type to its function. */
export const catalogEventHandler: EventHandler = async (event) => {
  switch (event.type) {
    case RoutingKeys.OrderCreated:
      return reserveStock(event as EventEnvelope<typeof RoutingKeys.OrderCreated>);
    case RoutingKeys.OrderCancelled:
      return releaseStock(event as EventEnvelope<typeof RoutingKeys.OrderCancelled>);
    default:
      return; // not interesting for the catalog
  }
};
