import mongoose from 'mongoose';
import { assertTopology, connectRabbit, consume, createLogger, Queues, requireEnv, startOutboxRelay } from '@shopstream/common';
import { createApp } from './app';
import { httpCatalogClient } from './catalogClient';
import { orderEventHandler } from './events/handlers';

const logger = createLogger('order-service');

async function main() {
  const port = Number(process.env.PORT ?? 4003);
  const jwtSecret = requireEnv('JWT_SECRET', 32);
  const catalog = httpCatalogClient(process.env.CATALOG_URL ?? 'http://localhost:4002', requireEnv('INTERNAL_TOKEN', 16));

  await mongoose.connect(process.env.MONGO_URL ?? 'mongodb://localhost:27018/orders?directConnection=true');
  await mongoose.syncIndexes();

  const rabbit = await connectRabbit(process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5673', logger);
  rabbit.on('close', () => {
    logger.fatal('RabbitMQ connection closed, exiting so Docker restarts the service');
    process.exit(1);
  });
  const consumeChannel = await rabbit.createChannel();
  await assertTopology(consumeChannel, Queues.OrderStockEvents, ['stock.*']);
  await consume(consumeChannel, Queues.OrderStockEvents, orderEventHandler, logger);
  const stopRelay = startOutboxRelay(mongoose.connection, await rabbit.createConfirmChannel(), logger);

  const server = createApp({ jwtSecret }, catalog, logger).listen(port, () => logger.info(`order-service listening on ${port}`));
  process.on('SIGTERM', () => {
    stopRelay();
    server.close(() => Promise.allSettled([rabbit.close(), mongoose.disconnect()]).finally(() => process.exit(0)));
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'order-service failed to start');
  process.exit(1);
});
