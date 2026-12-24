import mongoose from 'mongoose';
import { addErrorHandlers, createBaseApp, type Logger } from '@shopstream/common';
import { categoryRoutes } from './routes/categories';
import { internalRoutes } from './routes/internal';
import { productRoutes } from './routes/products';

export interface CatalogConfig {
  jwtSecret: string;
  internalToken: string;
}

export function createApp(config: CatalogConfig, logger: Logger) {
  const app = createBaseApp(logger);

  app.get('/health', (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({ status: dbUp ? 'UP' : 'DOWN', service: 'catalog-service' });
  });

  app.use('/api', categoryRoutes(config.jwtSecret));
  app.use('/api', productRoutes(config.jwtSecret));
  app.use('/internal', internalRoutes(config.internalToken));
  addErrorHandlers(app, logger);
  return app;
}
