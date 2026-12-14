import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatBytes } from '@loomcad/subscription-engine';
import { Card } from '@/components/ui';
import { ChartCard, StatTile, TimeSeries, compact } from '@/components/charts';
import { adminApi } from '@/lib/adminApi';
import { timeAgo } from '@/lib/utils';
import { AdminHeader, errText } from './shared';

const RANGES = [
  ['7d', 7],
  ['30d', 30],
  ['90d', 90],
  ['12m', 365],
] as const;

const usd = (cents: number) => `$${(cents / 100).toLocaleString('en', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

export function AdminOverviewPage() {
  const [days, setDays] = useState<number>(30);
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 86400_000);
  const range = { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
  const q = useQuery({ queryKey: ['admin', 'overview', days], queryFn: () => adminApi.overview({ from: `${range.from}T00:00:00Z`, to: `${range.to}T23:59:59Z` }), staleTime: 30_000 });
  const t = q.data?.totals;
  const s = q.data?.series ?? [];
  return (
    <div>
      <AdminHeader
        title="Overview"
        description="Platform health at a glance. Counts are live; charts cover the selected range (UTC days)."
        actions={
          <div className="flex gap-0.5 rounded-lg border border-border p-0.5" role="group" aria-label="Date range">
            {RANGES.map(([label, d]) => (
              <button key={label} onClick={() => setDays(d)} aria-pressed={days === d} className={`h-7 rounded-md px-2.5 text-[12px] font-medium ${days === d ? 'bg-elevated text-fg' : 'text-muted hover:text-fg'}`}>
                {label}
              </button>
            ))}
          </div>
        }
      />
      {q.error && <p className="px-8 pt-4 text-[12.5px] text-danger">{errText(q.error)}</p>}
      <div className="grid grid-cols-2 gap-4 px-8 py-6 xl:grid-cols-4">
        <StatTile label="Monthly recurring revenue" value={t?.mrr ?? '–'} sub={t ? `ARR ${t.arr}${t.otherCurrencyMrr.length ? ` · plus ${t.otherCurrencyMrr.join(', ')}` : ''}` : undefined} />
        <StatTile label="Premium workspaces" value={t ? compact(t.premium) : '–'} sub={t ? `${compact(t.free)} on Free · ${t.workspaces ? Math.round((t.premium / t.workspaces) * 100) : 0}% paid` : undefined} />
        <StatTile label="Users" value={t ? compact(t.users) : '–'} sub={t ? `${compact(t.activeUsers)} active in 30 days · ${compact(t.newUsers)} new in range` : undefined} />
        <StatTile label="Projects" value={t ? compact(t.projects) : '–'} sub={t ? `${formatBytes(t.storageBytes)} stored` : undefined} />
        <StatTile label="Failed payments" value={t ? compact(t.failedPayments) : '–'} sub={t ? (t.failedPayments ? 'in range · see Payments' : 'none in range') : undefined} tone={t?.failedPayments ? 'danger' : undefined} />
        <StatTile label="Cancellations" value={t ? compact(t.cancellations) : '–'} sub="scheduled or completed, in range" tone={t?.cancellations ? 'warning' : undefined} />
      </div>
      <div className="grid gap-4 px-8 pb-6 xl:grid-cols-2">
        <ChartCard title="Revenue" subtitle="Net of refunds, USD, per day">
          <TimeSeries data={s.map((d) => ({ day: d.day, value: d.revenueCents }))} label="Revenue" format={usd} />
        </ChartCard>
        <ChartCard title="Registrations" subtitle="New accounts per day">
          <TimeSeries data={s.map((d) => ({ day: d.day, value: d.registrations }))} label="Registrations" />
        </ChartCard>
        <ChartCard title="Projects created" subtitle="Per day">
          <TimeSeries data={s.map((d) => ({ day: d.day, value: d.projects }))} label="Projects" />
        </ChartCard>
        <ChartCard title="Failed payments" subtitle="Declines and errors per day">
          <TimeSeries data={s.map((d) => ({ day: d.day, value: d.failed }))} label="Failed payments" />
        </ChartCard>
      </div>
      <div className="px-8 pb-10">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[14px] font-semibold">Recent activity</h2>
          <Link to="/admin/audit" className="text-[12px] text-muted hover:text-fg">
            Audit log
          </Link>
        </div>
        <Card className="divide-y divide-border">
          {q.data?.recent.length ? (
            q.data.recent.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-2 text-[12.5px]">
                <span className="truncate">
                  <span className="text-fg">{a.user ?? 'System'}</span> <span className="text-muted">{a.action.replace(/[._]/g, ' ')}</span>
                  {a.entityType && <span className="text-faint"> · {a.entityType}</span>}
                </span>
                <span className="shrink-0 text-[11px] text-faint">{timeAgo(a.createdAt)}</span>
              </div>
            ))
          ) : (
            <div className="p-4 text-[12.5px] text-muted">{q.isLoading ? 'Loading…' : 'No activity yet.'}</div>
          )}
        </Card>
      </div>
    </div>
  );
}
