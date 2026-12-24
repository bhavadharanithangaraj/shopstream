import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { useCategories, useProducts } from '../../api/hooks';
import type { Product } from '../../api/types';
import { formatMoney } from '../../lib/format';
import { Pagination } from '../../components/Pagination';
import { Empty, ErrorState, InlineError, Loading } from '../../components/States';

type FormState = { id?: string; name: string; description: string; price: string; stock: string; categoryId: string; active: boolean };
const EMPTY: FormState = { name: '', description: '', price: '', stock: '0', categoryId: '', active: true };

export function AdminProductsPage() {
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ includeInactive: 'true', sort: 'name', limit: '10', page: String(page) });
  const products = useProducts(params);
  const categories = useCategories();
  const qc = useQueryClient();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [adjust, setAdjust] = useState<Record<string, string>>({});

  const refresh = () => qc.invalidateQueries({ queryKey: ['products'] });

  const save = useMutation({
    mutationFn: (f: FormState) => {
      const body = {
        name: f.name,
        description: f.description,
        priceCents: Math.round(Number(f.price) * 100),
        categoryId: f.categoryId,
        active: f.active,
      };
      return f.id
        ? api<Product>(`/api/products/${f.id}`, { method: 'PATCH', body })
        : api<Product>('/api/products', { method: 'POST', body: { ...body, stock: Number(f.stock) } });
    },
    onSuccess: () => {
      setForm(EMPTY);
      refresh();
    },
  });

  const changeStock = useMutation({
    mutationFn: ({ id, adjustBy }: { id: string; adjustBy: number }) => api<Product>(`/api/products/${id}/stock`, { method: 'PATCH', body: { adjustBy } }),
    onSuccess: (_p, v) => {
      setAdjust((a) => ({ ...a, [v.id]: '' }));
      refresh();
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(form);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Manage products</h1>

      <form onSubmit={submit} className="card grid gap-3 p-4 md:grid-cols-6" aria-label="Product form">
        <input aria-label="Name" className="input md:col-span-2" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input aria-label="Price" className="input" placeholder="Price (e.g. 19.99)" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
        {!form.id && <input aria-label="Stock" className="input" placeholder="Stock" inputMode="numeric" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} />}
        <select aria-label="Category" className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
          <option value="">Category…</option>
          {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Active
        </label>
        <textarea aria-label="Description" className="input md:col-span-6" rows={2} placeholder="Description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <div className="flex gap-2 md:col-span-6">
          <button className="btn-primary" disabled={save.isPending}>{form.id ? 'Save changes' : 'Add product'}</button>
          {form.id && <button type="button" className="btn-secondary" onClick={() => setForm(EMPTY)}>Cancel edit</button>}
        </div>
        <div className="md:col-span-6"><InlineError error={save.error} /></div>
      </form>

      <InlineError error={changeStock.error} />
      {products.isPending ? (
        <Loading />
      ) : products.isError ? (
        <ErrorState error={products.error} onRetry={() => products.refetch()} />
      ) : products.data.items.length === 0 ? (
        <Empty title="No products yet" />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr><th className="p-3">Name</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th className="p-3">Actions</th></tr>
            </thead>
            <tbody>
              {products.data.items.map((p) => (
                <tr key={p.id} className="border-t border-slate-100">
                  <td className="p-3 font-medium">{p.name}</td>
                  <td>{p.category.name}</td>
                  <td>{formatMoney(p.priceCents)}</td>
                  <td className={p.stock === 0 ? 'font-semibold text-red-600' : ''}>{p.stock}</td>
                  <td>{p.active ? 'Active' : <span className="text-slate-400">Hidden</span>}</td>
                  <td className="flex flex-wrap items-center gap-2 p-3">
                    <button
                      className="btn-secondary"
                      onClick={() => setForm({ id: p.id, name: p.name, description: p.description, price: (p.priceCents / 100).toFixed(2), stock: String(p.stock), categoryId: p.category.id, active: p.active })}
                    >
                      Edit
                    </button>
                    <input aria-label={`Adjust stock of ${p.name}`} className="input w-20" placeholder="+/-" value={adjust[p.id] ?? ''} onChange={(e) => setAdjust({ ...adjust, [p.id]: e.target.value })} />
                    <button
                      className="btn-secondary"
                      disabled={!Number.isInteger(Number(adjust[p.id])) || !Number(adjust[p.id])}
                      onClick={() => changeStock.mutate({ id: p.id, adjustBy: Number(adjust[p.id]) })}
                    >
                      Update stock
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {products.data && <Pagination page={page} limit={products.data.limit} total={products.data.total} onPage={setPage} />}
    </div>
  );
}
