import mongoose from 'mongoose';
import { assertTopology, connectRabbit, consume, createLogger, Queues, requireEnv } from '@shopstream/common';
import { createApp } from './app';
import { notificationHandler } from './handler';

const logger = createLogger('notification-service');

async function main() {
  const port = Number(process.env.PORT ?? 4004);
  const jwtSecret = requireEnv('JWT_SECRET', 32);
  await mongoose.connect(process.env.MONGO_URL ?? 'mongodb://localhost:27018/notifications?directConnection=true');
  await mongoose.syncIndexes();

  const rabbit = await connectRabbit(process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5673', logger);
  rabbit.on('close', () => {
    logger.fatal('RabbitMQ connection closed, exiting so Docker restarts the service');
    process.exit(1);
  });
  const channel = await rabbit.createChannel();
  await assertTopology(channel, Queues.NotificationOrderEvents, ['order.*']);
  await consume(channel, Queues.NotificationOrderEvents, notificationHandler(logger), logger);

  const server = createApp({ jwtSecret }, logger).listen(port, () => logger.info(`notification-service listening on ${port}`));
  process.on('SIGTERM', () => server.close(() => Promise.allSettled([rabbit.close(), mongoose.disconnect()]).finally(() => process.exit(0))));
}

main().catch((err) => {
  logger.fatal({ err }, 'notification-service failed to start');
  process.exit(1);
});
