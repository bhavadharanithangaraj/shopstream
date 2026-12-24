import mongoose from 'mongoose';
import { addErrorHandlers, createBaseApp, type Logger } from '@shopstream/common';
import { authRoutes, type AuthConfig } from './routes/auth';

/** Builds the Express app. No network listening here, so tests can drive it with Supertest. */
export function createApp(config: AuthConfig, logger: Logger) {
  const app = createBaseApp(logger);

  app.get('/health', (_req, res) => {
    const dbUp = mongoose.connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({ status: dbUp ? 'UP' : 'DOWN', service: 'user-service' });
  });

  app.use('/api', authRoutes(config));
  addErrorHandlers(app, logger);
  return app;
}
