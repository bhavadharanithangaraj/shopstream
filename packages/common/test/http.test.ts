import request from 'supertest';
import { z } from 'zod';
import { addErrorHandlers, ConflictError, createBaseApp, createLogger, validate } from '../src';

const logger = createLogger('test');

function app() {
  const a = createBaseApp(logger);
  a.post('/things', validate({ body: z.object({ name: z.string().min(2) }) }), (_req, res) => {
    res.status(201).json(res.locals.body);
  });
  a.get('/conflict', () => {
    throw new ConflictError('Already there');
  });
  a.get('/boom', () => {
    throw new Error('secret database detail');
  });
  addErrorHandlers(a, logger);
  return a;
}

describe('base app + error handler', () => {
  it('creates a correlation id and returns it', async () => {
    const res = await request(app()).post('/things').send({ name: 'ok' });
    expect(res.status).toBe(201);
    expect(res.headers['x-correlation-id']).toMatch(/[\w-]{10,}/);
  });

  it('keeps an incoming correlation id', async () => {
    const res = await request(app()).get('/conflict').set('x-correlation-id', 'abc-123');
    expect(res.headers['x-correlation-id']).toBe('abc-123');
    expect(res.body).toEqual({ error: { code: 'CONFLICT', message: 'Already there' }, correlationId: 'abc-123' });
  });

  it('turns zod errors into 400 with field details', async () => {
    const res = await request(app()).post('/things').send({ name: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details[0].field).toBe('name');
  });

  it('returns 400 for broken JSON', async () => {
    const res = await request(app()).post('/things').set('content-type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_JSON');
  });

  it('hides internal errors', async () => {
    const res = await request(app()).get('/boom');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('returns 404 for unknown routes', async () => {
    expect((await request(app()).get('/nope')).status).toBe(404);
  });

  it('sets security headers (helmet)', async () => {
    const res = await request(app()).get('/nope');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
