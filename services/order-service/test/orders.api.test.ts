import mongoose from 'mongoose';
import request from 'supertest';
import { createLogger, outboxModel } from '@shopstream/common';
import { clearTestDb, startTestDb, stopTestDb } from '@shopstream/common/testing';
import { createApp } from '../src/app';
import { Cart } from '../src/models/cart';
import { Order } from '../src/models/order';
import { ADMIN, ALICE, BOB, bearer, fakeCatalog, LAMP, MUG, OLD, SECRET } from './helpers';

const catalog = fakeCatalog();
const app = createApp({ jwtSecret: SECRET }, catalog, createLogger('test'));
const alice = bearer(ALICE);
const bob = bearer(BOB);

beforeAll(startTestDb);
afterEach(async () => {
  await clearTestDb();
  catalog.products.get(MUG)!.priceCents = 1299;
  catalog.products.get(MUG)!.stock = 10;
});
afterAll(stopTestDb);

const putItem = (token: string, productId: string, quantity: number) =>
  request(app).put(`/api/cart/items/${productId}`).set('Authorization', token).send({ quantity });
const outbox = () => outboxModel(mongoose.connection).find().sort({ createdAt: 1 }).lean();

async function placeOrder(token = alice, key?: string) {
  const req = request(app).post('/api/orders').set('Authorization', token);
  if (key) req.set('Idempotency-Key', key);
  return req;
}

describe('cart', () => {
  it('adds, changes and removes items, always with live prices', async () => {
    await putItem(alice, MUG, 2);
    await putItem(alice, LAMP, 1);
    let res = await putItem(alice, MUG, 3);
    expect(res.body.items.map((i: { productId: string; quantity: number }) => [i.productId, i.quantity])).toEqual([[MUG, 3], [LAMP, 1]]);
    expect(res.body.totalCents).toBe(3 * 1299 + 3999);

    catalog.products.get(MUG)!.priceCents = 1000; // price changes in the catalogue...
    res = await request(app).get('/api/cart').set('Authorization', alice);
    expect(res.body.totalCents).toBe(3 * 1000 + 3999); // ...and the cart shows the new price

    res = await putItem(alice, MUG, 0);
    expect(res.body.items).toHaveLength(1);
  });

  it('rejects unavailable products and bad quantities', async () => {
    expect((await putItem(alice, OLD, 1)).status).toBe(400);
    expect((await putItem(alice, '65a0000000000000000000ff', 1)).status).toBe(400);
    expect((await putItem(alice, MUG, 100)).status).toBe(400);
    expect((await putItem(alice, 'bad-id', 1)).status).toBe(400);
  });

  it('is only for logged-in customers', async () => {
    expect((await request(app).get('/api/cart')).status).toBe(401);
    expect((await request(app).get('/api/cart').set('Authorization', ADMIN)).status).toBe(403);
  });

  it('each customer has their own cart', async () => {
    await putItem(alice, MUG, 2);
    expect((await request(app).get('/api/cart').set('Authorization', bob)).body.items).toEqual([]);
  });
});

