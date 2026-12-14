import { prisma, type Prisma, type Subscription } from '@loomcad/database';
import { addMonth, formatPrice } from '@loomcad/subscription-engine';
import type { NormalizedEvent } from '../integrations/payments/types';
import { getSetting } from './settings';
import { notifyOrgManagers } from './notify';
import { link } from './mailer';

/**
 * Subscription lifecycle. Provider webhooks (normalised) and the periodic lifecycle tick are the only things
 * that grant or remove paid access. Every function here is idempotent for repeated events.
 */
const DAY = 86400_000;

async function event(tx: Prisma.TransactionClient, sub: Pick<Subscription, 'id' | 'status'>, type: string, toStatus: string | null, data: Record<string, unknown> = {}) {
  await tx.subscriptionEvent.create({ data: { subscriptionId: sub.id, type, fromStatus: sub.status, toStatus, data: data as Prisma.InputJsonValue } });
}

async function ensureSubscription(tx: Prisma.TransactionClient, organizationId: string) {
  return (await tx.subscription.findUnique({ where: { organizationId } })) ?? tx.subscription.create({ data: { organizationId, planId: 'free', status: 'ACTIVE' } });
}

async function nextInvoiceNumber(tx: Prisma.TransactionClient, at: Date): Promise<string> {
  const year = at.getUTCFullYear();
  const count = await tx.invoice.count({ where: { number: { startsWith: `DM-${year}-` } } });
  return `DM-${year}-${String(count + 1).padStart(6, '0')}`;
}

async function findSubscription(tx: Prisma.TransactionClient, provider: string, ev: { providerSubscriptionId: string | null; organizationId?: string | null; checkoutSessionId?: string | null }) {
  if (ev.providerSubscriptionId) {
    const s = await tx.subscription.findFirst({ where: { provider, providerSubscriptionId: ev.providerSubscriptionId } });
    if (s) return s;
  }
  let orgId = ev.organizationId ?? null;
  if (ev.checkoutSessionId) {
    const cs = await tx.checkoutSession.findUnique({ where: { id: ev.checkoutSessionId } });
    // The checkout session is authoritative for which workspace paid (metadata could be tampered with in some providers).
    if (cs && cs.provider === provider) orgId = cs.organizationId;
  }
  return orgId ? ensureSubscription(tx, orgId) : null;
}

export async function applyEvent(provider: string, ev: NormalizedEvent): Promise<void> {
  switch (ev.kind) {
    case 'payment.succeeded':
      return paymentSucceeded(provider, ev);
    case 'payment.failed':
      return paymentFailed(provider, ev);
    case 'subscription.cancel_scheduled':
      return cancelScheduled(provider, ev.providerSubscriptionId, ev.scheduled);
    case 'subscription.canceled':
      return canceled(provider, ev.providerSubscriptionId, ev.endsAt);
    case 'refund.succeeded':
      return refunded(provider, ev.providerPaymentId, ev.amountCents);
  }
}

