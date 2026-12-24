import { CORRELATION_HEADER } from '@shopstream/common';

export interface CatalogProduct {
  id: string;
  name: string;
  priceCents: number;
  stock: number;
  active: boolean;
  categoryName: string;
}

/** How order-service asks catalog-service for real product data. An interface, so tests can pass a fake. */
export interface CatalogClient {
  getProducts(ids: string[], correlationId: string): Promise<CatalogProduct[]>;
}

export function httpCatalogClient(baseUrl: string, internalToken: string): CatalogClient {
  return {
    async getProducts(ids, correlationId) {
      if (ids.length === 0) return [];
      const res = await fetch(`${baseUrl}/internal/products?ids=${ids.map(encodeURIComponent).join(',')}`, {
        headers: { 'x-internal-token': internalToken, [CORRELATION_HEADER]: correlationId },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`catalog-service answered ${res.status}`);
      return (await res.json()) as CatalogProduct[];
    },
  };
}
