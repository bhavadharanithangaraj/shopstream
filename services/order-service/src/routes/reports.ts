import { Router } from 'express';
import { z } from 'zod';
import { BadRequestError, requireAuth, requireRole, validate } from '@shopstream/common';
import { Order } from '../models/order';
import { SALES_STATUSES } from '../stateMachine';

/**
 * Sales reports built with MongoDB AGGREGATION PIPELINES.
 * A pipeline is a list of steps; each step transforms the documents and passes them on, like an assembly line:
 *   $match  → keep only some documents (uses indexes when it is the first step)
 *   $unwind → turn one order with 3 items into 3 documents, one per item
 *   $group  → add documents up into groups (sum, count, ...)
 *   $sort / $limit / $project → order, cut and shape the result
 * All the maths happens inside the database; only the small result travels to Node.
 */
const rangeQuery = z.object({
  from: z.iso.date().optional(), // YYYY-MM-DD, inclusive
  to: z.iso.date().optional(), // YYYY-MM-DD, inclusive
  limit: z.coerce.number().int().min(1).max(50).default(5),
});

const DAY = 24 * 60 * 60 * 1000;

function range(q: { from?: string; to?: string }) {
  const to = q.to ? new Date(`${q.to}T00:00:00Z`) : new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  const from = q.from ? new Date(`${q.from}T00:00:00Z`) : new Date(to.getTime() - 29 * DAY); // default: last 30 days
  if (from > to) throw new BadRequestError('"from" must be before "to".');
  if (to.getTime() - from.getTime() > 366 * DAY) throw new BadRequestError('The range can be at most one year.');
  return { from, toExclusive: new Date(to.getTime() + DAY) };
}

/** Step 1 of every report: orders in the date range that count as sales. */
const matchSales = (r: ReturnType<typeof range>) => ({
  $match: { createdAt: { $gte: r.from, $lt: r.toExclusive }, status: { $in: SALES_STATUSES } },
});

export function reportRoutes(jwtSecret: string) {
  const router = Router();
  router.use('/reports', requireAuth(jwtSecret), requireRole('admin'));

  // Sales per day: revenue + number of orders, one row per day (days without sales are filled with 0).
  router.get('/reports/sales-per-day', validate({ query: rangeQuery }), async (_req, res) => {
    const r = range(res.locals.query);
    const rows = await Order.aggregate<{ _id: Date; revenueCents: number; orders: number }>([
      matchSales(r),
      { $group: { _id: { $dateTrunc: { date: '$createdAt', unit: 'day', timezone: 'UTC' } }, revenueCents: { $sum: '$totalCents' }, orders: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    const byDay = new Map(rows.map((row) => [row._id.toISOString().slice(0, 10), row]));
    const days = [];
    for (let t = r.from.getTime(); t < r.toExclusive.getTime(); t += DAY) {
      const date = new Date(t).toISOString().slice(0, 10);
      const row = byDay.get(date);
      days.push({ date, revenueCents: row?.revenueCents ?? 0, orders: row?.orders ?? 0 });
    }
    res.json({
      from: r.from.toISOString().slice(0, 10),
      to: new Date(r.toExclusive.getTime() - DAY).toISOString().slice(0, 10),
      totalRevenueCents: days.reduce((s, d) => s + d.revenueCents, 0),
      totalOrders: days.reduce((s, d) => s + d.orders, 0),
      days,
    });
  });

  // Top products by revenue.
  router.get('/reports/top-products', validate({ query: rangeQuery }), async (_req, res) => {
    const r = range(res.locals.query);
    const rows = await Order.aggregate([
      matchSales(r),
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.productId',
          name: { $last: '$items.name' },
          quantity: { $sum: '$items.quantity' },
          revenueCents: { $sum: { $multiply: ['$items.unitPriceCents', '$items.quantity'] } },
        },
      },
      { $sort: { revenueCents: -1, _id: 1 } },
      { $limit: res.locals.query.limit },
      { $project: { _id: 0, productId: '$_id', name: 1, quantity: 1, revenueCents: 1 } },
    ]);
    res.json(rows);
  });

  // Revenue per category (from the category name snapshot stored on each order item).
  router.get('/reports/revenue-by-category', validate({ query: rangeQuery }), async (_req, res) => {
    const r = range(res.locals.query);
    const rows = await Order.aggregate([
      matchSales(r),
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.categoryName',
          revenueCents: { $sum: { $multiply: ['$items.unitPriceCents', '$items.quantity'] } },
          itemsSold: { $sum: '$items.quantity' },
        },
      },
      { $sort: { revenueCents: -1 } },
      { $project: { _id: 0, category: '$_id', revenueCents: 1, itemsSold: 1 } },
    ]);
    res.json(rows);
  });

  return router;
}
