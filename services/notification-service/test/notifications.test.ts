import request from 'supertest';
import { createLogger, makeEvent, RoutingKeys, signToken } from '@shopstream/common';
import { clearTestDb, startTestDb, stopTestDb } from '@shopstream/common/testing';
import { createApp } from '../src/app';
import { notificationHandler } from '../src/handler';
import { Notification } from '../src/notification';

const SECRET = 'test-jwt-secret-that-is-long-enough-1234';
const logger = createLogger('test');
const app = createApp({ jwtSecret: SECRET }, logger);
const handle = notificationHandler(logger);
const ALICE = '64b7f0c2a1b2c3d4e5f60001';
const BOB = '64b7f0c2a1b2c3d4e5f60002';
const token = (id: string) => `Bearer ${signToken({ id, email: 'x@test', role: 'customer' }, SECRET)}`;
const ORDER = '65b0000000000000000abc12';

beforeAll(startTestDb);
afterEach(clearTestDb);
afterAll(stopTestDb);

describe('notification consumer', () => {
  it('stores a readable message for each order event', async () => {
    await handle(makeEvent(RoutingKeys.OrderCreated, { orderId: ORDER, userId: ALICE, items: [{ productId: 'p', quantity: 1 }], totalCents: 2598 }, 'c'));
    await handle(makeEvent(RoutingKeys.OrderConfirmed, { orderId: ORDER, userId: ALICE, totalCents: 2598 }, 'c'));
    await handle(makeEvent(RoutingKeys.OrderStatusChanged, { orderId: ORDER, userId: ALICE, from: 'CONFIRMED', to: 'SHIPPED' }, 'c'));

    const titles = (await Notification.find({ userId: ALICE }).sort({ createdAt: 1 })).map((n) => n.title);
    expect(titles).toEqual(['Order received', 'Order confirmed', 'Order shipped']);
    expect((await Notification.findOne({ type: 'order.created' }))!.message).toBe('We received order #0ABC12 ($25.98) and are checking stock.');
  });

  it('IDEMPOTENT: the same event twice creates one notification', async () => {
    const event = makeEvent(RoutingKeys.OrderConfirmed, { orderId: ORDER, userId: ALICE, totalCents: 100 }, 'c');
    await handle(event);
    await handle(event);
    expect(await Notification.countDocuments()).toBe(1);
  });

  it('only one "cancelled" notification even if the compensation event follows', async () => {
    const cancel = () => makeEvent(RoutingKeys.OrderCancelled, { orderId: ORDER, userId: ALICE, items: [], stockWasReserved: true }, 'c');
    await handle(cancel());
    await handle(cancel());
    expect(await Notification.countDocuments()).toBe(1);
  });
});

describe('GET /api/notifications', () => {
  beforeEach(async () => {
    await handle(makeEvent(RoutingKeys.OrderConfirmed, { orderId: ORDER, userId: ALICE, totalCents: 100 }, 'c'));
    await handle(makeEvent(RoutingKeys.OrderRejected, { orderId: ORDER, userId: BOB, reason: 'Not enough stock' }, 'c'));
  });

  it('returns only my notifications with an unread count', async () => {
    const res = await request(app).get('/api/notifications').set('Authorization', token(ALICE));
    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(1);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({ title: 'Order confirmed', read: false, orderId: ORDER });
  });

  it('marks one as read, and refuses other people’s notifications', async () => {
    const bobsId = (await Notification.findOne({ userId: BOB }))!._id.toString();
    const alicesId = (await Notification.findOne({ userId: ALICE }))!._id.toString();

    expect((await request(app).patch(`/api/notifications/${bobsId}/read`).set('Authorization', token(ALICE))).status).toBe(404);
    const res = await request(app).patch(`/api/notifications/${alicesId}/read`).set('Authorization', token(ALICE));
    expect(res.body.read).toBe(true);
    expect((await request(app).get('/api/notifications').set('Authorization', token(ALICE))).body.unreadCount).toBe(0);
  });

  it('needs a login', async () => {
    expect((await request(app).get('/api/notifications')).status).toBe(401);
  });
});
