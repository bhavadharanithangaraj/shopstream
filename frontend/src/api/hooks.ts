import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { api } from './client';
import type { Cart, Category, Notification, Order, Page, Product, SalesPerDay } from './types';

/**
 * React Query in simple words: useQuery fetches and CACHES data under a key (e.g. ['cart']);
 * useMutation changes data and then "invalidates" keys so the related queries refetch.
 */
export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/api/categories'), staleTime: 60_000 });

export const useProducts = (params: URLSearchParams) =>
  useQuery({ queryKey: ['products', params.toString()], queryFn: () => api<Page<Product>>(`/api/products?${params}`) });

export const useProduct = (id: string) => useQuery({ queryKey: ['product', id], queryFn: () => api<Product>(`/api/products/${id}`) });

export function useCart() {
  const { user } = useAuth();
  return useQuery({ queryKey: ['cart'], queryFn: () => api<Cart>('/api/cart'), enabled: user?.role === 'customer' });
}

export function useSetCartItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ productId, quantity }: { productId: string; quantity: number }) =>
      api<Cart>(`/api/cart/items/${productId}`, { method: 'PUT', body: { quantity } }),
    onSuccess: (cart) => qc.setQueryData(['cart'], cart),
  });
}

export function usePlaceOrder() {
  const qc = useQueryClient();
  return useMutation({
    // The Idempotency-Key makes a double click (or a retry after a timeout) create only one order.
    mutationFn: (idempotencyKey: string) => api<Order>('/api/orders', { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cart'] });
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export const useOrders = (params: string) => useQuery({ queryKey: ['orders', params], queryFn: () => api<Page<Order>>(`/api/orders?${params}`) });

/** Polls every 2 s while the order is PENDING, so the page updates when the stock decision arrives. */
export const useOrder = (id: string) =>
  useQuery({
    queryKey: ['order', id],
    queryFn: () => api<Order>(`/api/orders/${id}`),
    refetchInterval: (query) => (query.state.data?.status === 'PENDING' ? 2000 : false),
  });

export function useOrderAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'cancel' | 'SHIPPED' | 'DELIVERED' }) =>
      action === 'cancel'
        ? api<Order>(`/api/orders/${id}/cancel`, { method: 'POST' })
        : api<Order>(`/api/orders/${id}/status`, { method: 'PATCH', body: { status: action } }),
    onSuccess: (order) => {
      qc.setQueryData(['order', order.id], order);
      qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export function useNotifications() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: Notification[]; unreadCount: number }>('/api/notifications?limit=50'),
    enabled: user?.role === 'customer',
    refetchInterval: 15_000,
  });
}

export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string | 'all') =>
      api(id === 'all' ? '/api/notifications/read-all' : `/api/notifications/${id}/read`, { method: 'PATCH' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export const useReport = <T,>(name: 'sales-per-day' | 'top-products' | 'revenue-by-category', params: string) =>
  useQuery({ queryKey: ['report', name, params], queryFn: () => api<T>(`/api/reports/${name}?${params}`) });

export type { SalesPerDay };
