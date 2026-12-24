import { z } from 'zod';
import { objectId, pagination } from '@shopstream/common';

export const createCategorySchema = z.object({ name: z.string().trim().min(2).max(60) });

export const productQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(60).optional(), // id or slug
  minPrice: z.coerce.number().int().min(0).optional(), // cents
  maxPrice: z.coerce.number().int().min(0).optional(),
  sort: z.enum(['price', '-price', 'newest', 'name']).optional(),
  includeInactive: z.enum(['true', 'false']).optional(), // admin only
  ...pagination,
});

const productFields = {
  name: z.string().trim().min(2).max(120),
  description: z.string().max(2000),
  priceCents: z.number().int().min(0).max(100_000_00),
  categoryId: objectId,
  stock: z.number().int().min(0).max(1_000_000),
  imageUrl: z.url().max(500).nullable(),
  active: z.boolean(),
};

export const createProductSchema = z.object(productFields).partial({ description: true, imageUrl: true, active: true });

export const updateProductSchema = z
  .object(productFields)
  .omit({ stock: true }) // stock changes go through the stock endpoint
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field');

/** Either set the stock to an exact number, or adjust it up/down. */
export const stockSchema = z.union([
  z.object({ stock: z.number().int().min(0).max(1_000_000) }).strict(),
  z.object({ adjustBy: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, 'adjustBy cannot be 0') }).strict(),
]);

export const idParams = z.object({ id: objectId });

export const internalQuerySchema = z.object({
  ids: z
    .string()
    .transform((s) => s.split(',').filter(Boolean))
    .pipe(z.array(objectId).min(1).max(100)),
});
