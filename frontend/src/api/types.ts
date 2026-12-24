/** Shapes returned by the API gateway (see docs/DESIGN.md section 6). */
export type Role = 'customer' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  inStock: boolean;
  imageUrl: string | null;
  active: boolean;
  category: { id: string; name?: string; slug?: string };
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface CartLine {
  productId: string;
  name: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
  available: boolean;
  inStock: boolean;
}

export interface Cart {
  items: CartLine[];
  totalCents: number;
}

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED';

export interface Order {
  id: string;
  userId: string;
  items: { productId: string; name: string; categoryName: string; unitPriceCents: number; quantity: number; lineTotalCents: number }[];
  totalCents: number;
  status: OrderStatus;
  statusHistory: { status: OrderStatus; at: string; reason?: string }[];
  createdAt: string;
}

export interface Notification {
  id: string;
  type: string;
  orderId: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface SalesPerDay {
  from: string;
  to: string;
  totalRevenueCents: number;
  totalOrders: number;
  days: { date: string; revenueCents: number; orders: number }[];
}
