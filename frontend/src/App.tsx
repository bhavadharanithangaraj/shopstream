import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { RequireRole } from './components/Guards';
import { Layout } from './components/Layout';
import { Empty, Loading } from './components/States';
import { AdminOrdersPage } from './pages/admin/AdminOrdersPage';
import { AdminProductsPage } from './pages/admin/AdminProductsPage';
import { LoginPage, SignupPage } from './pages/AuthPages';
import { CartPage } from './pages/CartPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { OrderDetailPage, OrdersPage } from './pages/OrdersPages';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { ProductsPage } from './pages/ProductsPage';

// The dashboard pulls in the charting library, so it is loaded only when an admin opens it.
const DashboardPage = lazy(() => import('./pages/admin/DashboardPage').then((m) => ({ default: m.DashboardPage })));

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ProductsPage />} />
        <Route path="products/:id" element={<ProductDetailPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="signup" element={<SignupPage />} />
        <Route path="cart" element={<RequireRole role="customer"><CartPage /></RequireRole>} />
        <Route path="orders" element={<RequireRole role="customer"><OrdersPage /></RequireRole>} />
        <Route path="orders/:id" element={<RequireRole><OrderDetailPage /></RequireRole>} />
        <Route path="notifications" element={<RequireRole role="customer"><NotificationsPage /></RequireRole>} />
        <Route path="admin/dashboard" element={<RequireRole role="admin"><Suspense fallback={<Loading />}><DashboardPage /></Suspense></RequireRole>} />
        <Route path="admin/orders" element={<RequireRole role="admin"><AdminOrdersPage /></RequireRole>} />
        <Route path="admin/products" element={<RequireRole role="admin"><AdminProductsPage /></RequireRole>} />
        <Route path="*" element={<Empty title="Page not found" />} />
      </Route>
    </Routes>
  );
}
