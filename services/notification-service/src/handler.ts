import { RoutingKeys, type EventEnvelope, type EventHandler, type Logger } from '@shopstream/common';
import { Notification } from './notification';

const money = (cents: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const shortId = (orderId: string) => `#${orderId.slice(-6).toUpperCase()}`;

/** Turns an order event into a human message. Returns null for events customers don't need to hear about. */
export function describe(event: EventEnvelope): { userId: string; orderId: string; title: string; message: string } | null {
  const d = event.data as { orderId: string; userId: string; totalCents?: number; reason?: string; to?: string; stockWasReserved?: boolean };
  const id = shortId(d.orderId);
  switch (event.type) {
    case RoutingKeys.OrderCreated:
      return { userId: d.userId, orderId: d.orderId, title: 'Order received', message: `We received order ${id} (${money(d.totalCents ?? 0)}) and are checking stock.` };
    case RoutingKeys.OrderConfirmed:
      return { userId: d.userId, orderId: d.orderId, title: 'Order confirmed', message: `Good news: order ${id} is confirmed and will ship soon.` };
    case RoutingKeys.OrderRejected:
      return { userId: d.userId, orderId: d.orderId, title: 'Order could not be completed', message: `Sorry, order ${id} was not accepted: ${d.reason}. You have not been charged.` };
    case RoutingKeys.OrderCancelled:
      return { userId: d.userId, orderId: d.orderId, title: 'Order cancelled', message: `Order ${id} has been cancelled.` };
    case RoutingKeys.OrderStatusChanged:
      return {
        userId: d.userId,
        orderId: d.orderId,
        title: d.to === 'DELIVERED' ? 'Order delivered' : 'Order shipped',
        message: d.to === 'DELIVERED' ? `Order ${id} has been delivered. Enjoy!` : `Order ${id} is on its way.`,
      };
    default:
      return null;
  }
}

/**
 * Saves a notification. Idempotent through the unique eventId index:
 * a redelivered event hits the duplicate-key error (11000), which we simply ignore.
 * (No transaction here, so catching the error is fine.)
 */
export function notificationHandler(logger: Logger): EventHandler {
  return async (event) => {
    const n = describe(event);
    if (!n) return;
    // A second "cancelled" event can be sent to release late-reserved stock: don't notify twice for it.
    if (event.type === RoutingKeys.OrderCancelled && (await Notification.exists({ orderId: n.orderId, type: event.type }))) return;
    try {
      await Notification.create({ ...n, eventId: event.eventId, type: event.type });
      logger.info({ correlationId: event.correlationId, userId: n.userId, title: n.title }, 'Notification stored');
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  };
}
