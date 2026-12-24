import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useReport } from '../../api/hooks';
import type { SalesPerDay } from '../../api/types';
import { formatMoney } from '../../lib/format';
import { ErrorState, Loading } from '../../components/States';

const RANGES = { '7': 'Last 7 days', '30': 'Last 30 days', '90': 'Last 90 days' } as const;

function rangeParams(days: number) {
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 86_400_000);
  return new URLSearchParams({ from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), limit: '5' }).toString();
}

/** Admin sales dashboard: three reports from MongoDB aggregation pipelines. */
export function DashboardPage() {
  const [days, setDays] = useState<keyof typeof RANGES>('30');
  const params = rangeParams(Number(days));
  const sales = useReport<SalesPerDay>('sales-per-day', params);
  const top = useReport<{ productId: string; name: string; quantity: number; revenueCents: number }[]>('top-products', params);
  const byCategory = useReport<{ category: string; revenueCents: number; itemsSold: number }[]>('revenue-by-category', params);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Sales dashboard</h1>
        <select aria-label="Date range" className="input w-auto" value={days} onChange={(e) => setDays(e.target.value as keyof typeof RANGES)}>
          {Object.entries(RANGES).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </div>

      {sales.isPending ? (
        <Loading rows={2} />
      ) : sales.isError ? (
        <ErrorState error={sales.error} onRetry={() => sales.refetch()} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Revenue" value={formatMoney(sales.data.totalRevenueCents)} />
            <Stat label="Orders" value={String(sales.data.totalOrders)} />
            <Stat label="Average order" value={sales.data.totalOrders ? formatMoney(Math.round(sales.data.totalRevenueCents / sales.data.totalOrders)) : '—'} />
          </div>
          <section className="card p-4">
            <h2 className="mb-2 font-semibold">Sales per day</h2>
            <div className="h-64">
              <ResponsiveContainer>
                <LineChart data={sales.data.days.map((d) => ({ ...d, revenue: d.revenueCents / 100 }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tickFormatter={(d: string) => d.slice(5)} fontSize={12} />
                  <YAxis fontSize={12} tickFormatter={(v: number) => `$${v}`} />
                  <Tooltip formatter={(v) => formatMoney(Number(v) * 100)} />
                  <Line type="monotone" dataKey="revenue" name="Revenue" stroke="#4f46e5" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        </>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <section className="card p-4">
          <h2 className="mb-2 font-semibold">Revenue by category</h2>
          {byCategory.isPending ? <Loading rows={1} /> : byCategory.isError ? <ErrorState error={byCategory.error} /> : byCategory.data.length === 0 ? <p className="text-sm text-slate-500">No sales in this period.</p> : (
            <div className="h-56">
              <ResponsiveContainer>
                <BarChart data={byCategory.data.map((c) => ({ ...c, revenue: c.revenueCents / 100 }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="category" fontSize={12} />
                  <YAxis fontSize={12} tickFormatter={(v: number) => `$${v}`} />
                  <Tooltip formatter={(v) => formatMoney(Number(v) * 100)} />
                  <Bar dataKey="revenue" name="Revenue" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
        <section className="card p-4">
          <h2 className="mb-2 font-semibold">Top products</h2>
          {top.isPending ? <Loading rows={1} /> : top.isError ? <ErrorState error={top.error} /> : top.data.length === 0 ? <p className="text-sm text-slate-500">No sales in this period.</p> : (
            <ol className="space-y-2 text-sm">
              {top.data.map((p, i) => (
                <li key={p.productId} className="flex justify-between">
                  <span>{i + 1}. {p.name} <span className="text-slate-400">× {p.quantity}</span></span>
                  <strong>{formatMoney(p.revenueCents)}</strong>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-4">
      <p className="text-sm text-slate-500">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}
