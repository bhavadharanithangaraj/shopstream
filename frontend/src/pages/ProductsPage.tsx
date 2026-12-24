import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useCart, useCategories, useProducts, useSetCartItem } from '../api/hooks';
import type { Product } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Pagination } from '../components/Pagination';
import { ProductCard } from '../components/ProductCard';
import { Empty, ErrorState, InlineError, Loading } from '../components/States';

/** Product grid. Filters live in the URL (?search=&category=&sort=&page=), so they survive refresh and can be shared. */
export function ProductsPage() {
  const [params, setParams] = useSearchParams();
  const query = new URLSearchParams(params);
  if (!query.has('limit')) query.set('limit', '12');
  const products = useProducts(query);
  const categories = useCategories();
  const { user } = useAuth();
  const navigate = useNavigate();
  const addItem = useSetCartItem();
  const cart = useCart();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [addingId, setAddingId] = useState<string | null>(null);

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  };

  async function addToCart(p: Product) {
    if (!user) return navigate('/login', { state: { from: '/' } });
    setAddingId(p.id);
    // "Add" = one more than is already in the cart (the cart is cached by React Query).
    const inCart = cart.data?.items.find((i) => i.productId === p.id)?.quantity ?? 0;
    try {
      await addItem.mutateAsync({ productId: p.id, quantity: Math.min(99, inCart + 1) });
    } finally {
      setAddingId(null);
    }
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <form
          className="flex flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            update('search', search.trim());
          }}
        >
          <input aria-label="Search products" className="input" placeholder="Search products…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn-primary">Search</button>
        </form>
        <select aria-label="Category" className="input w-auto" value={params.get('category') ?? ''} onChange={(e) => update('category', e.target.value)}>
          <option value="">All categories</option>
          {categories.data?.map((c) => (
            <option key={c.id} value={c.slug}>{c.name}</option>
          ))}
        </select>
        <select aria-label="Sort" className="input w-auto" value={params.get('sort') ?? ''} onChange={(e) => update('sort', e.target.value)}>
          <option value="">Newest</option>
          <option value="price">Price: low to high</option>
          <option value="-price">Price: high to low</option>
          <option value="name">Name</option>
        </select>
      </div>

      <InlineError error={addItem.error} />
      {products.isPending ? (
        <Loading rows={4} />
      ) : products.isError ? (
        <ErrorState error={products.error} onRetry={() => products.refetch()} />
      ) : products.data.items.length === 0 ? (
        <Empty title="No products found">Try another search or category.</Empty>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {products.data.items.map((p) => (
              <ProductCard key={p.id} product={p} onAddToCart={user?.role === 'admin' ? undefined : addToCart} adding={addingId === p.id} />
            ))}
          </div>
          <Pagination page={products.data.page} limit={products.data.limit} total={products.data.total} onPage={(p) => update('page', String(p))} />
        </>
      )}
    </div>
  );
}
