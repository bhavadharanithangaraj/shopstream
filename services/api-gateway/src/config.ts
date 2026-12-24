import { requireEnv } from '@shopstream/common';

export interface GatewayConfig {
  jwtSecret: string;
  corsOrigins: string[];
  services: { users: string; catalog: string; orders: string; notifications: string };
  /** Requests per minute per IP: everything / only the login + signup routes. */
  rateLimit: { general: number; auth: number };
}

export function loadConfig(): GatewayConfig {
  return {
    jwtSecret: requireEnv('JWT_SECRET', 32),
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5176').split(',').map((s) => s.trim()),
    services: {
      users: process.env.USER_SERVICE_URL ?? 'http://localhost:4001',
      catalog: process.env.CATALOG_SERVICE_URL ?? 'http://localhost:4002',
      orders: process.env.ORDER_SERVICE_URL ?? 'http://localhost:4003',
      notifications: process.env.NOTIFICATION_SERVICE_URL ?? 'http://localhost:4004',
    },
    rateLimit: { general: Number(process.env.RATE_LIMIT_PER_MIN ?? 300), auth: Number(process.env.AUTH_RATE_LIMIT_PER_MIN ?? 10) },
  };
}
