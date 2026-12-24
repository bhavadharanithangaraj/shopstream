import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useCart, useProduct, useSetCartItem } from '../api/hooks';
import { useAuth } from '../auth/AuthContext';
import { formatMoney } from '../lib/format';
import { ErrorState, InlineError, Loading } from '../components/States';

export function ProductDetailPage() {
  const { id = '' } = useParams();
  const product = useProduct(id);
  const cart = useCart();
  const setItem = useSetCartItem();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);

  if (product.isPending) return <Loading />;
  if (product.isError) return <ErrorState error={product.error} onRetry={() => product.refetch()} />;
  const p = product.data;
  const inCart = cart.data?.items.find((i) => i.productId === p.id)?.quantity ?? 0;

  async function add() {
    if (!user) return navigate('/login', { state: { from: `/products/${p.id}` } });
    await setItem.mutateAsync({ productId: p.id, quantity: Math.min(99, inCart + qty) });
    setAdded(true);
  }

  return (
    <div className="card grid gap-8 p-6 md:grid-cols-2">
      <div className="flex h-64 items-center justify-center rounded-xl bg-indigo-500 text-6xl font-bold text-white" aria-hidden>
        {p.name.slice(0, 2)}
      </div>
      <div className="space-y-4">
        <Link to="/" className="text-sm text-indigo-700">← All products</Link>
        <h1 className="text-3xl font-bold">{p.name}</h1>
        <p className="text-slate-600">{p.description}</p>
        <p className="text-2xl font-semibold">{formatMoney(p.priceCents)}</p>
        <p className={p.inStock ? 'text-green-700' : 'text-red-600'}>{p.inStock ? `${p.stock} in stock` : 'Out of stock'}</p>
        {user?.role !== 'admin' && (
          <div className="flex items-center gap-3">
            <label className="sr-only" htmlFor="qty">Quantity</label>
            <input id="qty" type="number" min={1} max={Math.max(1, p.stock)} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value)))} className="input w-20" />
            <button className="btn-primary" disabled={!p.inStock || setItem.isPending} onClick={add}>
              Add to cart
            </button>
          </div>
        )}
        {added && (
          <p className="text-sm text-green-700">
            Added! <Link className="underline" to="/cart">Go to cart</Link>
          </p>
        )}
        <InlineError error={setItem.error} />
      </div>
    </div>
  );
}