async function paymentSucceeded(provider: string, ev: Extract<NormalizedEvent, { kind: 'payment.succeeded' }>) {
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.payment.findUnique({ where: { provider_providerPaymentId: { provider, providerPaymentId: ev.providerPaymentId } } });
    if (existing?.status === 'SUCCEEDED') return null; // duplicate delivery
    const sub = await findSubscription(tx, provider, ev);
    if (!sub) throw new Error(`No workspace for ${provider} payment ${ev.providerPaymentId}`);
    const now = new Date();
    const start = ev.periodStart ?? (sub.planId === 'premium' && sub.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now);
    const end = ev.periodEnd ?? addMonth(start);
    const renewal = sub.planId === 'premium' && sub.provider === provider && !!sub.currentPeriodStart;
    const plan = await tx.subscriptionPlan.findUnique({ where: { id: 'premium' } });
    const updated = await tx.subscription.update({
      where: { id: sub.id },
      data: {
        planId: 'premium',
        status: 'ACTIVE',
        provider,
        providerSubscriptionId: ev.providerSubscriptionId ?? sub.providerSubscriptionId ?? `${provider}:${sub.organizationId}`,
        priceCents: plan?.priceCents ?? ev.amountCents,
        currency: ev.currency,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        graceUntil: null,
        // Prepaid providers end automatically at the period end unless the customer buys another month.
        cancelAtPeriodEnd: !ev.autoRenews,
        canceledAt: null,
      },
    });
    const payment = existing
      ? await tx.payment.update({ where: { id: existing.id }, data: { status: 'SUCCEEDED', paidAt: now, failureReason: null } })
      : await tx.payment.create({
          data: { organizationId: sub.organizationId, subscriptionId: sub.id, provider, providerPaymentId: ev.providerPaymentId, amountCents: ev.amountCents, currency: ev.currency, status: 'SUCCEEDED', methodSummary: ev.methodSummary, paidAt: now },
        });
    await tx.invoice.create({
      data: { organizationId: sub.organizationId, paymentId: payment.id, number: await nextInvoiceNumber(tx, now), amountCents: ev.amountCents, currency: ev.currency, status: 'paid', description: `DropMesh Premium — ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`, periodStart: start, periodEnd: end, hostedUrl: ev.hostedUrl },
    });
    if (ev.providerCustomerId) {
      await tx.paymentCustomer.upsert({ where: { provider_organizationId: { provider, organizationId: sub.organizationId } }, create: { provider, organizationId: sub.organizationId, providerCustomerId: ev.providerCustomerId }, update: { providerCustomerId: ev.providerCustomerId } });
    }
    if (ev.checkoutSessionId) await tx.checkoutSession.updateMany({ where: { id: ev.checkoutSessionId }, data: { status: 'completed', completedAt: now } });
    await event(tx, sub, renewal ? 'renewed' : 'activated', 'ACTIVE', { provider, paymentId: payment.id, periodEnd: end.toISOString(), amountCents: ev.amountCents });
    return { organizationId: sub.organizationId, renewal, end, amount: formatPrice(ev.amountCents, ev.currency), updated };
  });
  if (!result) return;
  await notifyOrgManagers(
    result.organizationId,
    { type: 'billing', title: result.renewal ? 'Premium renewed' : 'Welcome to Premium', body: `Payment of ${result.amount} received. Premium is active until ${result.end.toDateString()}.`, link: '/app/billing' },
    {
      template: 'payment-succeeded',
      content: {
        subject: result.renewal ? 'Your DropMesh Premium renewed' : 'Your DropMesh Premium is active',
        title: result.renewal ? 'Premium renewed' : 'Welcome to DropMesh Premium',
        paragraphs: [`We received your payment of ${result.amount}.`, `Premium is active until ${result.end.toDateString()}. Your receipt is on the Billing page.`],
        cta: { label: 'View billing', url: link('/app/billing') },
      },
    },
  );
}

