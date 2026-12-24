import mongoose from 'mongoose';
import { makeEvent, outboxModel, RoutingKeys } from '@shopstream/common';
import { clearTestDb, startTestDb, stopTestDb } from '@shopstream/common/testing';
import { onStockFailed, onStockReserved, orderEventHandler } from '../src/events/handlers';
import { Order } from '../src/models/order';
import type { OrderStatus } from '../src/stateMachine';
import { ALICE, MUG } from './helpers';

beforeAll(startTestDb);
afterEach(clearTestDb);
afterAll(stopTestDb);

async function pendingOrder(status: OrderStatus = 'PENDING') {
  const o = await Order.create({
    userId: ALICE,
    items: [{ productId: MUG, name: 'Mug', categoryName: 'Home', unitPriceCents: 1299, quantity: 2 }],
    totalCents: 2598,
    status,
    statusHistory: [{ status: 'PENDING', at: new Date() }],
  });
  return o._id.toString();
}
const outboxTypes = async () => (await outboxModel(mongoose.connection).find().sort({ createdAt: 1 }).lean()).map((r) => r.routingKey);

describe('order-service event handlers', () => {
  it('stock.reserved confirms a pending order and queues order.confirmed', async () => {
    const id = await pendingOrder();
    await onStockReserved(makeEvent(RoutingKeys.StockReserved, { orderId: id }, 'c1'));
    expect((await Order.findById(id))!.status).toBe('CONFIRMED');
    expect(await outboxTypes()).toEqual(['order.confirmed']);
  });

  it('IDEMPOTENT: the same stock.reserved twice changes the order once', async () => {
    const id = await pendingOrder();
    const event = makeEvent(RoutingKeys.StockReserved, { orderId: id }, 'c1');
    await orderEventHandler(event);
    await orderEventHandler(event);
    expect((await Order.findById(id))!.statusHistory.map((h) => h.status)).toEqual(['PENDING', 'CONFIRMED']);
    expect(await outboxTypes()).toEqual(['order.confirmed']);
  });

  it('stock.failed rejects the order with the reason', async () => {
    const id = await pendingOrder();
    await onStockFailed(makeEvent(RoutingKeys.StockFailed, { orderId: id, reason: 'Not enough stock', items: [] }, 'c1'));
    const order = (await Order.findById(id))!;
    expect(order.status).toBe('REJECTED');
    expect(order.statusHistory.at(-1)!.reason).toBe('Not enough stock');
    expect(await outboxTypes()).toEqual(['order.rejected']);
  });

  it('COMPENSATION: stock reserved for an already-cancelled order is released again', async () => {
    const id = await pendingOrder('CANCELLED');
    await onStockReserved(makeEvent(RoutingKeys.StockReserved, { orderId: id }, 'c1'));
    expect((await Order.findById(id))!.status).toBe('CANCELLED');
    const [event] = await outboxModel(mongoose.connection).find().lean();
    expect(event.routingKey).toBe('order.cancelled');
    expect(event.event.data).toMatchObject({ orderId: id, stockWasReserved: true });
  });

  it('stock.failed for a cancelled order does nothing', async () => {
    const id = await pendingOrder('CANCELLED');
    await onStockFailed(makeEvent(RoutingKeys.StockFailed, { orderId: id, reason: 'x', items: [] }, 'c1'));
    expect(await outboxTypes()).toEqual([]);
  });
});
