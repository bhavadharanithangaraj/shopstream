import { timingSafeEqual } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { UnauthorizedError, validate } from '@shopstream/common';
import { Product } from '../models/product';
import { internalQuerySchema } from '../schemas';

/** Constant-time comparison: response timing can't reveal how much of a guessed token was right. */
function sameToken(given: string | undefined, expected: string) {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Service-to-service API (not routed by the gateway). order-service calls it at checkout
 * to get REAL prices: the browser's prices are never trusted.
 */
export function internalRoutes(internalToken: string) {
  const router = Router();
  router.use((req: Request, _res: Response, next: NextFunction) => {
    if (!sameToken(req.get('x-internal-token'), internalToken)) throw new UnauthorizedError('Internal API only.');
    next();
  });

  router.get('/products', validate({ query: internalQuerySchema }), async (_req, res) => {
    const products = await Product.find({ _id: { $in: res.locals.query.ids } }).populate('categoryId', 'name').lean();
    res.json(
      products.map((p) => ({
        id: p._id.toString(),
        name: p.name,
        priceCents: p.priceCents,
        stock: p.stock,
        active: p.active,
        categoryName: (p.categoryId as unknown as { name: string }).name,
      })),
    );
  });
  return router;
}
