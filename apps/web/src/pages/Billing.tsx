import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCircle2, CreditCard, Loader2, Printer, Receipt, Sparkles, XCircle } from 'lucide-react';
import { formatBytes } from '@loomcad/subscription-engine';
import { Badge, Button, Card, Dialog, DialogContent, EmptyState, Input, Label } from '@/components/ui';
import { PageHeader, usePlan } from '@/components/AppShell';
import { Logo, Wordmark } from '@/components/Logo';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn, featureText } from '@/lib/utils';
import { errorText } from './Auth';

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

function Meter({ label, used, max, format = String, unlimited }: { label: string; used: number; max: number | null; format?: (n: number) => string; unlimited?: boolean }) {
  const pct = !max || unlimited ? 0 : Math.min(100, (used / max) * 100);
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums">
          {format(used)} <span className="text-faint">/ {unlimited || max === null ? 'Unlimited' : format(max)}</span>
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border">
        <div className={cn('h-full rounded-full transition-all', pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-accent')} style={{ width: `${unlimited ? 4 : pct}%` }} />
      </div>
    </div>
  );
}

/** After the provider redirects back, wait for the verified webhook before showing Premium. */
function CheckoutReturn() {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const state = params.get('checkout');
  const sessionId = params.get('session');
  const [tries, setTries] = useState(0);
  const status = useQuery({
    queryKey: ['checkout', sessionId],
    queryFn: () => api.checkoutStatus(sessionId!),
    enabled: state === 'success' && !!sessionId,
    refetchInterval: (q) => (q.state.data?.status === 'open' && tries < 30 ? 2000 : false),
  });
  useEffect(() => {
    if (status.data?.status === 'open') setTries((t) => t + 1);
    if (status.data?.status === 'completed') {
      void qc.invalidateQueries({ queryKey: ['billing'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    }
  }, [status.data, status.dataUpdatedAt, qc]);
  if (!state) return null;
  const dismiss = () => setParams({}, { replace: true });
  const box = 'mb-5 flex items-center gap-3 rounded-lg border px-4 py-3 text-[13px]';
  if (state === 'success') {
    const s = status.data?.status;
    if (s === 'completed')
      return (
        <div className={cn(box, 'border-success/30 bg-success/10')}>
          <CheckCircle2 className="size-4 text-success" /> <span className="flex-1">Payment confirmed. Premium is active.</span>
          <button className="text-[12px] text-muted hover:text-fg" onClick={dismiss}>
            Dismiss
          </button>
        </div>
      );
    if (s === 'failed' || s === 'expired')
      return (
        <div className={cn(box, 'border-danger/30 bg-danger/10')}>
          <XCircle className="size-4 text-danger" /> <span className="flex-1">The payment did not go through. You have not been charged.</span>
          <button className="text-[12px] text-muted hover:text-fg" onClick={dismiss}>
            Dismiss
          </button>
        </div>
      );
    return (
      <div className={cn(box, 'border-accent/30 bg-accent/5')}>
        <Loader2 className="size-4 animate-spin text-accent" />
        <span className="flex-1">{tries >= 30 ? 'Still waiting for the payment provider. This page updates once it confirms; you can leave safely.' : 'Confirming your payment with the provider…'}</span>
      </div>
    );
  }
  return (
    <div className={cn(box, 'border-border bg-panel')}>
      <span className="flex-1 text-muted">{state === 'canceled' ? 'Checkout was cancelled. You have not been charged.' : state === 'expired' ? 'That checkout link expired. Start a new one below.' : 'The payment was declined. Try again or use another method.'}</span>
      <button className="text-[12px] text-muted hover:text-fg" onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
}

export function BillingPage() {
  const { currentOrg, session } = useSession();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const q = usePlan();
  const plans = useQuery({ queryKey: ['plans'], queryFn: api.plans, staleTime: 5 * 60_000 });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState('');
  const orgId = currentOrg?.organizationId;
  const refresh = () => qc.invalidateQueries({ queryKey: ['billing'] });
  const checkout = useMutation({
    mutationFn: () => api.checkout(orgId!),
    onSuccess: (r) => {
      // Only a same-origin or https URL from the API is followed.
      const u = new URL(r.url, window.location.origin);
      if (u.origin === window.location.origin || u.protocol === 'https:') window.location.assign(u.toString());
    },
  });
  const cancel = useMutation({ mutationFn: () => api.cancelSubscription(orgId!, reason || undefined), onSuccess: () => (setCancelOpen(false), refresh()) });
  const resume = useMutation({ mutationFn: () => api.resumeSubscription(orgId!), onSuccess: refresh });

  if (q.isLoading || !q.data) return <div className="p-8 text-muted">{q.error ? errorText(q.error) : 'Loading billing…'}</div>;
  const b = q.data;
  const sub = b.subscription;
  const premium = sub.effectivePlanId === 'premium';
  const u = b.usage.usage;
  const premiumPlan = plans.data?.find((p) => p.id === 'premium');
  const highlight = params.get('upgrade') === '1' && !premium;
  return (
    <div>
      <PageHeader title="Billing" description={`Plan and payments for ${currentOrg?.organizationName ?? 'this workspace'}.`} />
      <div className="max-w-5xl space-y-6 px-8 py-6">
        <CheckoutReturn />
        <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <Card className="p-5">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[11px] uppercase tracking-wide text-faint">Current plan</div>
                <div className="mt-1 flex items-center gap-2 text-[20px] font-semibold">
                  {premium && <Sparkles className="size-5 text-accent" />}
                  {premium ? 'Premium' : 'Free'}
                  {sub.status === 'PAST_DUE' && <Badge tone="warning">Payment due</Badge>}
                  {premium && sub.cancelAtPeriodEnd && <Badge tone="warning">Ends {fmtDate(sub.currentPeriodEnd)}</Badge>}
                </div>
                <p className="mt-1 text-[12.5px] text-muted">
                  {premium
                    ? sub.status === 'PAST_DUE'
                      ? `We couldn’t renew. Premium stays on until ${fmtDate(sub.graceUntil)} while we retry.`
                      : sub.autoRenews
                        ? `${b.premium.price} / month · renews ${fmtDate(sub.currentPeriodEnd)}`
                        : `Active until ${fmtDate(sub.currentPeriodEnd)}${sub.provider === 'manual' ? ' (complimentary)' : ''}`
                    : '$0 forever. Upgrade any time.'}
                </p>
                {b.paymentMethod && premium && (
                  <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted">
                    <CreditCard className="size-3.5" /> {b.paymentMethod}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {b.canManage && premium && sub.autoRenews && (
                <Button variant="secondary" onClick={() => setCancelOpen(true)}>
                  Cancel subscription
                </Button>
              )}
              {b.canManage && premium && sub.cancelAtPeriodEnd && !!sub.canceledAt && sub.status === 'ACTIVE' && sub.provider !== 'manual' && (
                <Button onClick={() => resume.mutate()} disabled={resume.isPending}>
                  {resume.isPending && <Loader2 className="animate-spin" />} Resume Premium
                </Button>
              )}
              {!b.canManage && <p className="text-[12px] text-muted">Only the workspace owner can change the plan.</p>}
            </div>
            {(resume.error || cancel.error) && <p className="mt-2 text-[12px] text-danger">{errorText(resume.error ?? cancel.error)}</p>}
          </Card>

          {!premium || sub.cancelAtPeriodEnd ? (
            <Card className={cn('relative overflow-hidden p-5', highlight && 'border-accent ring-2 ring-accent/30')}>
              <div className="flex items-baseline justify-between">
                <span className="flex items-center gap-1.5 text-[14px] font-semibold text-accent">
                  <Sparkles className="size-4" /> Premium
                </span>
                <span>
                  <span className="text-[24px] font-semibold tabular-nums">{b.premium.price}</span>
                  <span className="text-[12px] text-muted"> / month</span>
                </span>
              </div>
              <ul className="mt-3 space-y-1.5 text-[12.5px]">
                {(premiumPlan?.features ?? []).filter((f) => f.value !== 'false').slice(0, 8).map((f) => (
                  <li key={f.key} className="flex gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
                    <span>{featureText(f)}</span>
                  </li>
                ))}
              </ul>
              {b.canManage ? (
                <>
                  <Button size="lg" className="mt-5 w-full" disabled={checkout.isPending || !b.checkoutProvider || !session?.user.emailVerified} onClick={() => checkout.mutate()}>
                    {checkout.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} {premium ? 'Buy another month' : 'Upgrade to Premium'}
                  </Button>
                  <p className="mt-2 text-center text-[11px] text-faint">
                    {!session?.user.emailVerified
                      ? 'Verify your email to upgrade.'
                      : b.checkoutProvider
                        ? `Secure checkout by ${b.checkoutProvider.name}${b.checkoutProvider.id === 'sandbox' ? ', no real charge' : ''}.`
                        : 'Payments are not configured yet.'}
                  </p>
                  {checkout.error && <p className="mt-2 text-center text-[12px] text-danger">{errorText(checkout.error)}</p>}
                </>
              ) : (
                <p className="mt-4 text-[12px] text-muted">Ask the workspace owner to upgrade.</p>
              )}
            </Card>
          ) : (
            <Card className="p-5">
              <div className="text-[11px] uppercase tracking-wide text-faint">Included</div>
              <ul className="mt-3 space-y-1.5 text-[12.5px]">
                {(premiumPlan?.features ?? []).filter((f) => f.value !== 'false').map((f) => (
                  <li key={f.key} className="flex gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-accent" />
                    {featureText(f)}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <Card className="p-5">
          <h2 className="text-[14px] font-semibold">Usage</h2>
          <p className="mt-0.5 text-[12px] text-muted">Monthly counters reset on the 1st (UTC). Period {u.period}.</p>
          <div className="mt-4 grid gap-5 md:grid-cols-2">
            <Meter label="Active projects" used={u.activeProjects.used} max={u.activeProjects.max} unlimited={u.activeProjects.unlimited} />
            <Meter label="Storage" used={u.storageBytes.used} max={u.storageBytes.max} format={formatBytes} />
            <Meter label="Uploads this month" used={u.uploads.used} max={u.uploads.max} unlimited={u.uploads.unlimited} />
            <Meter label="Exports this month" used={u.exports.used} max={u.exports.max} />
          </div>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <section>
            <h2 className="mb-3 text-[14px] font-semibold">Invoices</h2>
            <Card className="divide-y divide-border">
              {b.invoices.length ? (
                b.invoices.map((i) => (
                  <Link key={i.id} to={`/app/billing/invoices/${i.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-elevated">
                    <Receipt className="size-4 text-muted" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px] font-medium">{i.number}</div>
                      <div className="text-[11px] text-faint">{fmtDate(i.createdAt)}</div>
                    </div>
                    <span className="tabular-nums text-[12.5px]">{i.amount}</span>
                    <Badge tone={i.status === 'paid' ? 'success' : i.status === 'refunded' ? 'warning' : 'default'}>{i.status.toLowerCase()}</Badge>
                  </Link>
                ))
              ) : (
                <EmptyState icon={<Receipt />} title="No invoices yet" />
              )}
            </Card>
          </section>
          <section>
            <h2 className="mb-3 text-[14px] font-semibold">Payment history</h2>
            <Card className="divide-y divide-border">
              {b.payments.length ? (
                b.payments.map((p) => (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="text-[12.5px]">{p.method ?? p.provider}</div>
                      <div className="truncate text-[11px] text-faint">
                        {fmtDate(p.createdAt)}
                        {p.failureReason ? ` · ${p.failureReason}` : ''}
                      </div>
                    </div>
                    <span className="tabular-nums text-[12.5px]">{p.amount}</span>
                    <Badge tone={p.status === 'SUCCEEDED' ? 'success' : p.status === 'FAILED' ? 'danger' : 'warning'}>{p.status.toLowerCase().replace('_', ' ')}</Badge>
                  </div>
                ))
              ) : (
                <EmptyState icon={<CreditCard />} title="No payments yet" />
              )}
            </Card>
          </section>
        </div>
      </div>

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent title="Cancel Premium?" description={`You keep Premium until ${fmtDate(sub.currentPeriodEnd)}. Then the workspace moves to Free. Nothing is deleted.`}>
          <div className="space-y-1.5">
            <Label>Why are you cancelling? (optional)</Label>
            <Input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelOpen(false)}>
              Keep Premium
            </Button>
            <Button variant="danger" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              {cancel.isPending && <Loader2 className="animate-spin" />} Cancel at period end
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function InvoicePage() {
  const { invoiceId } = useParams<{ invoiceId: string }>();
  const q = useQuery({ queryKey: ['invoice', invoiceId], queryFn: () => api.invoice(invoiceId!) });
  if (q.isLoading) return <div className="p-8 text-muted">Loading…</div>;
  if (!q.data) return <div className="p-8 text-danger">{errorText(q.error)}</div>;
  const i = q.data;
  return (
    <div className="px-8 py-6">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link to="/app/billing" className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
          <ArrowLeft className="size-3" /> Billing
        </Link>
        <Button variant="secondary" onClick={() => window.print()}>
          <Printer /> Print / save PDF
        </Button>
      </div>
      <div className="mx-auto max-w-2xl rounded-xl bg-white p-10 text-[13px] text-[#12301f] shadow-xl print:shadow-none">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2.5 text-[#12301f]">
            <Logo size={30} />
            <span style={{ color: '#12301f' }}>
              <Wordmark size={18} />
            </span>
          </div>
          <div className="text-right">
            <div className="text-[20px] font-semibold">Invoice</div>
            <div className="text-[#5b6b60]">{i.number}</div>
          </div>
        </div>
        <div className="mt-8 grid grid-cols-2 gap-6">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-[#8a968d]">Billed to</div>
            <div className="mt-1 font-medium">{i.organization.name}</div>
            {i.organization.country && <div className="text-[#5b6b60]">{i.organization.country}</div>}
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wide text-[#8a968d]">Date</div>
            <div className="mt-1">{fmtDate(i.createdAt)}</div>
            <div className="mt-2 text-[11px] uppercase tracking-wide text-[#8a968d]">Status</div>
            <div className="mt-1 font-medium capitalize">{i.status}</div>
          </div>
        </div>
        <table className="mt-8 w-full">
          <thead>
            <tr className="border-b border-[#e2dacb] text-left text-[11px] uppercase tracking-wide text-[#8a968d]">
              <th className="py-2 font-medium">Description</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-[#e2dacb]">
              <td className="py-3">
                {i.description}
                {i.periodStart && (
                  <div className="text-[12px] text-[#5b6b60]">
                    {fmtDate(i.periodStart)} – {fmtDate(i.periodEnd)}
                  </div>
                )}
              </td>
              <td className="py-3 text-right tabular-nums">{i.amount}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td className="pt-3 text-right font-semibold">Total ({i.currency})</td>
              <td className="pt-3 text-right font-semibold tabular-nums">{i.amount}</td>
            </tr>
          </tfoot>
        </table>
        {i.payment && (
          <p className="mt-8 text-[12px] text-[#5b6b60]">
            Paid {i.payment.paidAt ? fmtDate(i.payment.paidAt) : ''} via {i.payment.method ?? i.payment.provider} · ref {i.payment.reference}
          </p>
        )}
      </div>
    </div>
  );
}
