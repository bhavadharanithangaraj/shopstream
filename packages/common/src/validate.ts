import type { NextFunction, Request, Response } from 'express';
import { z, type ZodType } from 'zod';

interface Schemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

/**
 * Middleware: checks body/query/params with zod. On failure the ZodError goes to the error handler (400).
 * The parsed (and type-converted) values are put in res.locals.body / .query / .params.
 * (In Express 5 req.query is read-only, so we don't overwrite it.)
 */
export function validate(schemas: Schemas) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (schemas.params) res.locals.params = schemas.params.parse(req.params);
    if (schemas.query) res.locals.query = schemas.query.parse(req.query);
    if (schemas.body) res.locals.body = schemas.body.parse(req.body);
    next();
  };
}

/** A MongoDB ObjectId as a string (24 hex characters). */
export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Must be a valid id');

/** ?page=&limit= with safe defaults and limits. */
export const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
