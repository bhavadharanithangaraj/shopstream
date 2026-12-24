import { Schema, model } from 'mongoose';

/** One cart per customer. Only product ids and quantities: prices are looked up live, never stored here. */
const cartSchema = new Schema(
  {
    userId: { type: String, required: true, unique: true },
    items: [{ _id: false, productId: { type: String, required: true }, quantity: { type: Number, required: true, min: 1, max: 99 } }],
  },
  { timestamps: true },
);

export const Cart = model('Cart', cartSchema);
