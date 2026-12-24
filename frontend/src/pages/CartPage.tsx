import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCart, usePlaceOrder, useSetCartItem } from '../api/hooks';
import type { Cart } from '../api/types';
import { formatMoney } from '../lib/format';
import { Empty, ErrorState, InlineError, Loading } from '../components/States';

/** The cart table on its own, so it can be tested without the network. */
export function CartView({
  cart,
  onQuantity,
  onCheckout,
  busy,
}: {
  cart: Cart;
  onQuantity: (productId: string, quantity: number) => void;
  onCheckout: () => void;
  busy?: boolean;
}) {
  const blocked = cart.items.some((i) => !i.available || !i.inStock);
  return (
    <div className="card divide-y divide-slate-100">
      {cart.items.map((i) => (
        <div key={i.productId} className="flex flex-wrap items-center gap-4 p-4">
          <div className="flex-1">
            <Link to={`/products/${i.productId}`} className="font-medium">{i.name}</Link>
            <p className="text-sm text-slate-500">{formatMoney(i.unitPriceCents)} each</p>
            {!i.available && <p className="text-xs text-red-600">No longer available — please remove it.</p>}
            {i.available && !i.inStock && <p className="text-xs text-amber-700">Not enough stock for this quantity.</p>}
          </div>
          <label className="sr-only" htmlFor={`qty-${i.productId}`}>Quantity of {i.name}</label>
          <select id={`qty-${i.productId}`} className="input w-20" value={i.quantity} onChange={(e) => onQuantity(i.productId, Number(e.target.value))}>
            {Array.from({ length: Math.max(10, i.quantity) }, (_, n) => n + 1).map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
          <p className="w-24 text-right font-medium" data-testid={`line-${i.productId}`}>{formatMoney(i.lineTotalCents)}</p>
          <button className="btn-danger" onClick={() => onQuantity(i.productId, 0)} aria-label={`Remove ${i.name}`}>
            Remove
          </button>
        </div>
      ))}
      <div className="flex items-center justify-between p-4">
        <p className="text-lg">
          Total: <strong data-testid="cart-total">{formatMoney(cart.totalCents)}</strong>
        </p>
        <button className="btn-primary" onClick={onCheckout} disabled={busy || blocked}>
          {busy ? 'Placing order…' : 'Place order'}
        </button>
      </div>
    </div>
  );
}

export function CartPage() {
  const cart = useCart();
  const setItem = useSetCartItem();
  const placeOrder = usePlaceOrder();
  const navigate = useNavigate();
  // One key per checkout attempt: clicking twice sends the same key, so only one order is created.
  const [checkoutKey, setCheckoutKey] = useState(() => crypto.randomUUID());

  if (cart.isPending) return <Loading />;
  if (cart.isError) return <ErrorState error={cart.error} onRetry={() => cart.refetch()} />;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Your cart</h1>
      <InlineError error={setItem.error ?? placeOrder.error} />
      {cart.data.items.length === 0 ? (
        <Empty title="Your cart is empty">
          <Link to="/" className="btn-primary">Browse products</Link>
        </Empty>
      ) : (
        <CartView
          cart={cart.data}
          busy={placeOrder.isPending}
          onQuantity={(productId, quantity) => setItem.mutate({ productId, quantity })}
          onCheckout={async () => {
            const order = await placeOrder.mutateAsync(checkoutKey);
            setCheckoutKey(crypto.randomUUID());
            navigate(`/orders/${order.id}`);
          }}
        />
      )}
    </div>
  );
}
