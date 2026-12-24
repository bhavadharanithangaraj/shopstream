import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductsPage } from '../pages/ProductsPage';
import { renderApp } from './utils';

/** Page-level tests with a mocked fetch: loading → data, empty, and error states. */
function mockFetch(handler: (url: string) => { status: number; body: unknown }) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const { status, body } = handler(url);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }));
}

afterEach(() => vi.unstubAllGlobals());

const page = (items: unknown[]) => ({ items, page: 1, limit: 12, total: items.length });
const mat = { id: 'p1', name: 'Yoga Mat', description: '', priceCents: 2999, stock: 9, inStock: true, imageUrl: null, active: true, category: { id: 'c', name: 'Sports' } };

describe('ProductsPage', () => {
  it('loads and shows products', async () => {
    mockFetch((url) => ({ status: 200, body: url.startsWith('/api/categories') ? [] : page([mat]) }));
    renderApp(<ProductsPage />);
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(await screen.findByText('Yoga Mat')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    mockFetch((url) => ({ status: 200, body: url.startsWith('/api/categories') ? [] : page([]) }));
    renderApp(<ProductsPage />, { path: '/?search=zzz' });
    expect(await screen.findByText('No products found')).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes('search=zzz'))).toBe(true));
  });

  it('shows an error state with the server message', async () => {
    mockFetch((url) =>
      url.startsWith('/api/categories') ? { status: 200, body: [] } : { status: 502, body: { error: { code: 'BAD_GATEWAY', message: 'A service is temporarily unavailable.' } } },
    );
    renderApp(<ProductsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('A service is temporarily unavailable.');
  });
});
