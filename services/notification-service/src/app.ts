import mongoose from 'mongoose';
import { Router } from 'express';
import { z } from 'zod';
import { addErrorHandlers, createBaseApp, NotFoundError, objectId, requireAuth, validate, type Logger } from '@shopstream/common';
import { Notification } from './notification';

const toDto = (n: { _id: mongoose.Types.ObjectId; type: string; orderId: string; title: string; message: string; read: boolean; createdAt?: Date }) => ({
  id: n._id.toString(),
  type: n.type,
  orderId: n.orderId,
  title: n.title,
  message: n.message,
  read: n.read,
  createdAt: n.createdAt,
});

export function createApp(config: { jwtSecret: string }, logger: Logger) {
  const app = createBaseApp(logger);
  app.get('/health', (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({ status: dbUp ? 'UP' : 'DOWN', service: 'notification-service' });
  });

  const router = Router();
  router.use(requireAuth(config.jwtSecret));

  // GET /api/notifications — my notifications, newest first, plus the unread count for the bell icon
  router.get('/notifications', validate({ query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }) }), async (req, res) => {
    const userId = req.user!.id;
    const [items, unreadCount] = await Promise.all([
      Notification.find({ userId }).sort({ createdAt: -1 }).limit(res.locals.query.limit).lean(),
      Notification.countDocuments({ userId, read: false }),
    ]);
    res.json({ items: items.map(toDto), unreadCount });
  });

  router.patch('/notifications/read-all', async (req, res) => {
    await Notification.updateMany({ userId: req.user!.id, read: false }, { $set: { read: true } });
    res.status(204).end();
  });

  // Only the owner can mark it (someone else's id → 404).
  router.patch('/notifications/:id/read', validate({ params: z.object({ id: objectId }) }), async (req, res) => {
    const n = await Notification.findOneAndUpdate({ _id: res.locals.params.id, userId: req.user!.id }, { $set: { read: true } }, { new: true }).lean();
    if (!n) throw new NotFoundError('Notification not found.');
    res.json(toDto(n));
  });

  app.use('/api', router);
  addErrorHandlers(app, logger);
  return app;
}
