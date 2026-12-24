import mongoose from 'mongoose';
import {
  assertTopology,
  connectRabbit,
  consume,
  createLogger,
  Queues,
  requireEnv,
  RoutingKeys,
  startOutboxRelay,
} from '@shopstream/common';
import { createApp } from './app';
import { catalogEventHandler } from './events/handlers';
import { seedCatalog } from './seed';

const logger = createLogger('catalog-service');

async function main() {
  const port = Number(process.env.PORT ?? 4002);
  const config = { jwtSecret: requireEnv('JWT_SECRET', 32), internalToken: requireEnv('INTERNAL_TOKEN', 16) };
  await mongoose.connect(process.env.MONGO_URL ?? 'mongodb://localhost:27018/catalog?directConnection=true');
  await mongoose.syncIndexes();
  if (process.env.SEED_DEMO_DATA !== 'false') await seedCatalog(logger);

  // RabbitMQ: one channel to consume order events, one "confirm" channel for the outbox relay to publish.
  const rabbit = await connectRabbit(process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5673', logger);
  rabbit.on('close', () => {
    logger.fatal('RabbitMQ connection closed, exiting so Docker restarts the service');
    process.exit(1);
  });
  const consumeChannel = await rabbit.createChannel();
  await assertTopology(consumeChannel, Queues.CatalogOrderEvents, [RoutingKeys.OrderCreated, RoutingKeys.OrderCancelled]);
  await consume(consumeChannel, Queues.CatalogOrderEvents, catalogEventHandler, logger);
  const stopRelay = startOutboxRelay(mongoose.connection, await rabbit.createConfirmChannel(), logger);

  const server = createApp(config, logger).listen(port, () => logger.info(`catalog-service listening on ${port}`));
  process.on('SIGTERM', () => {
    stopRelay();
    server.close(() => Promise.allSettled([rabbit.close(), mongoose.disconnect()]).finally(() => process.exit(0)));
  });
}

main().catch((err) => {
  logger.fatal({ err }, 'catalog-service failed to start');
  process.exit(1);
});
