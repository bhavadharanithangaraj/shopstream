import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, configureApi } from '../api/client';
import type { User } from '../api/types';

interface AuthState {
  user: User | null;
  token: string | null;
  login: (email: string, password: string) => Promise<User>;
  signup: (name: string, email: string, password: string) => Promise<User>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);
const STORAGE_KEY = 'shopstream.auth';

function loadSession(): { token: string; user: User } | null {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

/** Keeps the logged-in user and token (also in localStorage, so a page refresh keeps you logged in). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(loadSession);
  const queryClient = useQueryClient();

  const logout = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setSession(null);
    queryClient.clear(); // never show the previous user's cached data
  }, [queryClient]);

  // The API client reads the token from here and logs out on a 401.
  useEffect(() => configureApi({ getToken: () => session?.token ?? null, onUnauthorized: logout }), [session, logout]);

  const save = useCallback((s: { token: string; user: User }) => {
    configureApi({ getToken: () => s.token, onUnauthorized: logout });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    setSession(s);
    return s.user;
  }, [logout]);

  const value = useMemo<AuthState>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      login: async (email, password) => save(await api('/api/auth/login', { method: 'POST', body: { email, password } })),
      signup: async (name, email, password) => save(await api('/api/auth/signup', { method: 'POST', body: { name, email, password } })),
      logout,
    }),
    [session, save, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
