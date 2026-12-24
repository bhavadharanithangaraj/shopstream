import type { Channel, ConsumeMessage } from 'amqplib';
import mongoose from 'mongoose';
import { createLogger, handleDelivery, makeEvent, outboxModel, Queues, RoutingKeys, type EventEnvelope } from '@shopstream/common';
import { clearTestDb, startTestDb, stopTestDb } from '@shopstream/common/testing';
import { catalogEventHandler } from '../src/events/handlers';
import { Category } from '../src/models/category';
import { Product } from '../src/models/product';
import { Reservation } from '../src/models/reservation';

/**
 * The catalog's RabbitMQ consumer, tested with a MOCKED channel (no RabbitMQ needed)
 * and a real MongoDB (so the transactions and unique indexes really run).
 */
const logger = createLogger('test');
const QUEUE = Queues.CatalogOrderEvents;

function mockChannel() {
  return { ack: jest.fn(), nack: jest.fn(), sendToQueue: jest.fn() } as unknown as Channel & { ack: jest.Mock; sendToQueue: jest.Mock };
}

function deliver(ch: Channel, event: EventEnvelope, attempt = 1) {
  const msg = {
    content: Buffer.from(JSON.stringify(event)),
    fields: {},
    properties: { headers: { 'x-attempt': attempt }, messageId: event.eventId },
  } as unknown as ConsumeMessage;
  return handleDelivery(ch, QUEUE, msg, catalogEventHandler, logger);
}

const outboxTypes = async () => (await outboxModel(mongoose.connection).find().sort({ createdAt: 1 }).lean()).map((r) => r.routingKey);
const stockOf = async (id: unknown) => (await Product.findById(id))!.stock;

let mug: { _id: mongoose.Types.ObjectId };
let lamp: { _id: mongoose.Types.ObjectId };

beforeAll(startTestDb);
beforeEach(async () => {
  const cat = await Category.create({ name: 'Home', slug: 'home' });
  mug = await Product.create({ name: 'Mug', priceCents: 1200, stock: 5, categoryId: cat._id });
  lamp = await Product.create({ name: 'Lamp', priceCents: 4000, stock: 1, categoryId: cat._id });
});
afterEach(clearTestDb);
afterAll(stopTestDb);

const orderCreated = (items: { productId: string; quantity: number }[], orderId = 'order-1') =>
  makeEvent(RoutingKeys.OrderCreated, { orderId, userId: 'u1', items, totalCents: 0 }, 'corr-1');

