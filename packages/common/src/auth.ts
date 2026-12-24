import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ForbiddenError, UnauthorizedError } from './errors';

export type Role = 'customer' | 'admin';

/** What we know about the caller after the JWT is checked. */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      correlationId: string;
    }
  }
}

const ISSUER = 'shopstream';

/** Signs a token. "sub" (subject) is the standard JWT field for the user id. */
export function signToken(user: AuthUser, secret: string, expiresInSeconds = 3600): string {
  return jwt.sign({ email: user.email, role: user.role }, secret, {
    subject: user.id,
    issuer: ISSUER,
    expiresIn: expiresInSeconds,
    algorithm: 'HS256',
  });
}

/** Checks signature, expiry and issuer. Throws UnauthorizedError if anything is wrong. */
export function verifyToken(token: string, secret: string): AuthUser {
  try {
    const p = jwt.verify(token, secret, { issuer: ISSUER, algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (!p.sub || (p.role !== 'customer' && p.role !== 'admin')) throw new Error('bad claims');
    return { id: p.sub, email: String(p.email), role: p.role };
  } catch {
    throw new UnauthorizedError('Your session is invalid or has expired. Please log in again.');
  }
}

export function bearerToken(req: Request): string | undefined {
  const header = req.get('authorization');
  return header?.startsWith('Bearer ') ? header.slice(7) : undefined;
}

/**
 * Middleware: the request must carry a valid JWT. Every service runs this itself
 * (not only the gateway), so a service is never open just because someone reached it directly.
 */
export function requireAuth(secret: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = bearerToken(req);
    if (!token) throw new UnauthorizedError();
    req.user = verifyToken(token, secret);
    next();
  };
}

/** Middleware: the logged-in user must have one of these roles. Use after requireAuth. */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new UnauthorizedError();
    if (!roles.includes(req.user.role)) throw new ForbiddenError();
    next();
  };
}
