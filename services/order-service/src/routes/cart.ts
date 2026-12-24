import { Router, type Request } from 'express';
import { BadRequestError, requireAuth, requireRole, validate } from '@shopstream/common';
import type { CatalogClient } from '../catalogClient';
import { Cart } from '../models/cart';
import { cartItemBody, cartItemParams } from '../schemas';

/** Builds the cart response with LIVE prices from the catalogue. */
export async function cartView(userId: string, catalog: CatalogClient, req: Request) {
  const cart = await Cart.findOne({ userId }).lean();
  const items = cart?.items ?? [];
  const products = await catalog.getProducts(items.map((i) => i.productId), req.correlationId);
  const lines = items.map((i) => {
    const p = products.find((x) => x.id === i.productId);
    const available = Boolean(p?.active);
    return {
      productId: i.productId,
      name: p?.name ?? 'Unavailable product',
      unitPriceCents: p?.priceCents ?? 0,
      quantity: i.quantity,
      lineTotalCents: available ? p!.priceCents * i.quantity : 0,
      available,
      inStock: available && p!.stock >= i.quantity,
    };
  });
  return { items: lines, totalCents: lines.reduce((sum, l) => sum + l.lineTotalCents, 0) };
}

export function cartRoutes(jwtSecret: string, catalog: CatalogClient) {
  const router = Router();
  router.use('/cart', requireAuth(jwtSecret), requireRole('customer'));

  router.get('/cart', async (req, res) => {
    res.json(await cartView(req.user!.id, catalog, req));
  });

  // PUT /api/cart/items/:productId { quantity } — sets the quantity (0 removes the line)
  router.put('/cart/items/:productId', validate({ params: cartItemParams, body: cartItemBody }), async (req, res) => {
    const { productId } = res.locals.params;
    const { quantity } = res.locals.body;
    const userId = req.user!.id;
    if (quantity === 0) {
      await Cart.updateOne({ userId }, { $pull: { items: { productId } } });
    } else {
      const [product] = await catalog.getProducts([productId], req.correlationId);
      if (!product || !product.active) throw new BadRequestError('This product is not available.');
      // Update the line if it exists, otherwise add it. Two atomic updates, no read-modify-write race.
      const updated = await Cart.updateOne({ userId, 'items.productId': productId }, { $set: { 'items.$.quantity': quantity } });
      if (updated.matchedCount === 0) {
        await Cart.updateOne({ userId }, { $push: { items: { productId, quantity } } }, { upsert: true });
      }
    }
    res.json(await cartView(userId, catalog, req));
  });

  router.delete('/cart', async (req, res) => {
    await Cart.updateOne({ userId: req.user!.id }, { $set: { items: [] } });
    res.status(204).end();
  });

  return router;
}
