import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { AuthProvider } from '../auth/AuthContext';
import type { User } from '../api/types';

/** Renders UI with the same providers as the real app, at a given URL, optionally logged in. */
export function renderApp(ui: ReactNode, { path = '/', user }: { path?: string; user?: User } = {}) {
  if (user) localStorage.setItem('shopstream.auth', JSON.stringify({ token: 'test-token', user }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="*" element={ui} />
            <Route path="/login" element={<p>Login page</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

export const customer: User = { id: 'u1', email: 'alice@example.com', name: 'Alice', role: 'customer' };
export const admin: User = { id: 'a1', email: 'admin@shopstream.test', name: 'Ada', role: 'admin' };
