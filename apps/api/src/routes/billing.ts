import { Router, type Request, type Response } from 'express';
import express from 'express';
import { prisma, type Prisma } from '@loomcad/database';
import { addMonth, formatPrice, resolveEffectivePlan } from '@loomcad/subscription-engine';
import { z } from 'zod';
import { HttpError, notFound, parse } from '../lib/http';
import { idParam } from '../lib/schemas';
import { assertOrgPermission, requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/security';
import { audit } from '../lib/audit';
import { config } from '../config';
import { activeProvider, providerById } from '../integrations/payments';
import { deliverSandboxEvent, sandboxId, setSandboxDispatcher } from '../integrations/payments/sandbox';
import { getPlans, usageSummary } from '../services/entitlements';
import { applyEvent } from '../services/subscriptions';
import { notifyOrgManagers } from '../services/notify';
import { link } from '../services/mailer';



export const billingRouter = Router();
export const webhookRouter = Router();

const checkoutLimit = rateLimit({ name: 'checkout', windowMs: 10 * 60_000, max: 10, key: (req) => req.userId ?? req.ip ?? '' });

const subDto = (s: Prisma.SubscriptionGetPayload<object> | null) => {
  const eff = resolveEffectivePlan(s ? { planId: s.planId, status: s.status, currentPeriodEnd: s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd, graceUntil: s.graceUntil } : null);
  return {
    planId: s?.planId ?? 'free',
    effectivePlanId: eff.planId,
    reason: eff.reason,
    status: s?.status ?? 'ACTIVE',
    provider: s?.provider ?? null,
    priceCents: s?.priceCents ?? 0,
    currency: s?.currency ?? 'USD',
    currentPeriodStart: s?.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: s?.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: s?.cancelAtPeriodEnd ?? false,
    canceledAt: s?.canceledAt?.toISOString() ?? null,
    graceUntil: s?.graceUntil?.toISOString() ?? null,
    autoRenews: !!s?.provider && !s.cancelAtPeriodEnd && s.status === 'ACTIVE' && (s.provider ? providerById(s.provider).recurring : false),
  };
};

// ───────────── public plans ─────────────
billingRouter.get('/plans', async (_req, res) => {
  const plans = await getPlans();
  res.json(Object.values(plans).filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, description: p.description, priceCents: p.priceCents, currency: p.currency, interval: p.interval, price: formatPrice(p.priceCents, p.currency), features: p.features, limits: p.limits })));
});

// ───────────── customer billing ─────────────
billingRouter.get('/organizations/:orgId', requireAuth, async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  const role = await assertOrgPermission(req.userId!, orgId, 'project:read');
  const [sub, payments, invoices, usage, plans] = await Promise.all([
    prisma.subscription.findUnique({ where: { organizationId: orgId } }),
    prisma.payment.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.invoice.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    usageSummary(orgId),
    getPlans(),
  ]);
  let provider: { id: string; name: string; recurring: boolean } | null = null;
  try {
    const p = await activeProvider();
    provider = { id: p.id, name: p.displayName, recurring: p.recurring };
  } catch {
    provider = null;
  }
  const lastMethod = payments.find((p) => p.status === 'SUCCEEDED' && p.methodSummary)?.methodSummary ?? null;
  res.json({
    canManage: role === 'OWNER',
    subscription: subDto(sub),
    premium: { priceCents: plans.premium.priceCents, currency: plans.premium.currency, price: formatPrice(plans.premium.priceCents, plans.premium.currency) },
    paymentMethod: lastMethod,
    checkoutProvider: provider,
    usage,
    payments: payments.map((p) => ({ id: p.id, amount: formatPrice(p.amountCents, p.currency), amountCents: p.amountCents, refundedCents: p.refundedCents, currency: p.currency, status: p.status, failureReason: p.failureReason, method: p.methodSummary, provider: p.provider, createdAt: p.createdAt.toISOString() })),
    invoices: invoices.map((i) => ({ id: i.id, number: i.number, amount: formatPrice(i.amountCents, i.currency), status: i.status, description: i.description, createdAt: i.createdAt.toISOString(), hostedUrl: i.hostedUrl })),
  });
});

