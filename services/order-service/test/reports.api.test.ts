import request from 'supertest';
import { createLogger } from '@shopstream/common';
import { clearTestDb, startTestDb, stopTestDb } from '@shopstream/common/testing';
import { createApp } from '../src/app';
import { Order } from '../src/models/order';
import type { OrderStatus } from '../src/stateMachine';
import { ADMIN, ALICE, bearer, fakeCatalog, SECRET } from './helpers';

const app = createApp({ jwtSecret: SECRET }, fakeCatalog(), createLogger('test'));

beforeAll(startTestDb);
afterAll(stopTestDb);
afterEach(clearTestDb);

const item = (productId: string, name: string, categoryName: string, unitPriceCents: number, quantity: number) => ({
  productId,
  name,
  categoryName,
  unitPriceCents,
  quantity,
});

async function order(day: string, status: OrderStatus, items: ReturnType<typeof item>[]) {
  const totalCents = items.reduce((s, i) => s + i.unitPriceCents * i.quantity, 0);
  // timestamps: false so we can set createdAt ourselves
  await Order.create([{ userId: ALICE, items, totalCents, status, statusHistory: [], createdAt: new Date(`${day}T10:00:00Z`) }], {
    timestamps: false,
  });
}

beforeEach(async () => {
  await order('2026-12-01', 'CONFIRMED', [item('mug', 'Mug', 'Home', 1000, 2), item('book', 'Book', 'Books', 3000, 1)]); // 5000
  await order('2026-12-01', 'DELIVERED', [item('mug', 'Mug', 'Home', 1000, 1)]); // 1000
  await order('2026-12-03', 'SHIPPED', [item('lamp', 'Lamp', 'Home', 4000, 1)]); // 4000
  await order('2026-12-03', 'CANCELLED', [item('lamp', 'Lamp', 'Home', 4000, 5)]); // not a sale
  await order('2026-12-02', 'REJECTED', [item('book', 'Book', 'Books', 3000, 9)]); // not a sale
  await order('2026-11-15', 'CONFIRMED', [item('book', 'Book', 'Books', 3000, 1)]); // outside the range
});

const range = '?from=2026-12-01&to=2026-12-03';

describe('reports (aggregation pipelines)', () => {
  it('sales per day: sums sales only, fills days without sales with 0', async () => {
    const res = await request(app).get(`/api/reports/sales-per-day${range}`).set('Authorization', ADMIN);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      from: '2026-12-01',
      to: '2026-12-03',
      totalRevenueCents: 10000,
      totalOrders: 3,
      days: [
        { date: '2026-12-01', revenueCents: 6000, orders: 2 },
        { date: '2026-12-02', revenueCents: 0, orders: 0 },
        { date: '2026-12-03', revenueCents: 4000, orders: 1 },
      ],
    });
  });

  it('top products by revenue', async () => {
    const res = await request(app).get(`/api/reports/top-products${range}&limit=2`).set('Authorization', ADMIN);
    expect(res.body).toEqual([
      { productId: 'lamp', name: 'Lamp', quantity: 1, revenueCents: 4000 },
      { productId: 'book', name: 'Book', quantity: 1, revenueCents: 3000 },
    ]);
  });

  it('revenue by category', async () => {
    const res = await request(app).get(`/api/reports/revenue-by-category${range}`).set('Authorization', ADMIN);
    expect(res.body).toEqual([
      { category: 'Home', revenueCents: 7000, itemsSold: 4 },
      { category: 'Books', revenueCents: 3000, itemsSold: 1 },
    ]);
  });

  it('admins only, and validates the range', async () => {
    expect((await request(app).get('/api/reports/top-products').set('Authorization', bearer(ALICE))).status).toBe(403);
    expect((await request(app).get('/api/reports/top-products')).status).toBe(401);
    expect((await request(app).get('/api/reports/sales-per-day?from=2026-12-05&to=2026-12-01').set('Authorization', ADMIN)).status).toBe(400);
    expect((await request(app).get('/api/reports/sales-per-day?from=yesterday').set('Authorization', ADMIN)).status).toBe(400);
  });
});
