import { signToken } from '@shopstream/common';
import type { CatalogClient, CatalogProduct } from '../src/catalogClient';

export const SECRET = 'test-jwt-secret-that-is-long-enough-1234';
export const ALICE = '64b7f0c2a1b2c3d4e5f60001';
export const BOB = '64b7f0c2a1b2c3d4e5f60002';
export const bearer = (id: string, role: 'customer' | 'admin' = 'customer') => `Bearer ${signToken({ id, email: `${id}@test`, role }, SECRET)}`;
export const ADMIN = bearer('64b7f0c2a1b2c3d4e5f60009', 'admin');

export const MUG = '65a000000000000000000001';
export const LAMP = '65a000000000000000000002';
export const OLD = '65a000000000000000000003';

/** A fake catalogue in memory: tests can change prices and stock as they like. */
export function fakeCatalog(): CatalogClient & { products: Map<string, CatalogProduct> } {
  const products = new Map<string, CatalogProduct>([
    [MUG, { id: MUG, name: 'Mug', priceCents: 1299, stock: 10, active: true, categoryName: 'Home' }],
    [LAMP, { id: LAMP, name: 'Lamp', priceCents: 3999, stock: 1, active: true, categoryName: 'Home' }],
    [OLD, { id: OLD, name: 'Old thing', priceCents: 500, stock: 3, active: false, categoryName: 'Home' }],
  ]);
  return {
    products,
    async getProducts(ids) {
      return ids.map((id) => products.get(id)).filter((p): p is CatalogProduct => Boolean(p)).map((p) => ({ ...p }));
    },
  };
}
