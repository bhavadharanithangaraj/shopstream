/**
 * The order life cycle. Only these moves are allowed:
 *
 *   PENDING ──stock.reserved──▶ CONFIRMED ──admin──▶ SHIPPED ──admin──▶ DELIVERED
 *      │ └──stock.failed──▶ REJECTED     │
 *      └──customer──▶ CANCELLED ◀──customer (before shipping)
 */
export const ORDER_STATUSES = ['PENDING', 'CONFIRMED', 'REJECTED', 'SHIPPED', 'DELIVERED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['CONFIRMED', 'REJECTED', 'CANCELLED'],
  CONFIRMED: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  REJECTED: [],
  DELIVERED: [],
  CANCELLED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Statuses an order may move to `to` from (used for atomic "update only if still in X" queries). */
export function statusesThatCanBecome(to: OrderStatus): OrderStatus[] {
  return ORDER_STATUSES.filter((from) => canTransition(from, to));
}

/** Orders that count as sales in reports. */
export const SALES_STATUSES: OrderStatus[] = ['CONFIRMED', 'SHIPPED', 'DELIVERED'];
