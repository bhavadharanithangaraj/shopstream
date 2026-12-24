import { useQuery } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { customer, renderApp } from './utils';

afterEach(() => vi.unstubAllGlobals());

function WhoAmI() {
  const q = useQuery({ queryKey: ['me'], queryFn: () => api<{ name: string }>('/api/auth/me') });
  return <p>{q.data?.name ?? 'loading'}</p>;
}

describe('AuthProvider', () => {
  it('sends the saved token on the very first request after a page refresh', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ name: 'Alice' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    renderApp(<WhoAmI />, { user: customer }); // session already in localStorage, like after a refresh
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer test-token');
  });
});
