import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ForbiddenError, requireRole, signToken, UnauthorizedError, verifyToken } from '../src';

const SECRET = 'test-secret-that-is-long-enough-123456';
const user = { id: '64b7f0c2a1b2c3d4e5f60718', email: 'a@b.test', role: 'admin' as const };

describe('JWT', () => {
  it('round-trips the user', () => {
    expect(verifyToken(signToken(user, SECRET), SECRET)).toEqual(user);
  });

  it('rejects a token signed with another secret', () => {
    expect(() => verifyToken(signToken(user, 'another-secret-that-is-long-enough'), SECRET)).toThrow(UnauthorizedError);
  });

  it('rejects an expired token', () => {
    const token = jwt.sign({ email: user.email, role: user.role, exp: Math.floor(Date.now() / 1000) - 10 }, SECRET, {
      subject: user.id,
      issuer: 'shopstream',
    });
    expect(() => verifyToken(token, SECRET)).toThrow(UnauthorizedError);
  });

  it('rejects the "none" algorithm', () => {
    const token = jwt.sign({ email: user.email, role: 'admin' }, '', { algorithm: 'none', subject: user.id, issuer: 'shopstream' });
    expect(() => verifyToken(token, SECRET)).toThrow(UnauthorizedError);
  });
});

describe('requireRole', () => {
  const run = (role?: 'customer' | 'admin') => {
    const req = { user: role ? { ...user, role } : undefined } as Request;
    const next = jest.fn();
    requireRole('admin')(req, {} as Response, next);
    return next;
  };

  it('lets an admin through', () => expect(run('admin')).toHaveBeenCalled());
  it('blocks a customer with 403', () => expect(() => run('customer')).toThrow(ForbiddenError));
  it('blocks an anonymous caller with 401', () => expect(() => run()).toThrow(UnauthorizedError));
});
