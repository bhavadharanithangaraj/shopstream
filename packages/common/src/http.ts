import { randomUUID } from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { ZodError } from 'zod';
import { AppError } from './errors';
import type { Logger } from './logger';

export const CORRELATION_HEADER = 'x-correlation-id';

/**
 * Middleware: every request gets a correlation id (taken from the incoming header, or a new one).
 * It is echoed back in the response and forwarded to other services and events,
 * so one id links all log lines that belong to one user action.
 */
export function correlationId() {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.get(CORRELATION_HEADER);
    req.correlationId = incoming && /^[\w-]{1,100}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader(CORRELATION_HEADER, req.correlationId);
    next();
  };
}

/** The standard start of every service: security headers, correlation id, request logs, JSON bodies. */
export function createBaseApp(logger: Logger, { json = true }: { json?: boolean } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(correlationId());
  app.use(
    pinoHttp({
      logger,
      customProps: (req) => ({ correlationId: (req as Request).correlationId }),
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );
  if (json) app.use(express.json({ limit: '100kb' }));
  return app;
}

/** Last two middlewares of every service: unknown route → 404, then the central error handler. */
export function addErrorHandlers(app: express.Express, logger: Logger) {
  app.use((req: Request, res: Response) => {
    res.status(404).json(errorBody('NOT_FOUND', `No route for ${req.method} ${req.path}`, req));
  });

  // Express knows this is an error handler because it has 4 parameters.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const { status, body } = toErrorResponse(err, req);
    if (status >= 500) logger.error({ err, correlationId: req.correlationId }, 'Unexpected error');
    res.status(status).json(body);
  });
}

export function errorBody(code: string, message: string, req: Request, details?: unknown) {
  return { error: { code, message, ...(details === undefined ? {} : { details }) }, correlationId: req.correlationId };
}

/** Maps any thrown error to an HTTP status and the JSON error shape. Exported for unit tests. */
export function toErrorResponse(err: unknown, req: Request): { status: number; body: ReturnType<typeof errorBody> } {
  if (err instanceof AppError) {
    return { status: err.status, body: errorBody(err.code, err.message, req, err.details) };
  }
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return { status: 400, body: errorBody('VALIDATION_FAILED', 'Some fields are invalid.', req, details) };
  }
  const e = err as { name?: string; code?: number; type?: string; status?: number };
  if (e?.type === 'entity.parse.failed') {
    return { status: 400, body: errorBody('BAD_JSON', 'The request body is not valid JSON.', req) };
  }
  if (e?.type === 'entity.too.large') {
    return { status: 413, body: errorBody('TOO_LARGE', 'The request body is too large.', req) };
  }
  if (e?.name === 'CastError') {
    return { status: 400, body: errorBody('BAD_ID', 'Invalid id.', req) };
  }
  if (e?.name === 'ValidationError') {
    return { status: 400, body: errorBody('VALIDATION_FAILED', (err as Error).message, req) };
  }
  if (e?.code === 11000) {
    return { status: 409, body: errorBody('DUPLICATE', 'This already exists.', req) };
  }
  // Never leak internal details (stack traces, DB messages) to the caller.
  return { status: 500, body: errorBody('INTERNAL', 'Something went wrong. Please try again.', req) };
}
