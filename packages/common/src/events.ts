import { randomUUID } from 'node:crypto';
import { z } from 'zod';

/** One topic exchange for all business events. Routing keys look like "order.created". */
export const EXCHANGE = 'shopstream.events';

export const RoutingKeys = {
  OrderCreated: 'order.created',
  OrderConfirmed: 'order.confirmed',
  OrderRejected: 'order.rejected',
  OrderCancelled: 'order.cancelled',
  OrderStatusChanged: 'order.status_changed',
  StockReserved: 'stock.reserved',
  StockFailed: 'stock.failed',
  StockReleased: 'stock.released',
} as const;

export type RoutingKey = (typeof RoutingKeys)[keyof typeof RoutingKeys];

/** The consumer queues (one per listening service). */
export const Queues = {
  CatalogOrderEvents: 'catalog.order-events',
  OrderStockEvents: 'order.stock-events',
  NotificationOrderEvents: 'notification.order-events',
} as const;

const item = z.object({ productId: z.string(), quantity: z.number().int().positive() });

/** Payload ("data") schemas: consumers validate every message, because it comes from outside the process. */
export const eventData = {
  [RoutingKeys.OrderCreated]: z.object({
    orderId: z.string(),
    userId: z.string(),
    items: z.array(item).min(1),
    totalCents: z.number().int(),
  }),
  [RoutingKeys.OrderConfirmed]: z.object({ orderId: z.string(), userId: z.string(), totalCents: z.number().int() }),
  [RoutingKeys.OrderRejected]: z.object({ orderId: z.string(), userId: z.string(), reason: z.string() }),
  [RoutingKeys.OrderCancelled]: z.object({
    orderId: z.string(),
    userId: z.string(),
    items: z.array(item),
    stockWasReserved: z.boolean(),
  }),
  [RoutingKeys.OrderStatusChanged]: z.object({
    orderId: z.string(),
    userId: z.string(),
    from: z.string(),
    to: z.string(),
  }),
  [RoutingKeys.StockReserved]: z.object({ orderId: z.string() }),
  [RoutingKeys.StockFailed]: z.object({
    orderId: z.string(),
    reason: z.string(),
    items: z.array(z.object({ productId: z.string(), requested: z.number(), available: z.number() })),
  }),
  [RoutingKeys.StockReleased]: z.object({ orderId: z.string() }),
} satisfies Record<RoutingKey, z.ZodType>;

export type EventData<K extends RoutingKey> = z.infer<(typeof eventData)[K]>;

/** Every event has the same envelope. eventId is the idempotency key. */
export interface EventEnvelope<K extends RoutingKey = RoutingKey> {
  eventId: string;
  type: K;
  occurredAt: string;
  correlationId: string;
  data: EventData<K>;
}

export const envelopeSchema = z.object({
  eventId: z.uuid(),
  type: z.enum(Object.values(RoutingKeys) as [RoutingKey, ...RoutingKey[]]),
  occurredAt: z.iso.datetime(),
  correlationId: z.string(),
  data: z.unknown(),
});

export function makeEvent<K extends RoutingKey>(type: K, data: EventData<K>, correlationId: string): EventEnvelope<K> {
  return { eventId: randomUUID(), type, occurredAt: new Date().toISOString(), correlationId, data };
}

/** Parses and validates raw message bytes. Throws if the envelope or the data is invalid. */
export function parseEvent(content: Buffer): EventEnvelope {
  const envelope = envelopeSchema.parse(JSON.parse(content.toString('utf8')));
  const data = eventData[envelope.type].parse(envelope.data);
  return { ...envelope, data } as EventEnvelope;
}
