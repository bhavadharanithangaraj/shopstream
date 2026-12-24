import mongoose from 'mongoose';
import { enqueueEvent, makeEvent, markProcessed, RoutingKeys, type EventEnvelope, type EventHandler } from '@shopstream/common';
import { Order, type OrderDoc } from '../models/order';

/**
 * Reacts to the catalogue's answer. Each handler runs in ONE transaction:
 * remember the eventId (idempotency) + change the order + queue the next event (outbox).
 */
async function inTransaction(event: EventEnvelope, work: (session: mongoose.ClientSession) => Promise<void>) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (!(await markProcessed(mongoose.connection, event, session))) return; // duplicate delivery: do nothing
      await work(session);
    });
  } finally {
    await session.endSession();
  }
}

export async function onStockReserved(event: EventEnvelope<typeof RoutingKeys.StockReserved>) {
  await inTransaction(event, async (session) => {
    const order = (await Order.findById(event.data.orderId).session(session).lean()) as unknown as OrderDoc | null;
    if (!order) return;

    if (order.status === 'PENDING') {
      await Order.updateOne(
        { _id: order._id, status: 'PENDING' },
        { $set: { status: 'CONFIRMED' }, $push: { statusHistory: { status: 'CONFIRMED', at: new Date() } } },
        { session },
      );
      await enqueueEvent(
        mongoose.connection,
        makeEvent(RoutingKeys.OrderConfirmed, { orderId: order._id.toString(), userId: order.userId, totalCents: order.totalCents }, event.correlationId),
        session,
      );
    } else if (order.status === 'CANCELLED') {
      // COMPENSATION: the customer cancelled while stock was still being reserved.
      // Ask the catalogue (again) to release it, so no stock stays locked for a cancelled order.
      await enqueueEvent(
        mongoose.connection,
        makeEvent(
          RoutingKeys.OrderCancelled,
          {
            orderId: order._id.toString(),
            userId: order.userId,
            items: order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
            stockWasReserved: true,
          },
          event.correlationId,
        ),
        session,
      );
    }
  });
}

export async function onStockFailed(event: EventEnvelope<typeof RoutingKeys.StockFailed>) {
  await inTransaction(event, async (session) => {
    const order = await Order.findOneAndUpdate(
      { _id: event.data.orderId, status: 'PENDING' },
      { $set: { status: 'REJECTED' }, $push: { statusHistory: { status: 'REJECTED', at: new Date(), reason: event.data.reason } } },
      { session, new: true },
    ).lean();
    if (!order) return; // already cancelled (or unknown): nothing to do
    await enqueueEvent(
      mongoose.connection,
      makeEvent(RoutingKeys.OrderRejected, { orderId: order._id.toString(), userId: order.userId, reason: event.data.reason }, event.correlationId),
      session,
    );
  });
}

export const orderEventHandler: EventHandler = async (event) => {
  if (event.type === RoutingKeys.StockReserved) return onStockReserved(event as EventEnvelope<typeof RoutingKeys.StockReserved>);
  if (event.type === RoutingKeys.StockFailed) return onStockFailed(event as EventEnvelope<typeof RoutingKeys.StockFailed>);
};
