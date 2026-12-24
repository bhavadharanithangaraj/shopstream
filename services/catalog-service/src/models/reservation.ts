import { Schema, model } from 'mongoose';

/**
 * Which stock was taken for which order. orderId is UNIQUE: one order can never reserve twice,
 * even if two different events about it arrive. Releasing (on cancel) uses this to give back exactly what was taken.
 */
const reservationSchema = new Schema(
  {
    orderId: { type: String, required: true, unique: true },
    items: [{ _id: false, productId: { type: Schema.Types.ObjectId, required: true }, quantity: { type: Number, required: true, min: 1 } }],
    status: { type: String, enum: ['RESERVED', 'RELEASED'], required: true, default: 'RESERVED' },
  },
  { timestamps: true },
);

export const Reservation = model('Reservation', reservationSchema);
