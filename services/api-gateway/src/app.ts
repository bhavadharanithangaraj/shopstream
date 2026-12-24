import cors from 'cors';
import type { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createProxyMiddleware } from 'http-proxy-middleware';
import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http';
import {
  addErrorHandlers,
  bearerToken,
  createBaseApp,
  CORRELATION_HEADER,
  errorBody,
  UnauthorizedError,
  verifyToken,
  type Logger,
} from '@shopstream/common';
import type { GatewayConfig } from './config';
import { isPublic, routeTable } from './routes';

/**
 * The API gateway: the single entry point for the browser.
 * Order matters — each middleware runs top to bottom:
 *   helmet → correlation id → logs → CORS → rate limits → JWT check → proxy to the right service
 * No JSON body parsing here: bodies are streamed straight through to the services.
 */
export function createApp(config: GatewayConfig, logger: Logger) {
  const app = createBaseApp(logger, { json: false });

  app.use(cors({ origin: config.corsOrigins, exposedHeaders: [CORRELATION_HEADER] }));

  // Health: the gateway itself plus a quick check of each service.
  app.get('/health', async (_req, res) => {
    const entries = await Promise.all(
      Object.entries(config.services).map(async ([name, url]) => {
        try {
          const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) });
          return [name, r.ok ? 'UP' : 'DOWN'] as const;
        } catch {
          return [name, 'DOWN'] as const;
        }
      }),
    );
    res.json({ status: 'UP', service: 'api-gateway', dependencies: Object.fromEntries(entries) });
  });

  // RATE LIMITING: too many requests from one IP in a minute → 429. Login/signup get a much lower limit
  // to slow down password guessing.
  const tooMany = (req: Request, res: Response) =>
    res.status(429).json(errorBody('RATE_LIMITED', 'Too many requests. Please wait a minute and try again.', req));
  app.use('/api', rateLimit({ windowMs: 60_000, limit: config.rateLimit.general, standardHeaders: 'draft-8', legacyHeaders: false, handler: tooMany }));
  app.use('/api/auth', rateLimit({ windowMs: 60_000, limit: config.rateLimit.auth, standardHeaders: 'draft-8', legacyHeaders: false, handler: tooMany }));

  // AUTH: reject requests without a valid token early, before they reach a service.
  // The services check the token again themselves (and check the role).
  app.use('/api', (req: Request, _res: Response, next: NextFunction) => {
    if (isPublic(req.method, req.originalUrl.split('?')[0])) return next();
    const token = bearerToken(req);
    if (!token) throw new UnauthorizedError();
    req.user = verifyToken(token, config.jwtSecret);
    next();
  });

  // PROXY: forward each request to its service, adding the correlation id.
  for (const route of routeTable(config.services)) {
    app.use(
      createProxyMiddleware<IncomingMessage, ServerResponse>({
        target: route.target,
        changeOrigin: true,
        // "/api/orders" and "/api/orders/..." match; "/api/ordersXYZ" doesn't.
        pathFilter: (path: string) => route.prefixes.some((p) => path === p || path.startsWith(`${p}/`)),
        proxyTimeout: 10_000,
        on: {
          proxyReq: (proxyReq: ClientRequest, req: IncomingMessage) => {
            proxyReq.setHeader(CORRELATION_HEADER, (req as Request).correlationId);
          },
          error: (err, req, res) => {
            logger.error({ err, correlationId: (req as Request).correlationId, target: route.target }, 'Upstream service unavailable');
            const out = res as ServerResponse;
            if (!out.headersSent) {
              out.writeHead(502, { 'content-type': 'application/json' });
              out.end(JSON.stringify(errorBody('BAD_GATEWAY', 'A service is temporarily unavailable. Please try again.', req as Request)));
            }
          },
        },
      }),
    );
  }

  addErrorHandlers(app, logger);
  return app;
}
