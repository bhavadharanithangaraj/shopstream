import type { GatewayConfig } from './config';

/** Which path prefix goes to which service. The path is forwarded unchanged (services also use /api/...). */
export function routeTable(services: GatewayConfig['services']) {
  return [
    { prefixes: ['/api/auth', '/api/users'], target: services.users },
    { prefixes: ['/api/products', '/api/categories'], target: services.catalog },
    { prefixes: ['/api/cart', '/api/orders', '/api/reports'], target: services.orders },
    { prefixes: ['/api/notifications'], target: services.notifications },
  ];
}

/** Requests that don't need a token. Everything else must carry a valid JWT. */
const PUBLIC_ROUTES: { method: string; path: RegExp }[] = [
  { method: 'POST', path: /^\/api\/auth\/(signup|login)$/ },
  { method: 'GET', path: /^\/api\/(products|categories)(\/[^/]+)?$/ },
];

export function isPublic(method: string, path: string): boolean {
  return PUBLIC_ROUTES.some((r) => r.method === method && r.path.test(path));
}
