import { useState } from 'react';
import { Link } from 'react-router';
import { useOrderAction, useOrders } from '../../api/hooks';
import type { OrderStatus } from '../../api/types';
import { formatDate, formatMoney, shortId } from '../../lib/format';
import { Pagination } from '../../components/Pagination';
import { Empty, ErrorState, InlineError, Loading } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';

const STATUSES: OrderStatus[] = ['PENDING', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'REJECTED', 'CANCELLED'];

export function AdminOrdersPage() {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const orders = useOrders(new URLSearchParams({ ...(status && { status }), page: String(page), limit: '15' }).toString());
  const action = useOrderAction();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">All orders</h1>
        <select aria-label="Filter by status" className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <InlineError error={action.error} />
      {orders.isPending ? (
        <Loading />
      ) : orders.isError ? (
        <ErrorState error={orders.error} onRetry={() => orders.refetch()} />
      ) : orders.data.items.length === 0 ? (
        <Empty title="No orders match this filter" />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr><th className="p-3">Order</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th><th className="p-3">Action</th></tr>
            </thead>
            <tbody>
              {orders.data.items.map((o) => (
                <tr key={o.id} className="border-t border-slate-100">
                  <td className="p-3"><Link className="font-mono text-indigo-700" to={`/orders/${o.id}`}>{shortId(o.id)}</Link></td>
                  <td>{formatDate(o.createdAt)}</td>
                  <td>{o.items.reduce((n, i) => n + i.quantity, 0)}</td>
                  <td>{formatMoney(o.totalCents)}</td>
                  <td><StatusBadge status={o.status} /></td>
                  <td className="p-3">
                    {o.status === 'CONFIRMED' && <button className="btn-secondary" onClick={() => action.mutate({ id: o.id, action: 'SHIPPED' })}>Mark shipped</button>}
                    {o.status === 'SHIPPED' && <button className="btn-secondary" onClick={() => action.mutate({ id: o.id, action: 'DELIVERED' })}>Mark delivered</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {orders.data && <Pagination page={page} limit={orders.data.limit} total={orders.data.total} onPage={setPage} />}
    </div>
  );
}
