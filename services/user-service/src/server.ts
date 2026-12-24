import mongoose from 'mongoose';
import { createLogger, requireEnv } from '@shopstream/common';
import { createApp } from './app';
import { seedUsers } from './seed';

const logger = createLogger('user-service');

async function main() {
  const port = Number(process.env.PORT ?? 4001);
  const config = {
    jwtSecret: requireEnv('JWT_SECRET', 32),
    bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? 12),
  };
  await mongoose.connect(process.env.MONGO_URL ?? 'mongodb://localhost:27018/users?directConnection=true');
  await mongoose.syncIndexes(); // make sure the indexes in the schemas exist
  await seedUsers(process.env.SEED_ADMIN_PASSWORD, process.env.SEED_CUSTOMER_PASSWORD, config.bcryptRounds, logger);

  const server = createApp(config, logger).listen(port, () => logger.info(`user-service listening on ${port}`));
  process.on('SIGTERM', () => server.close(() => mongoose.disconnect().finally(() => process.exit(0))));
}

main().catch((err) => {
  logger.fatal({ err }, 'user-service failed to start');
  process.exit(1);
});
