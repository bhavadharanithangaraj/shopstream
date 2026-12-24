import pino from 'pino';

/**
 * Structured logs: one JSON object per line, so tools can search by field
 * (e.g. every line with correlationId "c-123" across all services).
 */
export function createLogger(service: string) {
  return pino({
    name: service,
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    base: { service },
    redact: ['req.headers.authorization', 'req.headers["x-internal-token"]', '*.password', '*.passwordHash'],
  });
}

export type Logger = ReturnType<typeof createLogger>;
