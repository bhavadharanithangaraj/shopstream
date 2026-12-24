import mongoose from 'mongoose';
import { addErrorHandlers, createBaseApp, type Logger } from '@shopstream/common';
import type { CatalogClient } from './catalogClient';
import { cartRoutes } from './routes/cart';
import { orderRoutes } from './routes/orders';
import { reportRoutes } from './routes/reports';

export interface OrderConfig {
  jwtSecret: string;
}

/** The catalogue client is passed in (dependency injection), so tests can use a fake one. */
export function createApp(config: OrderConfig, catalog: CatalogClient, logger: Logger) {
  const app = createBaseApp(logger);

  app.get('/health', (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({ status: dbUp ? 'UP' : 'DOWN', service: 'order-service' });
  });

  app.use('/api', cartRoutes(config.jwtSecret, catalog));
  app.use('/api', orderRoutes(config.jwtSecret, catalog));
  app.use('/api', reportRoutes(config.jwtSecret));
  addErrorHandlers(app, logger);
  return app;
}