billingRouter.get('/invoices/:id', requireAuth, async (req, res) => {
  const inv = await prisma.invoice.findUnique({ where: { id: parse(idParam, req.params.id) }, include: { organization: true, payment: true } });
  if (!inv) throw notFound('Invoice');
  await assertOrgPermission(req.userId!, inv.organizationId, 'project:read');
  res.json({
    id: inv.id,
    number: inv.number,
    status: inv.status,
    description: inv.description,
    amount: formatPrice(inv.amountCents, inv.currency),
    currency: inv.currency,
    periodStart: inv.periodStart?.toISOString() ?? null,
    periodEnd: inv.periodEnd?.toISOString() ?? null,
    createdAt: inv.createdAt.toISOString(),
    organization: { name: inv.organization.name, country: inv.organization.country },
    payment: inv.payment ? { provider: inv.payment.provider, method: inv.payment.methodSummary, paidAt: inv.payment.paidAt?.toISOString() ?? null, reference: inv.payment.providerPaymentId } : null,
    hostedUrl: inv.hostedUrl,
  });
});

const orgBody = z.object({ organizationId: idParam });

/** Start a Premium checkout. Paid access is granted later, only by the verified provider webhook. */
billingRouter.post('/checkout', requireAuth, checkoutLimit, async (req, res) => {
  const { organizationId } = parse(orgBody, req.body);
  const role = await assertOrgPermission(req.userId!, organizationId, 'org:manage');
  if (role !== 'OWNER') throw new HttpError(403, 'Only the workspace owner can manage billing', 'forbidden');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
  if (!user.emailVerifiedAt) throw new HttpError(403, 'Verify your email address before upgrading.', 'email_unverified');
  const sub = await prisma.subscription.findUnique({ where: { organizationId } });
  const eff = resolveEffectivePlan(sub ? { planId: sub.planId, status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, graceUntil: sub.graceUntil } : null);
  const provider = await activeProvider();
  // Recurring subscriptions: one at a time. Prepaid providers may buy the next month in advance.
  if (eff.planId === 'premium' && provider.recurring && sub?.provider === provider.id && !sub.cancelAtPeriodEnd && sub.status === 'ACTIVE') {
    throw new HttpError(409, 'This workspace already has Premium.', 'already_premium');
  }
  const plans = await getPlans();
  const plan = plans.premium;
  if (!plan.active) throw new HttpError(409, 'Premium is not available for purchase right now.', 'plan_inactive');
  const currency = provider.currencyFor(plan.currency);
  const amountCents = provider.amountFor(plan.priceCents, plan.currency);
  const cs = await prisma.checkoutSession.create({ data: { organizationId, userId: user.id, planId: 'premium', provider: provider.id, amountCents, currency, expiresAt: new Date(Date.now() + 3600_000) } });
  const customer = await prisma.paymentCustomer.findUnique({ where: { provider_organizationId: { provider: provider.id, organizationId } } });
  const r = await provider.createCheckout({
    checkoutSessionId: cs.id,
    organizationId,
    email: user.email,
    planId: 'premium',
    planName: plan.name,
    amountCents,
    currency,
    successUrl: `${config.appUrl}/app/billing?checkout=success&session=${cs.id}`,
    cancelUrl: `${config.appUrl}/app/billing?checkout=canceled`,
    providerCustomerId: customer?.providerCustomerId ?? null,
  });
  await prisma.checkoutSession.update({ where: { id: cs.id }, data: { providerSessionId: r.providerSessionId } });
  await audit(req, 'billing.checkout_start', 'CheckoutSession', cs.id, organizationId, { provider: provider.id, amountCents, currency });
  res.status(201).json({ url: r.url, checkoutSessionId: cs.id });
});

/** Poll after returning from checkout: reports whether the webhook has activated Premium yet. */
billingRouter.get('/checkout/:id', requireAuth, async (req, res) => {
  const cs = await prisma.checkoutSession.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!cs) throw notFound('Checkout');
  await assertOrgPermission(req.userId!, cs.organizationId, 'project:read');
  res.json({ status: cs.status });
});