async function paymentFailed(provider: string, ev: Extract<NormalizedEvent, { kind: 'payment.failed' }>) {
  const graceDays = await getSetting('billing.graceDays');
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.payment.findUnique({ where: { provider_providerPaymentId: { provider, providerPaymentId: ev.providerPaymentId } } });
    if (existing) return null;
    const sub = await findSubscription(tx, provider, ev);
    if (!sub) throw new Error(`No workspace for ${provider} failed payment ${ev.providerPaymentId}`);
    await tx.payment.create({ data: { organizationId: sub.organizationId, subscriptionId: sub.id, provider, providerPaymentId: ev.providerPaymentId, amountCents: ev.amountCents, currency: ev.currency, status: 'FAILED', failureReason: ev.reason.slice(0, 300) } });
    if (ev.checkoutSessionId) await tx.checkoutSession.updateMany({ where: { id: ev.checkoutSessionId, status: 'open' }, data: { status: 'failed' } });
    const isRenewal = sub.planId === 'premium' && sub.provider === provider && sub.status !== 'EXPIRED';
    if (isRenewal) {
      const graceUntil = sub.graceUntil ?? new Date(Math.max(Date.now(), sub.currentPeriodEnd?.getTime() ?? Date.now()) + graceDays * DAY);
      await tx.subscription.update({ where: { id: sub.id }, data: { status: 'PAST_DUE', graceUntil } });
      await event(tx, sub, 'payment_failed', 'PAST_DUE', { reason: ev.reason, graceUntil: graceUntil.toISOString() });
      return { organizationId: sub.organizationId, renewal: true, graceUntil };
    }
    await event(tx, sub, 'checkout_failed', sub.status, { reason: ev.reason });
    return { organizationId: sub.organizationId, renewal: false, graceUntil: null };
  });
  if (!result) return;
  await notifyOrgManagers(
    result.organizationId,
    { type: 'billing', title: 'Payment failed', body: result.renewal ? `We could not renew Premium. Update your payment method by ${result.graceUntil!.toDateString()} to keep Premium.` : `Your payment did not go through: ${ev.reason}.`, link: '/app/billing' },
    {
      template: 'payment-failed',
      content: {
        subject: 'Your DropMesh payment failed',
        title: 'Payment failed',
        paragraphs: result.renewal
          ? [`We could not process your Premium renewal (${ev.reason}).`, `Premium stays active until ${result.graceUntil!.toDateString()} while we retry. After that your workspace returns to Free; nothing is deleted.`]
          : [`Your payment did not go through (${ev.reason}). You have not been charged. You can try again from the Billing page.`],
        cta: { label: 'Open billing', url: link('/app/billing') },
      },
    },
  );
}

async function cancelScheduled(provider: string, providerSubscriptionId: string, scheduled: boolean) {
  await prisma.$transaction(async (tx) => {
    const sub = await tx.subscription.findFirst({ where: { provider, providerSubscriptionId } });
    if (!sub || sub.cancelAtPeriodEnd === scheduled) return;
    await tx.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: scheduled, canceledAt: scheduled ? (sub.canceledAt ?? new Date()) : null } });
    await event(tx, sub, scheduled ? 'cancel_scheduled' : 'resumed', sub.status, { source: 'provider' });
  });
}

async function canceled(provider: string, providerSubscriptionId: string, endsAt: Date | null) {
  await prisma.$transaction(async (tx) => {
    const sub = await tx.subscription.findFirst({ where: { provider, providerSubscriptionId } });
    if (!sub || sub.status === 'CANCELED') return;
    const end = endsAt && sub.currentPeriodEnd && endsAt < sub.currentPeriodEnd ? endsAt : sub.currentPeriodEnd;
    await tx.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELED', canceledAt: sub.canceledAt ?? new Date(), currentPeriodEnd: end, cancelAtPeriodEnd: true } });
    await event(tx, sub, 'canceled', 'CANCELED', { endsAt: end?.toISOString() ?? null });
  });
}

async function refunded(provider: string, providerPaymentId: string, amountCents: number) {
  await prisma.$transaction(async (tx) => {
    const p = await tx.payment.findUnique({ where: { provider_providerPaymentId: { provider, providerPaymentId } }, include: { subscription: true } });
    if (!p) throw new Error(`Refund for unknown payment ${providerPaymentId}`);
    const total = Math.min(p.amountCents, p.refundedCents + amountCents);
    if (total === p.refundedCents) return;
    await tx.payment.update({ where: { id: p.id }, data: { refundedCents: total, status: total >= p.amountCents ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } });
    if (total >= p.amountCents) await tx.invoice.updateMany({ where: { paymentId: p.id }, data: { status: 'refunded' } });
    if (p.subscription) await event(tx, p.subscription, 'refunded', p.subscription.status, { paymentId: p.id, amountCents });
  });
}

/** Return a workspace to Free (data is preserved; premium-only actions become unavailable). */
export async function downgradeToFree(tx: Prisma.TransactionClient, sub: Subscription, reason: string) {
  await tx.subscription.update({
    where: { id: sub.id },
    data: { planId: 'free', status: 'ACTIVE', provider: null, providerSubscriptionId: null, priceCents: 0, currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, graceUntil: null },
  });
  await event(tx, sub, 'expired', 'ACTIVE', { reason, previousPlan: sub.planId, previousProvider: sub.provider });
}