describe('POST /api/orders', () => {
  it('creates a PENDING order with catalogue prices, queues order.created and empties the cart', async () => {
    await putItem(alice, MUG, 2);
    await putItem(alice, LAMP, 1);

    const res = await placeOrder();

    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/api/orders/${res.body.id}`);
    expect(res.body).toMatchObject({ status: 'PENDING', totalCents: 2 * 1299 + 3999, userId: ALICE });
    expect(res.body.items[0]).toMatchObject({ name: 'Mug', unitPriceCents: 1299, quantity: 2, lineTotalCents: 2598, categoryName: 'Home' });
    const [event] = await outbox();
    expect(event.routingKey).toBe('order.created');
    expect(event.event.data).toEqual({ orderId: res.body.id, userId: ALICE, totalCents: 6597, items: [{ productId: MUG, quantity: 2 }, { productId: LAMP, quantity: 1 }] });
    expect((await Cart.findOne({ userId: ALICE }))!.items).toHaveLength(0);
  });

  it('the same Idempotency-Key twice creates only one order', async () => {
    await putItem(alice, MUG, 1);
    const first = await placeOrder(alice, 'checkout-abc-123');
    const second = await placeOrder(alice, 'checkout-abc-123');
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(await Order.countDocuments()).toBe(1);
    expect(await outbox()).toHaveLength(1);
  });

  it('rejects an empty cart (400) and obviously missing stock (409)', async () => {
    expect((await placeOrder()).status).toBe(400);
    await putItem(alice, LAMP, 1);
    catalog.products.get(LAMP)!.stock = 0;
    const res = await placeOrder();
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('Lamp');
    catalog.products.get(LAMP)!.stock = 1;
  });

  it('admins cannot place orders', async () => {
    expect((await placeOrder(ADMIN)).status).toBe(403);
  });
});

describe('reading orders', () => {
  it('customers see only their own orders; admins see all and can filter', async () => {
    await putItem(alice, MUG, 1);
    const a = (await placeOrder(alice)).body;
    await putItem(bob, MUG, 1);
    await placeOrder(bob);

    const mine = await request(app).get('/api/orders').set('Authorization', alice);
    expect(mine.body.items.map((o: { id: string }) => o.id)).toEqual([a.id]);
    expect((await request(app).get(`/api/orders/${a.id}`).set('Authorization', bob)).status).toBe(404); // not 403: no probing
    expect((await request(app).get('/api/orders').set('Authorization', ADMIN)).body.total).toBe(2);
    expect((await request(app).get('/api/orders?status=CONFIRMED').set('Authorization', ADMIN)).body.total).toBe(0);
    expect((await request(app).get('/api/orders?status=WRONG').set('Authorization', ADMIN)).status).toBe(400);
  });
});

describe('cancel and admin status changes', () => {
  async function orderWithStatus(status: string) {
    await putItem(alice, MUG, 1);
    const { body } = await placeOrder();
    await Order.updateOne({ _id: body.id }, { status });
    await outboxModel(mongoose.connection).deleteMany({});
    return body.id as string;
  }

  it('the owner can cancel a confirmed order: order.cancelled says stock was reserved', async () => {
    const id = await orderWithStatus('CONFIRMED');
    const res = await request(app).post(`/api/orders/${id}/cancel`).set('Authorization', alice);
    expect(res.body.status).toBe('CANCELLED');
    const [event] = await outbox();
    expect(event.routingKey).toBe('order.cancelled');
    expect(event.event.data).toMatchObject({ orderId: id, stockWasReserved: true, items: [{ productId: MUG, quantity: 1 }] });
  });

  it('cannot cancel a shipped order or someone else’s order', async () => {
    const id = await orderWithStatus('SHIPPED');
    expect((await request(app).post(`/api/orders/${id}/cancel`).set('Authorization', alice)).status).toBe(409);
    expect((await request(app).post(`/api/orders/${id}/cancel`).set('Authorization', bob)).status).toBe(404);
  });

  it('admin moves CONFIRMED → SHIPPED → DELIVERED, but no skipping', async () => {
    const id = await orderWithStatus('CONFIRMED');
    const ship = (s: string, token = ADMIN) => request(app).patch(`/api/orders/${id}/status`).set('Authorization', token).send({ status: s });

    expect((await ship('DELIVERED')).status).toBe(409);
    expect((await ship('SHIPPED', alice)).status).toBe(403);
    expect((await ship('SHIPPED')).body.status).toBe('SHIPPED');
    expect((await ship('DELIVERED')).body.status).toBe('DELIVERED');
    expect((await outbox()).map((e) => e.event.data)).toEqual([
      { orderId: id, userId: ALICE, from: 'CONFIRMED', to: 'SHIPPED' },
      { orderId: id, userId: ALICE, from: 'SHIPPED', to: 'DELIVERED' },
    ]);
    const order = await request(app).get(`/api/orders/${id}`).set('Authorization', alice);
    expect(order.body.statusHistory.map((h: { status: string }) => h.status)).toEqual(['PENDING', 'SHIPPED', 'DELIVERED']);
  });
});
