import type { Channel, ConsumeMessage } from 'amqplib';
import { createLogger, handleDelivery, makeEvent, RoutingKeys } from '../src';

const logger = createLogger('test');
const QUEUE = 'catalog.order-events';

/** A fake channel: we only record what the consumer did with the message. */
function mockChannel() {
  return { ack: jest.fn(), nack: jest.fn(), sendToQueue: jest.fn() } as unknown as Channel & {
    ack: jest.Mock;
    sendToQueue: jest.Mock;
  };
}

function message(content: unknown, attempt?: number): ConsumeMessage {
  return {
    content: Buffer.from(typeof content === 'string' ? content : JSON.stringify(content)),
    fields: {} as ConsumeMessage['fields'],
    properties: { headers: attempt ? { 'x-attempt': attempt } : {}, messageId: 'm1' } as unknown as ConsumeMessage['properties'],
  };
}

const event = makeEvent(RoutingKeys.StockReserved, { orderId: 'o1' }, 'corr-1');

describe('handleDelivery', () => {
  it('acks after the handler succeeds', async () => {
    const ch = mockChannel();
    const handler = jest.fn().mockResolvedValue(undefined);

    const outcome = await handleDelivery(ch, QUEUE, message(event), handler, logger);

    expect(outcome).toBe('ack');
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ eventId: event.eventId, data: { orderId: 'o1' } }));
    expect(ch.ack).toHaveBeenCalledTimes(1);
    expect(ch.sendToQueue).not.toHaveBeenCalled();
  });

  it('sends a failed message to the retry queue with attempt + 1', async () => {
    const ch = mockChannel();

    const outcome = await handleDelivery(ch, QUEUE, message(event), jest.fn().mockRejectedValue(new Error('db down')), logger);

    expect(outcome).toBe('retry');
    expect(ch.sendToQueue).toHaveBeenCalledWith(
      'catalog.order-events.retry',
      expect.any(Buffer),
      expect.objectContaining({ headers: expect.objectContaining({ 'x-attempt': 2 }) }),
    );
    expect(ch.ack).toHaveBeenCalledTimes(1); // the original is acked; the copy carries on
  });

  it('dead-letters after the third failed attempt', async () => {
    const ch = mockChannel();

    const outcome = await handleDelivery(ch, QUEUE, message(event, 3), jest.fn().mockRejectedValue(new Error('still down')), logger);

    expect(outcome).toBe('dead-letter');
    expect(ch.sendToQueue).toHaveBeenCalledWith(
      'catalog.order-events.dlq',
      expect.any(Buffer),
      expect.objectContaining({ headers: expect.objectContaining({ 'x-error': 'Error: still down' }) }),
    );
  });

  it.each([
    ['not JSON', '{oops'],
    ['unknown type', { ...event, type: 'order.exploded' }],
    ['bad data', { ...event, data: { wrong: true } }],
  ])('dead-letters an invalid message (%s) without calling the handler', async (_name, content) => {
    const ch = mockChannel();
    const handler = jest.fn();

    const outcome = await handleDelivery(ch, QUEUE, message(content), handler, logger);

    expect(outcome).toBe('dead-letter');
    expect(handler).not.toHaveBeenCalled();
    expect(ch.sendToQueue.mock.calls[0][0]).toBe('catalog.order-events.dlq');
  });
});
