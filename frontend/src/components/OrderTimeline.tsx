import type { Order } from '../api/types';
import { formatDate } from '../lib/format';

const HAPPY_PATH = ['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED'] as const;
const LABELS: Record<string, string> = {
  PENDING: 'Order placed — checking stock',
  CONFIRMED: 'Confirmed',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  REJECTED: 'Not accepted',
  CANCELLED: 'Cancelled',
};

/** The order's journey. Done steps are filled; a rejected/cancelled order ends with a red step. */
export function OrderTimeline({ order }: { order: Order }) {
  const reached = new Map(order.statusHistory.map((h) => [h.status, h]));
  const ended = order.status === 'REJECTED' || order.status === 'CANCELLED';
  const steps = ended ? [...HAPPY_PATH.filter((s) => reached.has(s)), order.status] : [...HAPPY_PATH];

  return (
    <ol aria-label="Order status" className="space-y-4">
      {steps.map((s) => {
        const h = reached.get(s);
        const done = Boolean(h);
        const bad = s === 'REJECTED' || s === 'CANCELLED';
        const current = s === order.status;
        return (
          <li key={s} className="flex items-start gap-3" aria-current={current ? 'step' : undefined}>
            <span
              className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${
                bad ? 'border-red-500 bg-red-500' : done ? 'border-indigo-600 bg-indigo-600' : 'border-slate-300 bg-white'
              } ${current && s === 'PENDING' ? 'animate-pulse' : ''}`}
            />
            <div>
              <p className={`text-sm font-medium ${done ? 'text-slate-900' : 'text-slate-400'}`}>{LABELS[s]}</p>
              {h && <p className="text-xs text-slate-500">{formatDate(h.at)}</p>}
              {h?.reason && <p className="text-xs text-red-600">{h.reason}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
