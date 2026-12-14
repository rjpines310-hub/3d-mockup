/**
 * Small, dependency-free chart kit for the admin portal.
 * Single-series charts only (one series colour, --color-series, validated for both themes), so no
 * legend box: the card title names the series. Thin marks, hairline grid, crosshair tooltip, table view.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Table2, LineChart as LineIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

const SERIES = 'var(--color-series)';

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Clean axis ticks: 0 and 3–5 round steps covering the max. */
function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

export const compact = (n: number) => (Math.abs(n) >= 10_000 ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString('en'));
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function ChartCard({ title, subtitle, children, action, className }: { title: string; subtitle?: string; children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-xl border border-border bg-panel p-4', className)}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[13px] font-semibold">{title}</h3>
          {subtitle && <p className="text-[11.5px] text-muted">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function StatTile({ label, value, sub, tone }: { label: string; value: string; sub?: React.ReactNode; tone?: 'danger' | 'warning' }) {
  return (
    <div className="rounded-xl border border-border bg-panel p-4">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="mt-1.5 text-[24px] font-semibold tracking-tight">{value}</div>
      {sub && <div className={cn('mt-0.5 text-[11.5px]', tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : 'text-faint')}>{sub}</div>}
    </div>
  );
}

/** Daily time series: 2px line, 10% area wash, crosshair + tooltip on hover/keyboard, table toggle. */
export function TimeSeries({ data, label, format = compact, height = 180 }: { data: { day: string; value: number }[]; label: string; format?: (v: number) => string; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const gid = useId().replace(/:/g, '');
  const pad = { l: 44, r: 16, t: 10, b: 24 };
  const max = Math.max(0, ...data.map((d) => d.value));
  const ticks = useMemo(() => niceTicks(max), [max]);
  const top = ticks.at(-1)!;
  const iw = Math.max(1, width - pad.l - pad.r), ih = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (data.length <= 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(d.value).toFixed(1)}`).join('');
  const area = data.length ? `${line}L${x(data.length - 1).toFixed(1)} ${y(0)}L${x(0).toFixed(1)} ${y(0)}Z` : '';
  const xTicks = data.length ? [...new Set([0, Math.round((data.length - 1) / 3), Math.round(((data.length - 1) * 2) / 3), data.length - 1])] : [];
  const last = data.at(-1);
  const total = data.reduce((a, d) => a + d.value, 0);
  const pick = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const t = (clientX - r.left - pad.l) / iw;
    setHover(Math.max(0, Math.min(data.length - 1, Math.round(t * (data.length - 1)))));
  };
  const h = hover !== null ? data[hover] : null;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[11.5px] text-muted">
        <span>
          Total <span className="font-medium text-fg">{format(total)}</span>
        </span>
        <button onClick={() => setTable((t) => !t)} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-elevated hover:text-fg" aria-pressed={table}>
          {table ? <LineIcon className="size-3" /> : <Table2 className="size-3" />} {table ? 'Chart' : 'Table'}
        </button>
      </div>
      {table ? (
        <div className="max-h-[220px] overflow-y-auto rounded-md border border-border">
          <table className="w-full text-[12px]">
            <thead className="sticky top-0 bg-panel text-left text-faint">
              <tr>
                <th className="px-3 py-1.5 font-medium">Day</th>
                <th className="px-3 py-1.5 text-right font-medium">{label}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {[...data].reverse().map((d) => (
                <tr key={d.day}>
                  <td className="px-3 py-1">{shortDay(d.day)}</td>
                  <td className="px-3 py-1 text-right">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          ref={ref}
          className="relative outline-none"
          style={{ height }}
          tabIndex={0}
          role="img"
          aria-label={`${label} per day, ${data.length} days, total ${format(total)}`}
          onPointerMove={(e) => data.length && pick(e.clientX)}
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            if (!data.length) return;
            if (e.key === 'ArrowLeft') setHover((v) => Math.max(0, (v ?? data.length) - 1));
            if (e.key === 'ArrowRight') setHover((v) => Math.min(data.length - 1, (v ?? -1) + 1));
            if (e.key === 'Escape') setHover(null);
          }}
          onBlur={() => setHover(null)}
        >
          {width > 0 && (
            <svg width={width} height={height} className="block">
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke="var(--color-border)" strokeWidth={1} />
                  <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={10.5} fill="var(--color-faint)" className="tabular-nums">
                    {format(t)}
                  </text>
                </g>
              ))}
              {xTicks.map((i) => (
                <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize={10.5} fill="var(--color-faint)">
                  {shortDay(data[i]!.day)}
                </text>
              ))}
              <defs>
                <linearGradient id={`a${gid}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={SERIES} stopOpacity={0.14} />
                  <stop offset="1" stopColor={SERIES} stopOpacity={0.04} />
                </linearGradient>
              </defs>
              <path d={area} fill={`url(#a${gid})`} />
              <path d={line} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {last && hover === null && (
                <>
                  <circle cx={x(data.length - 1)} cy={y(last.value)} r={4} fill={SERIES} stroke="var(--color-panel)" strokeWidth={2} />
                </>
              )}
              {h && hover !== null && (
                <>
                  <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="var(--color-border-strong)" strokeWidth={1} />
                  <circle cx={x(hover)} cy={y(h.value)} r={4.5} fill={SERIES} stroke="var(--color-panel)" strokeWidth={2} />
                </>
              )}
            </svg>
          )}
          {h && hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 rounded-md border border-border-strong bg-elevated px-2.5 py-1.5 text-[11.5px] shadow-lg"
              style={{ left: Math.min(Math.max(x(hover) - 60, 0), width - 130), minWidth: 120 }}
            >
              <div className="text-faint">{shortDay(h.day)}</div>
              <div className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-3 rounded" style={{ background: SERIES }} />
                <span className="text-muted">{label}</span>
                <span className="ml-auto font-semibold tabular-nums text-fg">{format(h.value)}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Ranked horizontal bars: label · bar (≤14px, 4px rounded data end) · value at the tip. */
export function BarList({ rows, format = compact, empty = 'No data yet.' }: { rows: { label: string; value: number; hint?: string }[]; format?: (v: number) => string; empty?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="py-4 text-[12px] text-muted">{empty}</p>;
  return (
    <ul className="space-y-1">
      {rows.map((r, i) => (
        <li
          key={r.label}
          className={cn('grid grid-cols-[minmax(90px,38%)_1fr] items-center gap-3 rounded-md px-1.5 py-1 text-[12px]', hover === i && 'bg-elevated')}
          onPointerEnter={() => setHover(i)}
          onPointerLeave={() => setHover(null)}
          title={`${r.label}: ${format(r.value)}${r.hint ? ` · ${r.hint}` : ''}`}
        >
          <span className="truncate text-muted">{r.label}</span>
          <span className="flex items-center gap-2">
            <span className="h-3.5 rounded-r-[4px]" style={{ width: `${Math.max(1.5, (r.value / max) * 82)}%`, background: SERIES, minWidth: r.value ? 3 : 0 }} />
            <span className="shrink-0 tabular-nums text-fg">{format(r.value)}</span>
            {r.hint && <span className="truncate text-[11px] text-faint">{r.hint}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