/**
 * Periodic lifecycle tick: expire ended subscriptions, start grace windows for missed renewals and send
 * renewal reminders. Safe to run concurrently with webhooks (row-level updates are conditional).
 */
export async function runLifecycleTick(now = new Date()) {
  const graceDays = await getSetting('billing.graceDays');
  const noticeDays = await getSetting('billing.renewalNoticeDays');
  const subs = await prisma.subscription.findMany({ where: { planId: 'premium' } });
  for (const sub of subs) {
    const end = sub.currentPeriodEnd;
    const ended = !!end && end <= now;
    const graceOver = !!sub.graceUntil && sub.graceUntil <= now;
    let downgraded = false;
    if ((sub.status === 'CANCELED' || sub.cancelAtPeriodEnd) && ended) {
      await prisma.$transaction((tx) => downgradeToFree(tx, sub, sub.status === 'CANCELED' ? 'canceled' : 'period_ended'));
      downgraded = true;
    } else if (sub.status === 'PAST_DUE' && graceOver) {
      await prisma.$transaction((tx) => downgradeToFree(tx, sub, 'payment_failed'));
      downgraded = true;
    } else if (sub.status === 'ACTIVE' && ended && !sub.graceUntil) {
      // Renewal is due but the provider has not confirmed it yet: keep access through the grace window.
      await prisma.subscription.update({ where: { id: sub.id }, data: { graceUntil: new Date(end!.getTime() + graceDays * DAY) } });
    } else if (sub.status === 'ACTIVE' && ended && graceOver) {
      await prisma.$transaction((tx) => downgradeToFree(tx, sub, 'renewal_not_confirmed'));
      downgraded = true;
    }
    if (downgraded) {
      await notifyOrgManagers(sub.organizationId, { type: 'billing', title: 'Your workspace is now on Free', body: 'Premium has ended. Your projects and assets are safe; upgrade any time to restore Premium features.', link: '/app/billing' }, {
        template: 'subscription-expired',
        content: { subject: 'Your DropMesh Premium has ended', title: 'Premium has ended', paragraphs: ['Your workspace is now on the Free plan. Nothing was deleted: all projects and assets are still there.', 'Premium-only actions such as tech pack exports and more than three active projects are paused until you upgrade again.'], cta: { label: 'Upgrade to Premium', url: link('/app/billing') } },
      });
      continue;
    }
    // Renewal / expiry reminder, once per period.
    if (sub.status === 'ACTIVE' && end && end > now && end.getTime() - now.getTime() <= noticeDays * DAY) {
      const key = end.toISOString();
      const sent = await prisma.subscriptionEvent.findFirst({ where: { subscriptionId: sub.id, type: 'renewal_notice', data: { path: ['periodEnd'], equals: key } } });
      if (!sent) {
        await prisma.subscriptionEvent.create({ data: { subscriptionId: sub.id, type: 'renewal_notice', fromStatus: sub.status, toStatus: sub.status, data: { periodEnd: key } } });
        const price = formatPrice(sub.priceCents, sub.currency);
        const title = sub.cancelAtPeriodEnd ? 'Premium ends soon' : 'Premium renews soon';
        const body = sub.cancelAtPeriodEnd ? `Premium ends on ${end.toDateString()}. Renew to keep Premium features.` : `Premium renews on ${end.toDateString()} for ${price}.`;
        await notifyOrgManagers(sub.organizationId, { type: 'billing', title, body, link: '/app/billing' }, { template: 'renewal-upcoming', content: { subject: `DropMesh: ${title.toLowerCase()}`, title, paragraphs: [body, 'You can manage or cancel your subscription from the Billing page at any time.'], cta: { label: 'Manage billing', url: link('/app/billing') } } });
      }
    }
  }
  // Abandoned checkouts.
  await prisma.checkoutSession.updateMany({ where: { status: 'open', expiresAt: { lt: now } }, data: { status: 'expired' } });
}
