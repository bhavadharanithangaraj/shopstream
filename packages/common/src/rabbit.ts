import amqp, { type Channel, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from 'amqplib';
import { EXCHANGE, parseEvent, type EventEnvelope } from './events';
import type { Logger } from './logger';

/**
 * RabbitMQ in simple words:
 * - A publisher sends a message to an EXCHANGE with a routing key ("order.created").
 * - A QUEUE is bound to the exchange with a pattern ("order.*"); matching messages are copied into it.
 * - A consumer reads from its queue and ACKs each message when done. Un-acked messages are redelivered.
 */

export const MAX_ATTEMPTS = 3;
export const RETRY_DELAY_MS = 5000;
const ATTEMPT_HEADER = 'x-attempt';

export const retryQueue = (q: string) => `${q}.retry`;
export const deadLetterQueue = (q: string) => `${q}.dlq`;

/** Connects, retrying while RabbitMQ is still starting (common with Docker Compose). */
export async function connectRabbit(url: string, logger: Logger, attempts = 30): Promise<ChannelModel> {
  for (let i = 1; ; i++) {
    try {
      const conn = await amqp.connect(url);
      logger.info('Connected to RabbitMQ');
      return conn;
    } catch (err) {
      if (i >= attempts) throw err;
      logger.warn({ attempt: i }, 'RabbitMQ not ready, retrying in 2 s');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

/**
 * Declares the exchange and, for one consumer queue, the queue + its retry queue + its dead-letter queue.
 * "assert" = create if missing, otherwise check it matches. Safe to run on every start.
 *
 *   Q        durable, bound to the topic exchange with the given patterns
 *   Q.retry  messages wait here 5 s (TTL), then RabbitMQ "dead-letters" them back into Q
 *   Q.dlq    messages that failed 3 times (or were invalid) wait here for a human
 */
export async function assertTopology(ch: Channel, queue?: string, patterns: string[] = []) {
  await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
  if (!queue) return;
  await ch.assertQueue(queue, { durable: true });
  for (const p of patterns) await ch.bindQueue(queue, EXCHANGE, p);
  await ch.assertQueue(retryQueue(queue), {
    durable: true,
    arguments: {
      'x-message-ttl': RETRY_DELAY_MS,
      'x-dead-letter-exchange': '', // the default exchange routes by queue name...
      'x-dead-letter-routing-key': queue, // ...so expired messages go back to Q
    },
  });
  await ch.assertQueue(deadLetterQueue(queue), { durable: true });
}

/** Publishes one event and waits until the broker confirms it has stored it ("publisher confirms"). */
export async function publishEvent(ch: ConfirmChannel, event: EventEnvelope): Promise<void> {
  ch.publish(EXCHANGE, event.type, Buffer.from(JSON.stringify(event)), {
    persistent: true, // survives a broker restart (queue is durable too)
    contentType: 'application/json',
    messageId: event.eventId,
    headers: { 'x-correlation-id': event.correlationId },
  });
  await ch.waitForConfirms();
}

export type EventHandler = (event: EventEnvelope) => Promise<void>;

export type DeliveryOutcome = 'ack' | 'retry' | 'dead-letter';

/**
 * Handles ONE delivered message. Kept separate from consume() so tests can call it with a mocked channel.
 * - success                        → ack
 * - invalid message (never works)  → copy to Q.dlq, ack
 * - handler error, attempt < 3     → copy to Q.retry with attempt+1, ack  (comes back in 5 s)
 * - handler error, attempt = 3     → copy to Q.dlq with the error, ack
 * We always ack the original in the end; the copy carries the message forward.
 */
export async function handleDelivery(
  ch: Channel,
  queue: string,
  msg: ConsumeMessage,
  handler: EventHandler,
  logger: Logger,
): Promise<DeliveryOutcome> {
  const attempt = Number(msg.properties.headers?.[ATTEMPT_HEADER] ?? 1);
  const headers = { ...msg.properties.headers };
  const options = { persistent: true, contentType: 'application/json', messageId: msg.properties.messageId };

  let event: EventEnvelope;
  try {
    event = parseEvent(msg.content);
  } catch (err) {
    logger.error({ err, queue }, 'Invalid message, sending to DLQ');
    ch.sendToQueue(deadLetterQueue(queue), msg.content, { ...options, headers: { ...headers, 'x-error': String(err) } });
    ch.ack(msg);
    return 'dead-letter';
  }

  const log = logger.child({ correlationId: event.correlationId, eventId: event.eventId, type: event.type, attempt });
  try {
    await handler(event);
    ch.ack(msg);
    log.info('Event handled');
    return 'ack';
  } catch (err) {
    if (attempt < MAX_ATTEMPTS) {
      log.warn({ err }, `Handler failed, retrying in ${RETRY_DELAY_MS / 1000} s`);
      ch.sendToQueue(retryQueue(queue), msg.content, { ...options, headers: { ...headers, [ATTEMPT_HEADER]: attempt + 1 } });
      ch.ack(msg);
      return 'retry';
    }
    log.error({ err }, 'Handler failed for the last time, sending to DLQ');
    ch.sendToQueue(deadLetterQueue(queue), msg.content, { ...options, headers: { ...headers, 'x-error': String(err) } });
    ch.ack(msg);
    return 'dead-letter';
  }
}

/** Starts consuming a queue with manual acks. prefetch = at most N un-acked messages at a time. */
export async function consume(ch: Channel, queue: string, handler: EventHandler, logger: Logger, prefetch = 10) {
  await ch.prefetch(prefetch);
  await ch.consume(
    queue,
    (msg) => {
      if (msg) void handleDelivery(ch, queue, msg, handler, logger);
    },
    { noAck: false },
  );
}