describe('catalog consumer: order.created', () => {
  it('reserves stock for all items, saves the reservation and queues stock.reserved', async () => {
    const ch = mockChannel();
    const outcome = await deliver(ch, orderCreated([{ productId: mug._id.toString(), quantity: 2 }, { productId: lamp._id.toString(), quantity: 1 }]));

    expect(outcome).toBe('ack');
    expect(ch.ack).toHaveBeenCalledTimes(1);
    expect(await stockOf(mug._id)).toBe(3);
    expect(await stockOf(lamp._id)).toBe(0);
    expect(await Reservation.countDocuments({ orderId: 'order-1', status: 'RESERVED' })).toBe(1);
    expect(await outboxTypes()).toEqual(['stock.reserved']);
  });

  it('IDEMPOTENT: the same event delivered twice reserves only once', async () => {
    const ch = mockChannel();
    const event = orderCreated([{ productId: mug._id.toString(), quantity: 2 }]);

    await deliver(ch, event);
    await deliver(ch, event); // e.g. RabbitMQ redelivered after a crash before the ack

    expect(await stockOf(mug._id)).toBe(3); // not 1
    expect(await outboxTypes()).toEqual(['stock.reserved']);
    expect(ch.ack).toHaveBeenCalledTimes(2); // both deliveries are acked
  });

  it('a second event for the same order (different eventId) does not reserve again', async () => {
    const ch = mockChannel();
    await deliver(ch, orderCreated([{ productId: mug._id.toString(), quantity: 2 }]));
    await deliver(ch, orderCreated([{ productId: mug._id.toString(), quantity: 2 }]));
    expect(await stockOf(mug._id)).toBe(3);
  });

  it('all or nothing: if one item is short, nothing is reserved and stock.failed is queued', async () => {
    const ch = mockChannel();
    await deliver(ch, orderCreated([{ productId: mug._id.toString(), quantity: 2 }, { productId: lamp._id.toString(), quantity: 3 }]));

    expect(await stockOf(mug._id)).toBe(5); // untouched
    expect(await stockOf(lamp._id)).toBe(1);
    expect(await Reservation.countDocuments()).toBe(0);
    const [failed] = await outboxModel(mongoose.connection).find().lean();
    expect(failed.routingKey).toBe('stock.failed');
    expect(failed.event.data).toMatchObject({ orderId: 'order-1', items: [{ productId: lamp._id.toString(), requested: 3, available: 1 }] });
  });

  it('adds up the same product appearing twice in one order', async () => {
    await deliver(mockChannel(), orderCreated([{ productId: lamp._id.toString(), quantity: 1 }, { productId: lamp._id.toString(), quantity: 1 }]));
    expect(await stockOf(lamp._id)).toBe(1);
    expect(await outboxTypes()).toEqual(['stock.failed']);
  });

  it('two orders racing for the last item: exactly one wins', async () => {
    const ch = mockChannel();
    await Promise.all([
      deliver(ch, orderCreated([{ productId: lamp._id.toString(), quantity: 1 }], 'order-a')),
      deliver(ch, orderCreated([{ productId: lamp._id.toString(), quantity: 1 }], 'order-b')),
    ]);
    expect(await stockOf(lamp._id)).toBe(0);
    expect(await Reservation.countDocuments()).toBe(1);
  });

  it('a handler error goes to the retry queue and the database is unchanged', async () => {
    const ch = mockChannel();
    const spy = jest.spyOn(Reservation, 'create').mockRejectedValueOnce(new Error('disk full'));

    const outcome = await deliver(ch, orderCreated([{ productId: mug._id.toString(), quantity: 2 }]));

    expect(outcome).toBe('retry');
    expect(ch.sendToQueue.mock.calls[0][0]).toBe(`${QUEUE}.retry`);
    expect(await stockOf(mug._id)).toBe(5); // the transaction was rolled back
    expect(await outboxTypes()).toEqual([]);
    spy.mockRestore();

    // The retried delivery (attempt 2) then succeeds.
    expect(await deliver(ch, JSON.parse(ch.sendToQueue.mock.calls[0][1].toString()), 2)).toBe('ack');
    expect(await stockOf(mug._id)).toBe(3);
  });
});

describe('catalog consumer: order.cancelled', () => {
  it('gives the reserved stock back once', async () => {
    const ch = mockChannel();
    await deliver(ch, orderCreated([{ productId: mug._id.toString(), quantity: 2 }]));
    const cancel = makeEvent(RoutingKeys.OrderCancelled, { orderId: 'order-1', userId: 'u1', items: [], stockWasReserved: true }, 'corr-2');

    await deliver(ch, cancel);
    await deliver(ch, makeEvent(RoutingKeys.OrderCancelled, { orderId: 'order-1', userId: 'u1', items: [], stockWasReserved: true }, 'corr-3'));

    expect(await stockOf(mug._id)).toBe(5);
    expect((await Reservation.findOne({ orderId: 'order-1' }))!.status).toBe('RELEASED');
    expect(await outboxTypes()).toEqual(['stock.reserved', 'stock.released']);
  });

  it('does nothing if nothing was reserved', async () => {
    await deliver(mockChannel(), makeEvent(RoutingKeys.OrderCancelled, { orderId: 'nope', userId: 'u1', items: [], stockWasReserved: false }, 'c'));
    expect(await outboxTypes()).toEqual([]);
  });
});
