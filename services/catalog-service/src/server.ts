import mongoose from 'mongoose';
import { createLogger, requireEnv } from '@shopstream/common';
import { createApp } from './app';
import { seedCatalog } from './seed';

const logger = createLogger('catalog-service');

async function main() {
  const port = Number(process.env.PORT ?? 4002);
  const config = { jwtSecret: requireEnv('JWT_SECRET', 32), internalToken: requireEnv('INTERNAL_TOKEN', 16) };
  await mongoose.connect(process.env.MONGO_URL ?? 'mongodb://localhost:27018/catalog?directConnection=true');
  await mongoose.syncIndexes();
  if (process.env.SEED_DEMO_DATA !== 'false') await seedCatalog(logger);

  const server = createApp(config, logger).listen(port, () => logger.info(`catalog-service listening on ${port}`));
  process.on('SIGTERM', () => server.close(() => mongoose.disconnect().finally(() => process.exit(0))));
}

main().catch((err) => {
  logger.fatal({ err }, 'catalog-service failed to start');
  process.exit(1);
});
