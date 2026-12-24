import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import { createLogger, signToken } from '@shopstream/common';
import { createApp } from '../src/app';
import type { GatewayConfig } from '../src/config';

const SECRET = 'test-jwt-secret-that-is-long-enough-1234';
const customerToken = signToken({ id: '64b7f0c2a1b2c3d4e5f60718', email: 'a@b.test', role: 'customer' }, SECRET);

/** A fake downstream service that echoes what it received, so we can see what the gateway forwarded. */
let upstream: Server;
let upstreamUrl: string;

beforeAll(async () => {
  const fake = express();
  fake.use(express.json());
  fake.get('/health', (_req, res) => res.json({ status: 'UP' }));
  fake.all('/{*any}', (req, res) =>
    res.json({ method: req.method, path: req.originalUrl, body: req.body, auth: req.get('authorization') ?? null, correlationId: req.get('x-correlation-id') }),
  );
  await new Promise<void>((resolve) => {
    upstream = fake.listen(0, '127.0.0.1', () => resolve());
  });
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => upstream.close(() => resolve())));

function gateway(overrides: Partial<GatewayConfig> = {}) {
  return createApp(
    {
      jwtSecret: SECRET,
      corsOrigins: ['http://localhost:5176'],
      services: { users: upstreamUrl, catalog: upstreamUrl, orders: upstreamUrl, notifications: 'http://127.0.0.1:1' },
      rateLimit: { general: 1000, auth: 1000 },
      ...overrides,
    },
    createLogger('test'),
  );
}

describe('api-gateway', () => {
  it('lets public routes through without a token', async () => {
    const res = await request(gateway()).get('/api/products?search=mug');
    expect(res.status).toBe(200);
    expect(res.body.path).toBe('/api/products?search=mug');
  });

  it('forwards the body of a public POST (login)', async () => {
    const res = await request(gateway()).post('/api/auth/login').send({ email: 'a@b.test', password: 'x' });
    expect(res.body).toMatchObject({ method: 'POST', body: { email: 'a@b.test' } });
  });

  it('rejects protected routes without a token (401) before reaching the service', async () => {
    const res = await request(gateway()).get('/api/orders');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects an invalid token', async () => {
    const res = await request(gateway()).get('/api/orders').set('Authorization', 'Bearer not-a-jwt');
    expect(res.status).toBe(401);
  });

  it('a public GET does not make writes public', async () => {
    expect((await request(gateway()).post('/api/products').send({})).status).toBe(401);
  });

  it('forwards authorised requests with the token and the correlation id', async () => {
    const res = await request(gateway())
      .get('/api/orders/123')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('x-correlation-id', 'corr-42');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ path: '/api/orders/123', auth: `Bearer ${customerToken}`, correlationId: 'corr-42' });
    expect(res.headers['x-correlation-id']).toBe('corr-42');
  });

  it('creates a correlation id when the browser sends none', async () => {
    const res = await request(gateway()).get('/api/categories');
    expect(res.body.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-correlation-id']).toBe(res.body.correlationId);
  });

  it('rate-limits the auth routes (429)', async () => {
    const app = gateway({ rateLimit: { general: 1000, auth: 2 } });
    await request(app).post('/api/auth/login').send({});
    await request(app).post('/api/auth/login').send({});
    const third = await request(app).post('/api/auth/login').send({});
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('RATE_LIMITED');
  });

  it('returns 502 when a service is down', async () => {
    const res = await request(gateway()).get('/api/notifications').set('Authorization', `Bearer ${customerToken}`);
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('BAD_GATEWAY');
  });

  it('returns 404 for unknown paths', async () => {
    const res = await request(gateway()).get('/api/unknown').set('Authorization', `Bearer ${customerToken}`);
    expect(res.status).toBe(404);
  });

  it('sends CORS headers for the frontend origin only', async () => {
    const ok = await request(gateway()).get('/api/categories').set('Origin', 'http://localhost:5176');
    const evil = await request(gateway()).get('/api/categories').set('Origin', 'http://evil.test');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5176');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('reports downstream health', async () => {
    const res = await request(gateway()).get('/health');
    expect(res.body.dependencies).toEqual({ users: 'UP', catalog: 'UP', orders: 'UP', notifications: 'DOWN' });
  });
});
