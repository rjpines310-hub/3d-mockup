import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, RotateCcw, Save } from 'lucide-react';
import { Badge, Button, Card, Dialog, DialogContent, Input, Label, Select } from '@/components/ui';
import { adminApi, type AdminPayment, type AdminPlan, type AdminSubscription } from '@/lib/adminApi';
import { timeAgo } from '@/lib/utils';
import { AdminHeader, Pager, StatusBadge, Table, Th, errText, fmtDate, useAdminRole } from './shared';

function useFilters() {
  const [sp, setSp] = useSearchParams();
  const set = (k: string, v: string | undefined) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n, { replace: true });
  };
  return { get: (k: string) => sp.get(k) ?? undefined, set, page: Number(sp.get('page') ?? 1) };
}

// ───────────── subscriptions ─────────────

function SubscriptionEvents({ sub, onClose }: { sub: AdminSubscription | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['admin', 'sub-events', sub?.id], queryFn: () => adminApi.subscriptionEvents(sub!.id), enabled: !!sub });
  return (
    <Dialog open={!!sub} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`${sub?.workspace ?? ''} · subscription history`} description="Lifecycle events from checkout, webhooks, renewals and staff actions.">
        <div className="max-h-[420px] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {q.data?.map((e) => (
            <div key={e.id} className="px-3 py-2 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="font-medium">{e.type.replace(/_/g, ' ')}</span>
                <span className="text-[11px] text-faint">{fmtDate(e.createdAt, true)}</span>
              </div>
              {(e.fromStatus || e.toStatus) && (
                <div className="text-[11.5px] text-muted">
                  {e.fromStatus ?? '—'} → {e.toStatus ?? '—'}
                </div>
              )}
            </div>
          ))}
          {q.data?.length === 0 && <div className="p-4 text-[12px] text-muted">No events.</div>}
          {q.isLoading && <div className="p-4 text-[12px] text-muted">Loading…</div>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AdminSubscriptionsPage() {
  const f = useFilters();
  const params = { page: f.page, pageSize: 25, plan: f.get('plan'), status: f.get('status'), cancelling: f.get('cancelling') };
  const q = useQuery({ queryKey: ['admin', 'subs', params], queryFn: () => adminApi.subscriptions(params), placeholderData: (p) => p });
  const [open, setOpen] = useState<AdminSubscription | null>(null);
  return (
    <div>
      <AdminHeader title="Subscriptions" description="Every workspace subscription, its provider and renewal state. Grant or end Premium from the owner’s user page." />
      <div className="flex flex-wrap gap-2 px-8 py-4">
        <Select className="w-28" value={params.plan ?? ''} onChange={(e) => f.set('plan', e.target.value || undefined)} aria-label="Plan">
          <option value="">Any plan</option>
          <option value="premium">Premium</option>
          <option value="free">Free</option>
        </Select>
        <Select className="w-32" value={params.status ?? ''} onChange={(e) => f.set('status', e.target.value || undefined)} aria-label="Status">
          <option value="">Any status</option>
          <option value="ACTIVE">Active</option>
          <option value="PAST_DUE">Past due</option>
          <option value="CANCELED">Canceled</option>
          <option value="EXPIRED">Expired</option>
        </Select>
        <label className="flex items-center gap-2 text-[12.5px] text-muted">
          <input type="checkbox" checked={!!params.cancelling} onChange={(e) => f.set('cancelling', e.target.checked ? 'true' : undefined)} /> Cancelling at period end
        </label>
      </div>
      <div className="px-8 pb-10">
        {q.error && <p className="mb-3 text-[12.5px] text-danger">{errText(q.error)}</p>}
        <Table>
          <thead className="border-b border-border">
            <tr>
              <Th>Workspace</Th>
              <Th>Plan</Th>
              <Th>Status</Th>
              <Th>Provider</Th>
              <Th right>Price</Th>
              <Th>Period end</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {q.data?.subscriptions.map((s) => (
              <tr key={s.id} className="hover:bg-elevated/50">
                <td className="px-3 py-2">
                  <div className="font-medium">{s.workspace}</div>
                  <div className="text-[11.5px] text-muted">{s.owner?.email ?? 'no owner'}</div>
                </td>
                <td className="px-3 py-2">
                  {s.effectivePlan === 'premium' ? <Badge tone="accent">Premium</Badge> : <span className="text-muted">Free</span>}
                  {s.planId !== s.effectivePlan && <div className="text-[11px] text-faint">billed {s.planId}</div>}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge s={s.status} /> {s.cancelAtPeriodEnd && s.planId === 'premium' && <Badge tone="warning">cancelling</Badge>}
                </td>
                <td className="px-3 py-2 text-muted">{s.provider ?? '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{s.price}</td>
                <td className="px-3 py-2 text-muted">
                  {fmtDate(s.currentPeriodEnd)}
                  {s.graceUntil && <div className="text-[11px] text-warning">grace until {fmtDate(s.graceUntil)}</div>}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button size="xs" variant="ghost" onClick={() => setOpen(s)}>
                    History
                  </Button>
                </td>
              </tr>
            ))}
            {q.data && !q.data.subscriptions.length && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-muted">
                  No subscriptions match.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
        {q.data && <Pager page={params.page} pageSize={25} total={q.data.total} onPage={(p) => f.set('page', String(p))} />}
      </div>
      <SubscriptionEvents sub={open} onClose={() => setOpen(null)} />
    </div>
  );
}

// ───────────── payments, refunds, webhooks ─────────────

function RefundDialog({ p, onClose }: { p: AdminPayment | null; onClose: () => void }) {
  const qc = useQueryClient();
  const left = p ? p.amountCents - p.refundedCents : 0;
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [endAccess, setEndAccess] = useState(false);
  const m = useMutation({
    mutationFn: () => adminApi.refund(p!.id, { amountCents: amount ? Math.round(Number(amount) * 100) : undefined, reason, endAccess }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'payments'] });
      onClose();
    },
  });
  const cents = amount ? Math.round(Number(amount) * 100) : left;
  const valid = reason.trim().length >= 3 && cents > 0 && cents <= left;
  return (
    <Dialog open={!!p} onOpenChange={(o) => (o ? undefined : (onClose(), setAmount(''), setReason(''), setEndAccess(false)))}>
      <DialogContent title="Refund payment" description={p ? `${p.workspace} · ${p.amount} · ${p.reference}` : ''}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label>Amount ({p?.currency}), leave empty for the full {(left / 100).toFixed(2)}</Label>
            <Input type="number" step="0.01" min="0.01" max={(left / 100).toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={(left / 100).toFixed(2)} />
          </div>
          <div className="space-y-1.5">
            <Label>Reason (internal, kept in the audit log)</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-[12.5px]">
            <input type="checkbox" checked={endAccess} onChange={(e) => setEndAccess(e.target.checked)} /> Also end Premium now (moves the workspace to Free; no data deleted)
          </label>
          <p className="text-[11.5px] text-muted">The provider performs the refund; its webhook updates the payment and invoice.</p>
          {m.error && <p className="text-[12px] text-danger">{errText(m.error)}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={!valid || m.isPending}>
              Refund {(cents / 100).toFixed(2)} {p?.currency}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AdminPaymentsPage() {
  const f = useFilters();
  const qc = useQueryClient();
  const { isAdmin } = useAdminRole();
  const params = { page: f.page, pageSize: 25, status: f.get('status'), provider: f.get('provider') };
  const q = useQuery({ queryKey: ['admin', 'payments', params], queryFn: () => adminApi.payments(params), placeholderData: (p) => p });
  const [failedOnly, setFailedOnly] = useState(false);
  const hooks = useQuery({ queryKey: ['admin', 'webhooks', failedOnly], queryFn: () => adminApi.webhooks(failedOnly) });
  const reprocess = useMutation({ mutationFn: adminApi.reprocessWebhooks, onSuccess: () => (qc.invalidateQueries({ queryKey: ['admin', 'webhooks'] }), qc.invalidateQueries({ queryKey: ['admin', 'payments'] })) });
  const [refund, setRefund] = useState<AdminPayment | null>(null);
  return (
    <div>
      <AdminHeader title="Payments" description="Payments recorded from provider webhooks, refunds and the webhook inbox." />
      {q.data?.summary.length ? (
        <div className="flex flex-wrap gap-2 px-8 pt-4">
          {q.data.summary.map((s) => (
            <div key={s.currency + s.status} className="rounded-lg border border-border bg-panel px-3 py-2 text-[12px]">
              <StatusBadge s={s.status} /> <span className="ml-1 font-medium tabular-nums">{s.amount}</span> <span className="text-faint">· {s.count}</span>
              {s.status.includes('REFUNDED') && <span className="text-faint"> · refunded {s.refunded}</span>}
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2 px-8 py-4">
        <Select className="w-40" value={params.status ?? ''} onChange={(e) => f.set('status', e.target.value || undefined)} aria-label="Status">
          <option value="">Any status</option>
          <option value="SUCCEEDED">Succeeded</option>
          <option value="FAILED">Failed</option>
          <option value="REFUNDED">Refunded</option>
          <option value="PARTIALLY_REFUNDED">Partially refunded</option>
          <option value="PENDING">Pending</option>
        </Select>
        <Select className="w-32" value={params.provider ?? ''} onChange={(e) => f.set('provider', e.target.value || undefined)} aria-label="Provider">
          <option value="">Any provider</option>
          <option value="sandbox">Sandbox</option>
          <option value="paddle">Paddle</option>
          <option value="paymongo">PayMongo</option>
        </Select>
      </div>
      <div className="px-8 pb-8">
        {q.error && <p className="mb-3 text-[12.5px] text-danger">{errText(q.error)}</p>}
        <Table>
          <thead className="border-b border-border">
            <tr>
              <Th>Workspace</Th>
              <Th right>Amount</Th>
              <Th>Status</Th>
              <Th>Provider · reference</Th>
              <Th>Invoice</Th>
              <Th>Date</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {q.data?.payments.map((p) => (
              <tr key={p.id} className="hover:bg-elevated/50">
                <td className="px-3 py-2 font-medium">{p.workspace}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {p.amount}
                  {p.refundedCents > 0 && <div className="text-[11px] text-faint">−{(p.refundedCents / 100).toFixed(2)} refunded</div>}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge s={p.status} />
                  {p.failureReason && <div className="max-w-[220px] truncate text-[11px] text-danger">{p.failureReason}</div>}
                </td>
                <td className="px-3 py-2 text-muted">
                  {p.provider} <span className="font-mono text-[11px] text-faint">{p.reference}</span>
                </td>
                <td className="px-3 py-2 text-muted">{p.invoice ?? '—'}</td>
                <td className="px-3 py-2 text-muted">{fmtDate(p.createdAt, true)}</td>
                <td className="px-3 py-2 text-right">
                  {isAdmin && (p.status === 'SUCCEEDED' || p.status === 'PARTIALLY_REFUNDED') && (
                    <Button size="xs" variant="secondary" onClick={() => setRefund(p)}>
                      <RotateCcw /> Refund
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {q.data && !q.data.payments.length && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-muted">
                  No payments yet.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
        {q.data && <Pager page={params.page} pageSize={25} total={q.data.total} onPage={(p) => f.set('page', String(p))} />}
      </div>
      <div className="px-8 pb-10">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[14px] font-semibold">Webhook inbox</h2>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-[12px] text-muted">
              <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} /> Unprocessed only
            </label>
            {isAdmin && (
              <Button size="sm" variant="secondary" onClick={() => reprocess.mutate()} disabled={reprocess.isPending}>
                <RefreshCw /> Reprocess failed
              </Button>
            )}
          </div>
        </div>
        {reprocess.data && <p className="mb-2 text-[12px] text-success">Reprocessed: {Object.entries(reprocess.data).map(([k, v]) => `${k} ${v}`).join(' · ')}</p>}
        {reprocess.error && <p className="mb-2 text-[12px] text-danger">{errText(reprocess.error)}</p>}
        <Table>
          <thead className="border-b border-border">
            <tr>
              <Th>Event</Th>
              <Th>Provider</Th>
              <Th>State</Th>
              <Th>Received</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {hooks.data?.map((w) => (
              <tr key={w.id}>
                <td className="px-3 py-2">
                  {w.type} <span className="font-mono text-[11px] text-faint">{w.eventId}</span>
                </td>
                <td className="px-3 py-2 text-muted">{w.provider}</td>
                <td className="px-3 py-2">{w.processed ? <Badge tone="success">processed</Badge> : <Badge tone="danger">{w.error ? 'failed' : 'pending'}</Badge>} {w.error && <span className="text-[11px] text-danger">{w.error}</span>}</td>
                <td className="px-3 py-2 text-muted">{timeAgo(w.receivedAt)}</td>
              </tr>
            ))}
            {hooks.data?.length === 0 && (
              <tr>
                <td colSpan={4} className="p-6 text-center text-muted">
                  No webhooks.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      </div>
      <RefundDialog p={refund} onClose={() => setRefund(null)} />
    </div>
  );
}

// ───────────── plans & pricing ─────────────

type LimitField = { key: string; label: string; kind: 'int' | 'bytes' | 'nullableInt' | 'bool' | 'list' };
const LIMIT_FIELDS: LimitField[] = [
  { key: 'maxActiveProjects', label: 'Active projects (empty = unlimited)', kind: 'nullableInt' },
  { key: 'fairUseProjects', label: 'Fair-use project ceiling', kind: 'int' },
  { key: 'storageBytes', label: 'Storage per workspace (MB)', kind: 'bytes' },
  { key: 'maxUploadBytes', label: 'Largest upload (MB)', kind: 'bytes' },
  { key: 'uploadsPerMonth', label: 'Uploads per month (empty = fair use)', kind: 'nullableInt' },
  { key: 'maxLayers', label: 'Layers per garment', kind: 'int' },
  { key: 'exportsPerMonth', label: 'Exports per month', kind: 'int' },
  { key: 'maxExportPx', label: 'Export resolution (px)', kind: 'int' },
  { key: 'maxVersions', label: 'Versions kept per project', kind: 'int' },
  { key: 'templates', label: 'Garment templates ("all" or ids, comma separated)', kind: 'list' },
  { key: 'fabrics', label: 'Fabrics ("all" or ids, comma separated)', kind: 'list' },
  { key: 'allOverPrint', label: 'All-over print', kind: 'bool' },
  { key: 'advancedMeasurements', label: 'Custom sizing & measurements', kind: 'bool' },
  { key: 'techPacks', label: 'Tech pack PDF', kind: 'bool' },
  { key: 'patternExports', label: 'Pattern export (SVG, DXF)', kind: 'bool' },
  { key: 'modelExports', label: '3D export (GLB, GLTF)', kind: 'bool' },
];
const MB = 1024 * 1024;

function toForm(limits: Record<string, unknown>) {
  const out: Record<string, string | boolean> = {};
  for (const f of LIMIT_FIELDS) {
    const v = limits[f.key];
    if (f.kind === 'bool') out[f.key] = !!v;
    else if (f.kind === 'bytes') out[f.key] = String(Math.round((Number(v) / MB) * 100) / 100);
    else if (f.kind === 'list') out[f.key] = v === 'all' ? 'all' : Array.isArray(v) ? v.join(', ') : '';
    else out[f.key] = v === null || v === undefined ? '' : String(v);
  }
  return out;
}

function fromForm(form: Record<string, string | boolean>) {
  const out: Record<string, unknown> = {};
  for (const f of LIMIT_FIELDS) {
    const v = form[f.key];
    if (f.kind === 'bool') out[f.key] = !!v;
    else if (f.kind === 'bytes') out[f.key] = Math.round(Number(v) * MB);
    else if (f.kind === 'list') out[f.key] = String(v).trim() === 'all' ? 'all' : String(v).split(',').map((s) => s.trim()).filter(Boolean);
    else if (f.kind === 'nullableInt') out[f.key] = String(v).trim() === '' ? null : Math.round(Number(v));
    else out[f.key] = Math.round(Number(v));
  }
  return out;
}

function PlanEditor({ plan }: { plan: AdminPlan }) {
  const qc = useQueryClient();
  const { isAdmin } = useAdminRole();
  const [name, setName] = useState(plan.name);
  const [description, setDescription] = useState(plan.description);
  const [price, setPrice] = useState((plan.priceCents / 100).toFixed(2));
  const [form, setForm] = useState(() => toForm(plan.limits as unknown as Record<string, unknown>));
  const [features, setFeatures] = useState(plan.features);
  const save = useMutation({
    mutationFn: () =>
      adminApi.updatePlan(plan.id, {
        name,
        description,
        ...(plan.id === 'free' ? {} : { priceCents: Math.round(Number(price) * 100) }),
        limits: fromForm(form),
        features: features.filter((x) => x.label.trim()),
      }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ['admin', 'plans'] }), qc.invalidateQueries({ queryKey: ['plans'] }), qc.invalidateQueries({ queryKey: ['billing'] })),
  });
  const priceChanged = plan.id !== 'free' && Math.round(Number(price) * 100) !== plan.priceCents;
  const dis = !isAdmin;
  return (
    <Card className="p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[15px] font-semibold">
            {plan.name} <Badge>{plan.id}</Badge>
          </div>
          <div className="text-[12px] text-muted">
            {plan.price} / {plan.interval} · {plan.subscribers} subscription{plan.subscribers === 1 ? '' : 's'}
          </div>
        </div>
        {isAdmin && (
          <Button onClick={() => (!priceChanged || confirm(`Change the ${plan.name} price to $${Number(price).toFixed(2)}? New checkouts use it; existing subscriptions keep their price until they change.`)) && save.mutate()} disabled={save.isPending}>
            <Save /> Save plan
          </Button>
        )}
      </div>
      {save.error && <p className="mb-3 text-[12px] text-danger">{errText(save.error)}</p>}
      {save.isSuccess && <p className="mb-3 text-[12px] text-success">Saved. Pricing pages and limits update immediately.</p>}
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <div className="space-y-1.5">
          <Label>Name</Label>
          <Input value={name} disabled={dis} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Price (USD / month)</Label>
          <Input type="number" step="0.01" min="0" value={price} disabled={dis || plan.id === 'free'} onChange={(e) => setPrice(e.target.value)} />
        </div>
      </div>
      <div className="mt-3 space-y-1.5">
        <Label>Description</Label>
        <Input value={description} disabled={dis} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="mt-5 text-[11px] font-semibold uppercase tracking-wide text-faint">Limits (enforced by the API)</div>
      <div className="mt-2 grid gap-x-4 gap-y-2.5 sm:grid-cols-2">
        {LIMIT_FIELDS.map((f) =>
          f.kind === 'bool' ? (
            <label key={f.key} className="flex items-center gap-2 text-[12.5px]">
              <input type="checkbox" disabled={dis} checked={!!form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })} /> {f.label}
            </label>
          ) : (
            <div key={f.key} className="space-y-1">
              <Label className="text-[11.5px]">{f.label}</Label>
              <Input value={String(form[f.key])} disabled={dis} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} inputMode={f.kind === 'list' ? 'text' : 'decimal'} />
            </div>
          ),
        )}
      </div>
      <div className="mt-5 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Pricing page features</span>
        {isAdmin && (
          <Button size="xs" variant="ghost" onClick={() => setFeatures([...features, { key: `custom-${features.length + 1}`, label: '', value: 'true' }])}>
            Add row
          </Button>
        )}
      </div>
      <div className="mt-2 space-y-1.5">
        {features.map((x, i) => (
          <div key={i} className="grid grid-cols-[1fr_150px_auto] gap-2">
            <Input value={x.label} disabled={dis} placeholder="Label" onChange={(e) => setFeatures(features.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
            <Input value={x.value} disabled={dis} placeholder="true / false / value" onChange={(e) => setFeatures(features.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)))} />
            {isAdmin && (
              <Button size="icon-sm" variant="ghost" title="Remove" onClick={() => setFeatures(features.filter((_, j) => j !== i))}>
                ×
              </Button>
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11px] text-faint">Value “true” shows a check, “false” a crossed-out row; anything else is shown after the label.</p>
    </Card>
  );
}

export function AdminPlansPage() {
  const q = useQuery({ queryKey: ['admin', 'plans'], queryFn: adminApi.plans });
  return (
    <div>
      <AdminHeader
        title="Plans & pricing"
        description="Prices, limits and the feature list shown on the pricing page. Downgrades never delete customer data."
        actions={
          <Link to="/pricing" target="_blank">
            <Button variant="secondary" size="sm">
              View pricing page
            </Button>
          </Link>
        }
      />
      {q.error && <p className="px-8 pt-4 text-[12.5px] text-danger">{errText(q.error)}</p>}
      <div className="grid gap-6 px-8 py-6 2xl:grid-cols-2">{q.data?.map((p) => <PlanEditor key={`${p.id}-${p.priceCents}-${p.name}`} plan={p} />)}</div>
    </div>
  );
}

