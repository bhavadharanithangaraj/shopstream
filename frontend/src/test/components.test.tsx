import { screen, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import type { Order, Product } from '../api/types';
import { RequireRole } from '../components/Guards';
import { OrderTimeline } from '../components/OrderTimeline';
import { ProductCard } from '../components/ProductCard';
import { Empty, ErrorState } from '../components/States';
import { CartView } from '../pages/CartPage';
import { admin, customer, renderApp } from './utils';

const product: Product = {
  id: 'p1',
  name: 'Yoga Mat',
  description: '',
  priceCents: 2999,
  stock: 3,
  inStock: true,
  imageUrl: null,
  active: true,
  category: { id: 'c1', name: 'Sports', slug: 'sports' },
};

const inRouter = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('ProductCard', () => {
  it('shows price, low stock and calls onAddToCart', async () => {
    const onAdd = vi.fn();
    inRouter(<ProductCard product={product} onAddToCart={onAdd} />);
    expect(screen.getByText('$29.99')).toBeInTheDocument();
    expect(screen.getByText('Only 3 left')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(onAdd).toHaveBeenCalledWith(product);
  });

  it('disables the button when out of stock', () => {
    inRouter(<ProductCard product={{ ...product, stock: 0, inStock: false }} onAddToCart={vi.fn()} />);
    expect(screen.getByText('Out of stock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeDisabled();
  });

  it('has no buy button for admins (no handler)', () => {
    inRouter(<ProductCard product={product} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('CartView', () => {
  const cart = {
    items: [
      { productId: 'p1', name: 'Yoga Mat', unitPriceCents: 2999, quantity: 2, lineTotalCents: 5998, available: true, inStock: true },
      { productId: 'p2', name: 'Mug', unitPriceCents: 1299, quantity: 1, lineTotalCents: 1299, available: true, inStock: true },
    ],
    totalCents: 7297,
  };

  it('shows line totals and the cart total', () => {
    inRouter(<CartView cart={cart} onQuantity={vi.fn()} onCheckout={vi.fn()} />);
    expect(screen.getByTestId('line-p1')).toHaveTextContent('$59.98');
    expect(screen.getByTestId('cart-total')).toHaveTextContent('$72.97');
  });

  it('changes quantity, removes items and checks out', async () => {
    const onQuantity = vi.fn();
    const onCheckout = vi.fn();
    inRouter(<CartView cart={cart} onQuantity={onQuantity} onCheckout={onCheckout} />);
    await userEvent.selectOptions(screen.getByLabelText('Quantity of Mug'), '3');
    expect(onQuantity).toHaveBeenCalledWith('p2', 3);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Yoga Mat' }));
    expect(onQuantity).toHaveBeenCalledWith('p1', 0);
    await userEvent.click(screen.getByRole('button', { name: 'Place order' }));
    expect(onCheckout).toHaveBeenCalled();
  });

  it('blocks checkout when an item is unavailable', () => {
    const bad = { ...cart, items: [{ ...cart.items[0], available: false }] };
    inRouter(<CartView cart={bad} onQuantity={vi.fn()} onCheckout={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Place order' })).toBeDisabled();
    expect(screen.getByText(/No longer available/)).toBeInTheDocument();
  });
});

describe('OrderTimeline', () => {
  const base: Order = {
    id: 'o1',
    userId: 'u1',
    items: [],
    totalCents: 100,
    status: 'CONFIRMED',
    statusHistory: [
      { status: 'PENDING', at: '2026-12-24T10:00:00Z' },
      { status: 'CONFIRMED', at: '2026-12-24T10:00:02Z' },
    ],
    createdAt: '2026-12-24T10:00:00Z',
  };

  it('marks the current step and shows the future ones', () => {
    render(<OrderTimeline order={base} />);
    const steps = screen.getAllByRole('listitem');
    expect(steps.map((s) => s.textContent)).toEqual([
      expect.stringContaining('Order placed'),
      expect.stringContaining('Confirmed'),
      'Shipped',
      'Delivered',
    ]);
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
  });

  it('ends with the rejection reason for a rejected order', () => {
    render(
      <OrderTimeline
        order={{ ...base, status: 'REJECTED', statusHistory: [base.statusHistory[0], { status: 'REJECTED', at: '2026-12-24T10:00:03Z', reason: 'Not enough stock' }] }}
      />,
    );
    expect(screen.getByText('Not accepted')).toBeInTheDocument();
    expect(screen.getByText('Not enough stock')).toBeInTheDocument();
    expect(screen.queryByText('Shipped')).not.toBeInTheDocument();
  });
});

describe('RequireRole', () => {
  it('sends anonymous visitors to the login page', () => {
    renderApp(<RequireRole role="admin"><p>Secret dashboard</p></RequireRole>, { path: '/admin/dashboard' });
    expect(screen.getByText('Login page')).toBeInTheDocument();
  });

  it('shows admin pages to admins and hides them from customers', () => {
    const { unmount } = renderApp(<RequireRole role="admin"><p>Secret dashboard</p></RequireRole>, { user: admin });
    expect(screen.getByText('Secret dashboard')).toBeInTheDocument();
    unmount();
    renderApp(<RequireRole role="admin"><p>Secret dashboard</p></RequireRole>, { user: customer });
    expect(screen.queryByText('Secret dashboard')).not.toBeInTheDocument();
  });
});

describe('states', () => {
  it('ErrorState shows the API message and retries', async () => {
    const retry = vi.fn();
    render(<ErrorState error={new ApiError(503, 'X', 'Service down')} onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Service down');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalled();
  });

  it('Empty shows its title', () => {
    render(<Empty title="No orders yet" />);
    expect(screen.getByText('No orders yet')).toBeInTheDocument();
  });
});
