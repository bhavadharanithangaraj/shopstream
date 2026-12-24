import request from 'supertest';
import { createLogger, signToken } from '@shopstream/common';
import { clearTestDb, startTestDb, stopTestDb } from '@shopstream/common/testing';
import { createApp } from '../src/app';
import { Category } from '../src/models/category';
import { Product } from '../src/models/product';
import { seedCatalog } from '../src/seed';

const SECRET = 'test-jwt-secret-that-is-long-enough-1234';
const INTERNAL = 'internal-test-token-123';
const logger = createLogger('test');
const app = createApp({ jwtSecret: SECRET, internalToken: INTERNAL }, logger);
const admin = `Bearer ${signToken({ id: '64b7f0c2a1b2c3d4e5f60700', email: 'admin@test', role: 'admin' }, SECRET)}`;
const customer = `Bearer ${signToken({ id: '64b7f0c2a1b2c3d4e5f60701', email: 'c@test', role: 'customer' }, SECRET)}`;

beforeAll(startTestDb);
beforeEach(() => seedCatalog(logger));
afterEach(clearTestDb);
afterAll(stopTestDb);

async function anyProduct(name = 'Yoga Mat') {
  return (await Product.findOne({ name }))!;
}

describe('GET /api/products (public)', () => {
  it('lists active products, paginated, newest first by default', async () => {
    const res = await request(app).get('/api/products?limit=5');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 5, total: 24 });
    expect(res.body.items).toHaveLength(5);
    expect(res.body.items[0]).toEqual(
      expect.objectContaining({ id: expect.any(String), priceCents: expect.any(Number), category: expect.objectContaining({ name: expect.any(String) }) }),
    );
  });

  it('filters by category slug and price, sorted by price', async () => {
    const res = await request(app).get('/api/products?category=books&maxPrice=4000&sort=price');
    const prices = res.body.items.map((p: { priceCents: number }) => p.priceCents);
    expect(res.body.items.every((p: { category: { slug: string } }) => p.category.slug === 'books')).toBe(true);
    expect(prices.every((c: number) => c <= 4000)).toBe(true);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('searches by text', async () => {
    const res = await request(app).get('/api/products?search=coffee');
    expect(res.body.items[0].name).toBe('Ceramic Coffee Mug');
  });

  it('hides inactive products from the public but shows them to admins on request', async () => {
    const p = await anyProduct();
    await Product.updateOne({ _id: p._id }, { active: false });

    expect((await request(app).get('/api/products')).body.total).toBe(23);
    expect((await request(app).get(`/api/products/${p._id}`)).status).toBe(404);
    expect((await request(app).get('/api/products?includeInactive=true').set('Authorization', customer)).body.total).toBe(23);
    expect((await request(app).get('/api/products?includeInactive=true').set('Authorization', admin)).body.total).toBe(24);
  });

  it('returns 400 for a bad id and bad query values', async () => {
    expect((await request(app).get('/api/products/not-an-id')).status).toBe(400);
    expect((await request(app).get('/api/products?limit=1000')).status).toBe(400);
    expect((await request(app).get('/api/products?sort=random')).status).toBe(400);
  });
});

describe('admin product management', () => {
  it('creates a product (admin) and rejects customers (403) and anonymous users (401)', async () => {
    const cat = (await Category.findOne({ slug: 'home' }))!;
    const body = { name: 'Teapot', priceCents: 2599, stock: 7, categoryId: cat._id.toString() };

    expect((await request(app).post('/api/products').send(body)).status).toBe(401);
    expect((await request(app).post('/api/products').set('Authorization', customer).send(body)).status).toBe(403);
    const res = await request(app).post('/api/products').set('Authorization', admin).send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: 'Teapot', priceCents: 2599, stock: 7, category: { slug: 'home' }, active: true });
  });

  it('validates product input', async () => {
    const res = await request(app)
      .post('/api/products')
      .set('Authorization', admin)
      .send({ name: 'X', priceCents: 12.5, stock: -1, categoryId: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { field: string }) => d.field).sort()).toEqual(['categoryId', 'name', 'priceCents', 'stock']);
  });

  it('updates price and name but not stock through PATCH', async () => {
    const p = await anyProduct();
    const res = await request(app).patch(`/api/products/${p._id}`).set('Authorization', admin).send({ priceCents: 3199 });
    expect(res.body.priceCents).toBe(3199);
    expect((await request(app).patch(`/api/products/${p._id}`).set('Authorization', admin).send({ stock: 1 })).status).toBe(400);
  });

  it('sets and adjusts stock, never below zero', async () => {
    const p = await anyProduct('Jump Rope'); // stock 2
    const url = `/api/products/${p._id}/stock`;

    expect((await request(app).patch(url).set('Authorization', admin).send({ adjustBy: 5 })).body.stock).toBe(7);
    expect((await request(app).patch(url).set('Authorization', admin).send({ adjustBy: -7 })).body.stock).toBe(0);
    const tooMuch = await request(app).patch(url).set('Authorization', admin).send({ adjustBy: -1 });
    expect(tooMuch.status).toBe(409);
    expect((await request(app).patch(url).set('Authorization', admin).send({ stock: 30 })).body.stock).toBe(30);
    expect((await request(app).patch(url).set('Authorization', admin).send({ stock: 1, adjustBy: 1 })).status).toBe(400);
  });

  it('parallel stock decreases cannot oversell', async () => {
    const p = await anyProduct('Jump Rope'); // stock 2
    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).patch(`/api/products/${p._id}/stock`).set('Authorization', admin).send({ adjustBy: -1 })),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect((await Product.findById(p._id))!.stock).toBe(0);
  });
});

describe('categories', () => {
  it('lists categories and lets only admins create them', async () => {
    expect((await request(app).get('/api/categories')).body.map((c: { slug: string }) => c.slug)).toEqual(['books', 'electronics', 'home', 'sports']);
    const res = await request(app).post('/api/categories').set('Authorization', admin).send({ name: 'Garden Tools' });
    expect(res.body).toMatchObject({ name: 'Garden Tools', slug: 'garden-tools' });
    expect((await request(app).post('/api/categories').set('Authorization', admin).send({ name: 'Garden Tools' })).status).toBe(409);
    expect((await request(app).post('/api/categories').set('Authorization', customer).send({ name: 'Toys' })).status).toBe(403);
  });
});

describe('internal API', () => {
  it('returns real prices for order-service with the internal token only', async () => {
    const p = await anyProduct();
    const url = `/internal/products?ids=${p._id}`;
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url).set('x-internal-token', 'wrong')).status).toBe(401);
    const res = await request(app).get(url).set('x-internal-token', INTERNAL);
    expect(res.body).toEqual([{ id: p._id.toString(), name: 'Yoga Mat', priceCents: 2999, stock: 35, active: true, categoryName: 'Sports' }]);
  });
});
