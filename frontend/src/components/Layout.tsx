import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { useCart, useNotifications } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:text-slate-900'}`;

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const cart = useCart();
  const notifications = useNotifications();
  const cartCount = cart.data?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const unread = notifications.data?.unreadCount ?? 0;

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-3">
          <Link to="/" className="mr-4 text-xl font-bold text-indigo-700">
            ShopStream
          </Link>
          <NavLink to="/" end className={navClass}>
            Products
          </NavLink>
          {user?.role === 'customer' && (
            <>
              <NavLink to="/orders" className={navClass}>
                My orders
              </NavLink>
              <NavLink to="/cart" className={navClass}>
                Cart{cartCount > 0 && <span className="ml-1 rounded-full bg-indigo-600 px-2 text-xs text-white">{cartCount}</span>}
              </NavLink>
              <NavLink to="/notifications" className={navClass} aria-label={`Notifications, ${unread} unread`}>
                🔔{unread > 0 && <span className="ml-1 rounded-full bg-red-600 px-2 text-xs text-white">{unread}</span>}
              </NavLink>
            </>
          )}
          {user?.role === 'admin' && (
            <>
              <NavLink to="/admin/dashboard" className={navClass}>
                Dashboard
              </NavLink>
              <NavLink to="/admin/orders" className={navClass}>
                Orders
              </NavLink>
              <NavLink to="/admin/products" className={navClass}>
                Manage products
              </NavLink>
            </>
          )}
          <div className="ml-auto flex items-center gap-3 text-sm">
            {user ? (
              <>
                <span className="text-slate-600">
                  {user.name} {user.role === 'admin' && <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-white">admin</span>}
                </span>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    logout();
                    navigate('/');
                  }}
                >
                  Log out
                </button>
              </>
            ) : (
              <>
                <Link to="/login" className="btn-secondary">
                  Log in
                </Link>
                <Link to="/signup" className="btn-primary">
                  Sign up
                </Link>
              </>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
