import { Link } from 'react-router';
import type { Product } from '../api/types';
import { formatMoney } from '../lib/format';

interface Props {
  product: Product;
  /** Not given = the visitor can't buy (admin), so no button is shown. */
  onAddToCart?: (product: Product) => void;
  adding?: boolean;
}

/** One product tile. The coloured block with initials stands in for a product photo. */
export function ProductCard({ product, onAddToCart, adding }: Props) {
  const initials = product.name.split(' ').slice(0, 2).map((w) => w[0]).join('');
  const hue = [...product.name].reduce((h, c) => h + c.charCodeAt(0), 0) % 360;
  return (
    <article className="card flex flex-col overflow-hidden">
      <Link to={`/products/${product.id}`} className="block">
        <div className="flex h-32 items-center justify-center text-3xl font-bold text-white" style={{ background: `hsl(${hue} 60% 55%)` }} aria-hidden>
          {initials}
        </div>
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <p className="text-xs uppercase tracking-wide text-slate-500">{product.category.name}</p>
        <Link to={`/products/${product.id}`} className="font-medium text-slate-900 hover:text-indigo-700">
          {product.name}
        </Link>
        <p className="text-lg font-semibold">{formatMoney(product.priceCents)}</p>
        <p className={`text-xs ${product.stock === 0 ? 'text-red-600' : product.stock <= 5 ? 'text-amber-600' : 'text-green-700'}`}>
          {product.stock === 0 ? 'Out of stock' : product.stock <= 5 ? `Only ${product.stock} left` : 'In stock'}
        </p>
        {onAddToCart && (
          <button className="btn-primary mt-auto" disabled={!product.inStock || adding} onClick={() => onAddToCart(product)}>
            {adding ? 'Adding…' : 'Add to cart'}
          </button>
        )}
      </div>
    </article>
  );
}
