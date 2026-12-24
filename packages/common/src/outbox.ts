import { Schema, type ClientSession, type Connection, type Model } from 'mongoose';
import type { ConfirmChannel } from 'amqplib';
import type { EventEnvelope } from './events';
import { publishEvent } from './rabbit';
import type { Logger } from './logger';

/**
 * TRANSACTIONAL OUTBOX in simple words:
 * We never publish to RabbitMQ in the middle of business code. Instead, inside the SAME database
 * transaction as the change (e.g. "order saved"), we insert the event into an "outbox" collection.
 * A relay loop then publishes outbox rows and marks them sent.
 * Result: if the change is saved, the event is too (sooner or later it is published). Never one without the other.
 */
export interface OutboxDoc {
  eventId: string;
  routingKey: string;
  event: EventEnvelope;
  sentAt: Date | null;
  createdAt: Date;
}

const outboxSchema = new Schema<OutboxDoc>(
  {
    eventId: { type: String, required: true, unique: true },
    routingKey: { type: String, required: true },
    event: { type: Schema.Types.Mixed, required: true },
    sentAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
outboxSchema.index({ sentAt: 1, createdAt: 1 });

/**
 * IDEMPOTENCY in simple words: every consumed event's id is stored with a UNIQUE index.
 * Seeing the same event again fails the insert (error 11000), so we know to skip it.
 */
export interface ProcessedEventDoc {
  eventId: string;
  type: string;
  processedAt: Date;
}

const processedSchema = new Schema<ProcessedEventDoc>({
  eventId: { type: String, required: true, unique: true },
  type: { type: String, required: true },
  processedAt: { type: Date, default: () => new Date(), expires: 60 * 60 * 24 * 30 }, // TTL index: auto-delete after 30 days
});

export function outboxModel(conn: Connection): Model<OutboxDoc> {
  return conn.models.Outbox ?? conn.model<OutboxDoc>('Outbox', outboxSchema, 'outbox');
}

export function processedEventModel(conn: Connection): Model<ProcessedEventDoc> {
  return conn.models.ProcessedEvent ?? conn.model<ProcessedEventDoc>('ProcessedEvent', processedSchema, 'processed_events');
}

/** Adds an event to the outbox inside the caller's transaction. */
export async function enqueueEvent(conn: Connection, event: EventEnvelope, session: ClientSession) {
  await outboxModel(conn).create([{ eventId: event.eventId, routingKey: event.type, event }], { session });
}

/**
 * Records that this event is being processed, inside the caller's transaction.
 * Returns false if it was processed before (duplicate delivery) — the caller should then do nothing.
 */
export async function markProcessed(conn: Connection, event: EventEnvelope, session: ClientSession): Promise<boolean> {
  const ProcessedEvent = processedEventModel(conn);
  // Read first. Why not just insert and catch the duplicate-key error? Because ANY failed write inside a
  // MongoDB transaction aborts the whole transaction, and withTransaction() would keep retrying it.
  if (await ProcessedEvent.exists({ eventId: event.eventId }).session(session)) return false;
  // Two copies arriving at the same moment: one insert wins, the other gets a write conflict, its
  // transaction is retried, and the read above then sees the winner's row. The unique index is the final guard.
  await ProcessedEvent.create([{ eventId: event.eventId, type: event.type }], { session });
  return true;
}

/** Publishes unsent outbox rows (oldest first) and marks them sent. Returns how many were sent. */
export async function relayOutboxOnce(conn: Connection, ch: ConfirmChannel, logger: Logger, batch = 50): Promise<number> {
  const Outbox = outboxModel(conn);
  const rows = await Outbox.find({ sentAt: null }).sort({ createdAt: 1 }).limit(batch).lean();
  for (const row of rows) {
    await publishEvent(ch, row.event);
    // If we crash right here the event is published again later: consumers are idempotent, so that's fine.
    await Outbox.updateOne({ _id: row._id }, { $set: { sentAt: new Date() } });
    logger.info({ eventId: row.eventId, type: row.routingKey, correlationId: row.event.correlationId }, 'Event published');
  }
  return rows.length;
}

/** Runs the relay every intervalMs. Returns a function that stops it. */
export function startOutboxRelay(conn: Connection, ch: ConfirmChannel, logger: Logger, intervalMs = 500) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return; // never overlap two runs
    running = true;
    try {
      while ((await relayOutboxOnce(conn, ch, logger)) > 0) {
        // keep going while there is a backlog
      }
    } catch (err) {
      logger.error({ err }, 'Outbox relay failed, will retry');
    } finally {
      running = false;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
