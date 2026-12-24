import { Schema, model, type Types } from 'mongoose';
import { ORDER_STATUSES, type OrderStatus } from '../stateMachine';

export interface OrderItem {
  productId: string;
  name: string;
  categoryName: string;
  unitPriceCents: number;
  quantity: number;
}

/** The TypeScript shape of an order document. */
export interface OrderDoc {
  _id: Types.ObjectId;
  userId: string;
  items: OrderItem[];
  totalCents: number;
  status: OrderStatus;
  statusHistory: { status: string; at: Date; reason?: string }[];
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * An order. The items are a SNAPSHOT taken at checkout (name, category and unit price at that moment),
 * so later price changes in the catalogue never rewrite order history or reports.
 */
const orderItem = new Schema(
  {
    productId: { type: String, required: true },
    name: { type: String, required: true },
    categoryName: { type: String, required: true },
    unitPriceCents: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false },
);

const orderSchema = new Schema<OrderDoc>(
  {
    userId: { type: String, required: true },
    items: { type: [orderItem], required: true, validate: (v: unknown[]) => v.length > 0 },
    totalCents: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ORDER_STATUSES, required: true, default: 'PENDING' },
    statusHistory: [{ _id: false, status: { type: String, required: true }, at: { type: Date, required: true }, reason: String }],
    idempotencyKey: { type: String },
  },
  { timestamps: true },
);

// "My orders, newest first": the query behind GET /api/orders for customers (see docs/QUERY_OPTIMISATION.md).
orderSchema.index({ userId: 1, createdAt: -1 });
// Admin list filtered by status, newest first.
orderSchema.index({ status: 1, createdAt: -1 });
// Reports: orders in a date range with a sales status.
orderSchema.index({ createdAt: 1, status: 1 });
// Double-clicking "Place order" sends the same Idempotency-Key twice: only one order can exist.
// partialFilterExpression = only documents that HAVE a key are in this unique index.
orderSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });

export const Order = model('Order', orderSchema);

export function toOrderDto(o: OrderDoc) {
  return {
    id: o._id.toString(),
    userId: o.userId,
    items: o.items.map((i) => ({ ...i, lineTotalCents: i.unitPriceCents * i.quantity })),
    totalCents: o.totalCents,
    status: o.status,
    statusHistory: o.statusHistory,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}
