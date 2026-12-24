import { Link } from 'react-router';
import { useMarkRead, useNotifications } from '../api/hooks';
import { formatDate } from '../lib/format';
import { Empty, ErrorState, Loading } from '../components/States';

export function NotificationsPage() {
  const notifications = useNotifications();
  const markRead = useMarkRead();
  if (notifications.isPending) return <Loading />;
  if (notifications.isError) return <ErrorState error={notifications.error} onRetry={() => notifications.refetch()} />;
  const { items, unreadCount } = notifications.data;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Notifications</h1>
        {unreadCount > 0 && <button className="btn-secondary" onClick={() => markRead.mutate('all')}>Mark all as read</button>}
      </div>
      {items.length === 0 ? (
        <Empty title="No notifications yet">Order updates will appear here.</Empty>
      ) : (
        <ul className="card divide-y divide-slate-100">
          {items.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 p-4 ${n.read ? '' : 'bg-indigo-50/50'}`}>
              {!n.read && <span className="mt-1.5 h-2 w-2 rounded-full bg-indigo-600" aria-label="unread" />}
              <div className="flex-1">
                <p className="font-medium">{n.title}</p>
                <p className="text-sm text-slate-600">{n.message}</p>
                <p className="text-xs text-slate-400">{formatDate(n.createdAt)} · <Link className="text-indigo-700" to={`/orders/${n.orderId}`}>View order</Link></p>
              </div>
              {!n.read && <button className="text-sm text-indigo-700" onClick={() => markRead.mutate(n.id)}>Mark read</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