async function ownerSub(req: Request) {
  const { organizationId } = parse(orgBody, req.body);
  const role = await assertOrgPermission(req.userId!, organizationId, 'org:manage');
  if (role !== 'OWNER') throw new HttpError(403, 'Only the workspace owner can manage billing', 'forbidden');
  const sub = await prisma.subscription.findUnique({ where: { organizationId } });
  if (!sub || sub.planId !== 'premium') throw new HttpError(409, 'This workspace has no Premium subscription', 'no_subscription');
  return sub;
}

/** Cancel at period end. The customer keeps Premium until then; no admin needed. */
billingRouter.post('/cancel', requireAuth, async (req, res) => {
  const sub = await ownerSub(req);
  const { reason } = parse(z.object({ organizationId: idParam, reason: z.string().max(500).optional() }), req.body);
  if (!sub.cancelAtPeriodEnd) {
    if (sub.provider && sub.providerSubscriptionId) await providerById(sub.provider).cancelSubscription(sub.providerSubscriptionId);
    await prisma.$transaction(async (tx) => {
      const cur = await tx.subscription.findUniqueOrThrow({ where: { id: sub.id } });
      if (!cur.cancelAtPeriodEnd) {
        await tx.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true, canceledAt: new Date() } });
        await tx.subscriptionEvent.create({ data: { subscriptionId: sub.id, type: 'cancel_scheduled', fromStatus: cur.status, toStatus: cur.status, data: { source: 'customer', reason: reason ?? null } } });
      }
    });
    await audit(req, 'billing.cancel', 'Subscription', sub.id, sub.organizationId, { reason: reason ?? null });
    const end = sub.currentPeriodEnd?.toDateString() ?? 'the end of the period';
    await notifyOrgManagers(sub.organizationId, { type: 'billing', title: 'Premium cancelled', body: `Premium stays active until ${end}.`, link: '/app/billing' }, {
      template: 'subscription-canceled',
      content: { subject: 'Your DropMesh Premium was cancelled', title: 'Cancellation confirmed', paragraphs: [`Your Premium subscription will not renew. You keep Premium until ${end}; then your workspace returns to Free.`, 'Your projects and assets are not deleted. You can resume any time before then.'], cta: { label: 'Manage billing', url: link('/app/billing') } },
    });
  }
  res.json(subDto(await prisma.subscription.findUnique({ where: { id: sub.id } })));
});

billingRouter.post('/resume', requireAuth, async (req, res) => {
  const sub = await ownerSub(req);
  if (sub.status !== 'ACTIVE' || !sub.cancelAtPeriodEnd || !sub.currentPeriodEnd || sub.currentPeriodEnd < new Date()) throw new HttpError(409, 'This subscription can no longer be resumed. Start a new checkout instead.', 'not_resumable');
  if (!providerById(sub.provider ?? 'sandbox').recurring) throw new HttpError(409, 'Prepaid Premium does not renew automatically. Buy another month from checkout.', 'prepaid');
  if (sub.providerSubscriptionId) await providerById(sub.provider!).resumeSubscription(sub.providerSubscriptionId);
  await prisma.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: false, canceledAt: null } });
  await prisma.subscriptionEvent.create({ data: { subscriptionId: sub.id, type: 'resumed', fromStatus: sub.status, toStatus: sub.status, data: { source: 'customer' } } });
  await audit(req, 'billing.resume', 'Subscription', sub.id, sub.organizationId);
  res.json(subDto(await prisma.subscription.findUnique({ where: { id: sub.id } })));
});

