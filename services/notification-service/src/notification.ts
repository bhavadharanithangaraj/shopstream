import { Schema, model } from 'mongoose';

/** One message for one customer. eventId is UNIQUE: the same event can never create two notifications. */
const notificationSchema = new Schema(
  {
    userId: { type: String, required: true },
    eventId: { type: String, required: true, unique: true },
    type: { type: String, required: true },
    orderId: { type: String, required: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    read: { type: Boolean, default: false },
  },
  { timestamps: true },
);
// "My notifications, newest first" + the unread badge count.
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, read: 1 });

export const Notification = model('Notification', notificationSchema);
