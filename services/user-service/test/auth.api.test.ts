import request from 'supertest';
import { createLogger, verifyToken } from '@shopstream/common';
import { createApp } from '../src/app';
import { User } from '../src/models/user';
import { seedUsers } from '../src/seed';
import { clearTestDb, startTestDb, stopTestDb } from '@shopstream/common/testing';

const SECRET = 'test-jwt-secret-that-is-long-enough-1234';
const logger = createLogger('test');
const app = createApp({ jwtSecret: SECRET, bcryptRounds: 4 }, logger);
const alice = { name: 'Alice', email: 'Alice@Example.com', password: 'secret123' };

beforeAll(startTestDb);
afterEach(clearTestDb);
afterAll(stopTestDb);

describe('POST /api/auth/signup', () => {
  it('creates a customer and returns a token, never the hash', async () => {
    const res = await request(app).post('/api/auth/signup').send(alice);

    expect(res.status).toBe(201);
    expect(res.body.user).toEqual({ id: expect.any(String), email: 'alice@example.com', name: 'Alice', role: 'customer' });
    expect(verifyToken(res.body.token, SECRET)).toMatchObject({ email: 'alice@example.com', role: 'customer' });
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    const stored = await User.findOne({ email: 'alice@example.com' }).select('+passwordHash');
    expect(stored!.passwordHash).toMatch(/^\$2[aby]\$/); // bcrypt hash, not the password
  });

  it('cannot make yourself an admin', async () => {
    const res = await request(app).post('/api/auth/signup').send({ ...alice, role: 'admin' });
    expect(res.body.user.role).toBe('customer');
  });

  it('rejects a duplicate email (case-insensitive) with 409', async () => {
    await request(app).post('/api/auth/signup').send(alice);
    const res = await request(app).post('/api/auth/signup').send({ ...alice, email: 'ALICE@example.com' });
    expect(res.status).toBe(409);
  });

  it.each([
    ['weak password', { ...alice, password: 'short' }, 'password'],
    ['no digit', { ...alice, password: 'onlyletters' }, 'password'],
    ['bad email', { ...alice, email: 'nope' }, 'email'],
    ['missing name', { email: alice.email, password: alice.password }, 'name'],
  ])('rejects %s with 400', async (_n, body, field) => {
    const res = await request(app).post('/api/auth/signup').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(() => request(app).post('/api/auth/signup').send(alice));

  it('logs in with the right password', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'alice@example.com', password: alice.password });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const wrong = await request(app).post('/api/auth/login').send({ email: alice.email, password: 'wrong-pass1' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'ghost@example.com', password: 'whatever1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });
});

describe('GET /api/users/me', () => {
  it('returns the logged-in user', async () => {
    const { body } = await request(app).post('/api/auth/signup').send(alice);
    const res = await request(app).get('/api/users/me').set('Authorization', `Bearer ${body.token}`);
    expect(res.status).toBe(200);
    expect(res.body.email).toBe('alice@example.com');
  });

  it('needs a valid token', async () => {
    expect((await request(app).get('/api/users/me')).status).toBe(401);
    expect((await request(app).get('/api/users/me').set('Authorization', 'Bearer garbage')).status).toBe(401);
  });
});

describe('seed', () => {
  it('creates one admin and three customers, only once', async () => {
    await seedUsers('Admin-pass-1', 'Customer-pass-1', 4, logger);
    await seedUsers('Admin-pass-1', 'Customer-pass-1', 4, logger);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await User.countDocuments({ role: 'customer' })).toBe(3);

    const res = await request(app).post('/api/auth/login').send({ email: 'admin@shopstream.test', password: 'Admin-pass-1' });
    expect(res.body.user.role).toBe('admin');
  });
});