// ───────────── sandbox hosted checkout (test mode only) ─────────────
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function sandboxPage(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;font-family:Inter,Segoe UI,system-ui,sans-serif;background:#0b110e;color:#ece8de;display:flex;min-height:100vh;align-items:center;justify-content:center}
.c{width:400px;max-width:92vw;background:#101814;border:1px solid #2c3d34;border-radius:14px;padding:28px}
.b{display:inline-block;background:#f2b45a22;color:#f2b45a;border:1px solid #f2b45a55;border-radius:6px;font-size:11px;font-weight:700;letter-spacing:.06em;padding:3px 7px;text-transform:uppercase}
h1{font-size:19px;margin:16px 0 4px}.m{color:#94a198;font-size:13px;line-height:1.5}.p{font-size:30px;font-weight:700;margin:18px 0}
.r{display:flex;justify-content:space-between;border-top:1px solid #213029;padding:10px 0;font-size:13px}
button{width:100%;height:42px;border-radius:8px;border:0;font-weight:600;font-size:14px;cursor:pointer;margin-top:10px}
.ok{background:#a3c2b0;color:#0b110e}.no{background:transparent;color:#f26d6d;border:1px solid #f26d6d55}a{color:#a3c2b0}</style></head>
<body><div class="c">${body}</div></body></html>`;
}

billingRouter.get('/sandbox/checkout/:id', async (req: Request, res: Response) => {
  if (!config.payments.sandboxEnabled) throw notFound('Checkout');
  const cs = await prisma.checkoutSession.findUnique({ where: { id: parse(idParam, req.params.id) }, include: { organization: true } });
  if (!cs || cs.provider !== 'sandbox') throw notFound('Checkout');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Helmet's no-referrer makes browsers send `Origin: null` on the form POST, which the CSRF guard rejects.
  res.setHeader('Referrer-Policy', 'same-origin');
  if (cs.status !== 'open' || cs.expiresAt < new Date()) {
    res.send(sandboxPage('Checkout closed', `<span class="b">Sandbox</span><h1>This checkout is ${esc(cs.status === 'open' ? 'expired' : cs.status)}</h1><p class="m"><a href="${esc(config.appUrl)}/app/billing">Back to DropMesh</a></p>`));
    return;
  }
  const price = formatPrice(cs.amountCents, cs.currency);
  res.send(
    sandboxPage(
      'DropMesh sandbox checkout',
      `<span class="b">Sandbox · test mode</span><h1>DropMesh Premium</h1><div class="m">${esc(cs.organization.name)} · billed monthly</div>
<div class="p">${esc(price)}<span class="m"> / month</span></div>
<div class="r"><span class="m">Payment method</span><span>Test card •••• 4242</span></div>
<div class="r"><span class="m">Renews</span><span>Monthly until cancelled</span></div>
<p class="m">No real payment is taken. The outcome is sent to DropMesh as a signed webhook, exactly like a live provider.</p>
<form method="post" action="/api/billing/sandbox/checkout/${esc(cs.id)}/complete"><input type="hidden" name="outcome" value="success"><button class="ok">Pay ${esc(price)}</button></form>
<form method="post" action="/api/billing/sandbox/checkout/${esc(cs.id)}/complete"><input type="hidden" name="outcome" value="decline"><button class="no">Simulate a declined card</button></form>
<p class="m" style="text-align:center;margin-top:16px"><a href="${esc(config.appUrl)}/app/billing?checkout=canceled">Cancel and return</a></p>`,
    ),
  );
});

billingRouter.post('/sandbox/checkout/:id/complete', express.urlencoded({ extended: false }), async (req, res) => {
  if (!config.payments.sandboxEnabled) throw notFound('Checkout');
  const cs = await prisma.checkoutSession.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!cs || cs.provider !== 'sandbox') throw notFound('Checkout');
  if (cs.status !== 'open' || cs.expiresAt < new Date()) {
    res.redirect(`${config.appUrl}/app/billing?checkout=expired`);
    return;
  }
  const outcome = parse(z.object({ outcome: z.enum(['success', 'decline']) }), req.body).outcome;
  const existing = await prisma.subscription.findUnique({ where: { organizationId: cs.organizationId } });
  const subscriptionId = existing?.provider === 'sandbox' && existing.providerSubscriptionId ? existing.providerSubscriptionId : sandboxId('sub');
  if (outcome === 'success') {
    const start = new Date();
    await deliverSandboxEvent('payment.succeeded', {
      paymentId: sandboxId('pay'),
      subscriptionId,
      customerId: sandboxId('cus'),
      organizationId: cs.organizationId,
      checkoutSessionId: cs.id,
      amountCents: cs.amountCents,
      currency: cs.currency,
      periodStart: start.toISOString(),
      periodEnd: addMonth(start).toISOString(),
      methodSummary: 'Test card •••• 4242',
    });
    res.redirect(`${config.appUrl}/app/billing?checkout=success&session=${cs.id}`);
  } else {
    await deliverSandboxEvent('payment.failed', { paymentId: sandboxId('pay'), subscriptionId: null, organizationId: cs.organizationId, checkoutSessionId: cs.id, amountCents: cs.amountCents, currency: cs.currency, reason: 'Card declined (test card 0002)' });
    res.redirect(`${config.appUrl}/app/billing?checkout=failed`);
  }
});

// ───────────── webhooks ─────────────
/**
 * Verify → store (idempotent on provider+eventId) → process. Returns 2xx only after processing succeeded,
 * so providers retry failed deliveries; duplicates of processed events are acknowledged without re-processing.
 */
export async function handleWebhook(providerId: string, rawBody: Buffer, headers: Record<string, string | string[] | undefined>): Promise<{ status: number; body: unknown }> {
  const provider = providerById(providerId);
  if (!provider.isConfigured()) return { status: 404, body: { error: 'provider not configured' } };
  if (!provider.verifyWebhook(rawBody, headers)) {
    console.warn(`[webhook] ${providerId}: invalid signature`);
    return { status: 400, body: { error: 'invalid signature' } };
  }
  let parsed;
  try {
    parsed = provider.parseWebhook(rawBody);
  } catch {
    return { status: 400, body: { error: 'malformed payload' } };
  }
  let row = await prisma.paymentWebhook.findUnique({ where: { provider_eventId: { provider: providerId, eventId: parsed.eventId } } });
  if (row?.processedAt) return { status: 200, body: { received: true, duplicate: true } };
  if (!row) {
    try {
      row = await prisma.paymentWebhook.create({ data: { provider: providerId, eventId: parsed.eventId, type: parsed.type, signatureValid: true, payload: JSON.parse(rawBody.toString('utf8')) } });
    } catch {
      // Concurrent duplicate delivery created it first.
      return { status: 200, body: { received: true, duplicate: true } };
    }
  }
  try {
    for (const ev of parsed.events) await applyEvent(providerId, ev);
    await prisma.paymentWebhook.update({ where: { id: row.id }, data: { processedAt: new Date(), error: null } });
    return { status: 200, body: { received: true } };
  } catch (e) {
    await prisma.paymentWebhook.update({ where: { id: row.id }, data: { error: String((e as Error).message).slice(0, 1000) } });
    console.error(`[webhook] ${providerId} ${parsed.type} failed:`, (e as Error).message);
    return { status: 500, body: { error: 'processing failed' } };
  }
}

setSandboxDispatcher(async (raw, headers) => handleWebhook('sandbox', raw, headers));

webhookRouter.post('/:provider', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const providerId = parse(z.enum(['sandbox', 'paddle', 'paymongo']), req.params.provider);
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  const r = await handleWebhook(providerId, raw, req.headers);
  res.status(r.status).json(r.body);
});

/** Reprocess stored webhooks that failed (reconciliation). Used by the admin portal and the job runner. */
export async function reprocessFailedWebhooks(limit = 50) {
  const rows = await prisma.paymentWebhook.findMany({ where: { processedAt: null, signatureValid: true }, orderBy: { receivedAt: 'asc' }, take: limit });
  let ok = 0;
  for (const r of rows) {
    try {
      const parsed = providerById(r.provider).parseWebhook(Buffer.from(JSON.stringify(r.payload)));
      for (const ev of parsed.events) await applyEvent(r.provider, ev);
      await prisma.paymentWebhook.update({ where: { id: r.id }, data: { processedAt: new Date(), error: null } });
      ok++;
    } catch (e) {
      await prisma.paymentWebhook.update({ where: { id: r.id }, data: { error: String((e as Error).message).slice(0, 1000) } });
    }
  }
  return { attempted: rows.length, processed: ok };
}

