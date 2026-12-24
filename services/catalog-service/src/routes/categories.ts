import { Router } from 'express';
import { requireAuth, requireRole, validate } from '@shopstream/common';
import { Category, slugify } from '../models/category';
import { createCategorySchema } from '../schemas';

export function categoryRoutes(jwtSecret: string) {
  const router = Router();

  router.get('/categories', async (_req, res) => {
    const categories = await Category.find().sort({ name: 1 }).lean();
    res.json(categories.map((c) => ({ id: c._id.toString(), name: c.name, slug: c.slug })));
  });

  router.post('/categories', requireAuth(jwtSecret), requireRole('admin'), validate({ body: createCategorySchema }), async (_req, res) => {
    const { name } = res.locals.body;
    const c = await Category.create({ name, slug: slugify(name) }); // duplicate name → 11000 → 409
    res.status(201).json({ id: c._id.toString(), name: c.name, slug: c.slug });
  });

  return router;
}
