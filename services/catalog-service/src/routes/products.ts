import { Router, type Request } from 'express';
import type { QueryFilter, SortOrder } from 'mongoose';
import {
  BadRequestError,
  bearerToken,
  ConflictError,
  NotFoundError,
  requireAuth,
  requireRole,
  validate,
  verifyToken,
} from '@shopstream/common';
import { Category } from '../models/category';
import { Product, toProductDto } from '../models/product';
import { createProductSchema, idParams, productQuerySchema, stockSchema, updateProductSchema } from '../schemas';

/** Product routes. Reading is public; changing is admin only. */
export function productRoutes(jwtSecret: string) {
  const router = Router();
  const admin = [requireAuth(jwtSecret), requireRole('admin')];

  /** Public routes may still receive a token: admins see inactive products too. */
  const isAdmin = (req: Request) => {
    const token = bearerToken(req);
    return token ? verifyToken(token, jwtSecret).role === 'admin' : false;
  };

  // GET /api/products — search, filter, sort, paginate
  router.get('/products', validate({ query: productQuerySchema }), async (req, res) => {
    const q = res.locals.query;
    const filter: QueryFilter<Record<string, unknown>> = {};
    if (!(q.includeInactive === 'true' && isAdmin(req))) filter.active = true;
    if (q.search) filter.$text = { $search: q.search };
    if (q.category) {
      const cat = /^[a-f\d]{24}$/i.test(q.category) ? await Category.findById(q.category) : await Category.findOne({ slug: q.category });
      if (!cat) return res.json({ items: [], page: q.page, limit: q.limit, total: 0 });
      filter.categoryId = cat._id;
    }
    if (q.minPrice !== undefined || q.maxPrice !== undefined) {
      filter.priceCents = { ...(q.minPrice !== undefined && { $gte: q.minPrice }), ...(q.maxPrice !== undefined && { $lte: q.maxPrice }) };
    }
    const sorts: Record<string, Record<string, SortOrder | { $meta: 'textScore' }>> = {
      price: { priceCents: 1 },
      '-price': { priceCents: -1 },
      newest: { createdAt: -1 },
      name: { name: 1 },
    };
    const sort = q.sort ? sorts[q.sort] : q.search ? { score: { $meta: 'textScore' } } : sorts.newest;

    const [items, total] = await Promise.all([
      Product.find(filter, q.search ? { score: { $meta: 'textScore' } } : {})
        .sort(sort as Record<string, SortOrder>)
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .populate('categoryId', 'name slug')
        .lean(),
      Product.countDocuments(filter),
    ]);
    res.json({ items: items.map(toProductDto), page: q.page, limit: q.limit, total });
  });

  router.get('/products/:id', validate({ params: idParams }), async (req, res) => {
    const p = await Product.findById(res.locals.params.id).populate('categoryId', 'name slug').lean();
    if (!p || (!p.active && !isAdmin(req))) throw new NotFoundError('Product not found.');
    res.json(toProductDto(p));
  });

  router.post('/products', ...admin, validate({ body: createProductSchema }), async (_req, res) => {
    const body = res.locals.body;
    if (!(await Category.exists({ _id: body.categoryId }))) throw new BadRequestError('Unknown category.');
    const p = await Product.create(body);
    await p.populate('categoryId', 'name slug');
    res.status(201).json(toProductDto(p));
  });

  router.patch('/products/:id', ...admin, validate({ params: idParams, body: updateProductSchema }), async (_req, res) => {
    const body = res.locals.body;
    if (body.categoryId && !(await Category.exists({ _id: body.categoryId }))) throw new BadRequestError('Unknown category.');
    const p = await Product.findByIdAndUpdate(res.locals.params.id, { $set: body }, { new: true, runValidators: true })
      .populate('categoryId', 'name slug')
      .lean();
    if (!p) throw new NotFoundError('Product not found.');
    res.json(toProductDto(p));
  });

  /**
   * PATCH /api/products/:id/stock — { stock: 50 } sets it; { adjustBy: -3 } changes it.
   * adjustBy is ONE atomic update with a guard (stock + adjustBy >= 0), so two admins (or an admin and an
   * order) changing stock at the same moment can't push it below zero.
   */
  router.patch('/products/:id/stock', ...admin, validate({ params: idParams, body: stockSchema }), async (_req, res) => {
    const { id } = res.locals.params;
    const body = res.locals.body as { stock: number } | { adjustBy: number };
    const p =
      'stock' in body
        ? await Product.findByIdAndUpdate(id, { $set: { stock: body.stock } }, { new: true })
        : await Product.findOneAndUpdate(
            { _id: id, stock: { $gte: -body.adjustBy } },
            { $inc: { stock: body.adjustBy } },
            { new: true },
          );
    if (!p) {
      if (await Product.exists({ _id: id })) throw new ConflictError('Stock cannot go below zero.');
      throw new NotFoundError('Product not found.');
    }
    await p.populate('categoryId', 'name slug');
    res.json(toProductDto(p));
  });

  return router;
}
