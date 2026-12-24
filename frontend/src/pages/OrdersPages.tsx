import { Link, useParams } from 'react-router';
import { useOrder, useOrderAction, useOrders } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { formatDate, formatMoney, shortId } from '../lib/format';
import { OrderTimeline } from '../components/OrderTimeline';
import { Empty, ErrorState, InlineError, Loading } from '../components/States';
import { StatusBadge } from '../components/StatusBadge';

export function OrdersPage() {
  const orders = useOrders('limit=50');
  if (orders.isPending) return <Loading />;
  if (orders.isError) return <ErrorState error={orders.error} onRetry={() => orders.refetch()} />;
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">My orders</h1>
      {orders.data.items.length === 0 ? (
        <Empty title="No orders yet">
          <Link to="/" className="btn-primary">Start shopping</Link>
        </Empty>
      ) : (
        <ul className="card divide-y divide-slate-100">
          {orders.data.items.map((o) => (
            <li key={o.id}>
              <Link to={`/orders/${o.id}`} className="flex items-center gap-4 p-4 hover:bg-slate-50">
                <span className="font-mono text-sm">{shortId(o.id)}</span>
                <span className="flex-1 text-sm text-slate-500">{formatDate(o.createdAt)} · {o.items.length} item(s)</span>
                <span className="font-medium">{formatMoney(o.totalCents)}</span>
                <StatusBadge status={o.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const order = useOrder(id);
  const action = useOrderAction();
  const { user } = useAuth();

  if (order.isPending) return <Loading />;
  if (order.isError) return <ErrorState error={order.error} onRetry={() => order.refetch()} />;
  const o = order.data;
  const canCancel = user?.role === 'customer' && (o.status === 'PENDING' || o.status === 'CONFIRMED');

  return (
    <div className="grid gap-6 md:grid-cols-3">
      <div className="card p-6 md:col-span-2">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-2xl font-bold">Order {shortId(o.id)}</h1>
          <StatusBadge status={o.status} />
        </div>
        {o.status === 'PENDING' && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Checking stock… this page updates by itself.</p>}
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr><th className="py-2">Item</th><th>Qty</th><th className="text-right">Price</th></tr>
          </thead>
          <tbody>
            {o.items.map((i) => (
              <tr key={i.productId} className="border-t border-slate-100">
                <td className="py-2">{i.name}</td>
                <td>{i.quantity}</td>
                <td className="text-right">{formatMoney(i.lineTotalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-right text-lg">Total <strong>{formatMoney(o.totalCents)}</strong></p>
        <InlineError error={action.error} />
        <div className="mt-4 flex gap-2">
          {canCancel && (
            <button className="btn-danger" disabled={action.isPending} onClick={() => action.mutate({ id: o.id, action: 'cancel' })}>
              Cancel order
            </button>
          )}
          {user?.role === 'admin' && o.status === 'CONFIRMED' && (
            <button className="btn-primary" onClick={() => action.mutate({ id: o.id, action: 'SHIPPED' })}>Mark shipped</button>
          )}
          {user?.role === 'admin' && o.status === 'SHIPPED' && (
            <button className="btn-primary" onClick={() => action.mutate({ id: o.id, action: 'DELIVERED' })}>Mark delivered</button>
          )}
        </div>
      </div>
      <div className="card p-6">
        <h2 className="mb-4 font-semibold">Status</h2>
        <OrderTimeline order={o} />
      </div>
    </div>
  );
}
