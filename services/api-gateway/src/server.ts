import { createLogger } from '@shopstream/common';
import { createApp } from './app';
import { loadConfig } from './config';

const logger = createLogger('api-gateway');

try {
  const config = loadConfig();
  const port = Number(process.env.PORT ?? 4000);
  const server = createApp(config, logger).listen(port, () => logger.info(`api-gateway listening on ${port}`));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
} catch (err) {
  logger.fatal({ err }, 'api-gateway failed to start');
  process.exit(1);
}
