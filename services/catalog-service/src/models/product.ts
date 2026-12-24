import { Schema, model, Types } from 'mongoose';

/**
 * Products. Prices are integer cents (1999 = 19.99) so money maths never has rounding errors.
 *
 * INDEXES in simple words: an index is a sorted list MongoDB keeps next to the collection, like the
 * index at the back of a book. Without one, a query reads every document (COLLSCAN); with one it jumps
 * straight to the matching ones (IXSCAN).
 */
const productSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    description: { type: String, default: '', maxlength: 2000 },
    priceCents: { type: Number, required: true, min: 0, validate: Number.isInteger },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
    stock: { type: Number, required: true, min: 0, validate: Number.isInteger },
    imageUrl: { type: String, maxlength: 500 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

// Browse a category, only active products, sorted by price (compound index: field order matters).
productSchema.index({ categoryId: 1, active: 1, priceCents: 1 });
// "Newest products" on the home page.
productSchema.index({ active: 1, createdAt: -1 });
// Full-text search on name and description; name matches count 3x more.
productSchema.index({ name: 'text', description: 'text' }, { weights: { name: 3, description: 1 } });

export const Product = model('Product', productSchema);

/** The API shape of a product (category already populated). */
export function toProductDto(p: {
  _id: Types.ObjectId;
  name: string;
  description?: string | null;
  priceCents: number;
  stock: number;
  imageUrl?: string | null;
  active: boolean;
  categoryId: unknown;
  createdAt?: Date;
}) {
  // After .populate('categoryId') this is the category document; otherwise just its id.
  const c = p.categoryId as { _id: Types.ObjectId; name?: string; slug?: string };
  const category = c && typeof c === 'object' && 'name' in c ? { id: c._id.toString(), name: c.name, slug: c.slug } : { id: String(p.categoryId) };
  return {
    id: p._id.toString(),
    name: p.name,
    description: p.description ?? '',
    priceCents: p.priceCents,
    stock: p.stock,
    inStock: p.stock > 0,
    imageUrl: p.imageUrl ?? null,
    active: p.active,
    category,
    createdAt: p.createdAt,
  };
}
