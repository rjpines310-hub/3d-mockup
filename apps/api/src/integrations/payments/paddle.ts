import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../../config';
import { ProviderError, header, type NormalizedEvent, type ParsedWebhook, type PaymentProvider } from './types';

/**
 * Paddle Billing (Merchant of Record). Requires an approved Paddle account, a recurring USD price for
 * Premium (PADDLE_PRICE_ID), an API key and a webhook destination secret.
 * Docs: https://developer.paddle.com/api-reference/overview — webhook signatures: Paddle-Signature "ts=…;h1=…",
 * h1 = HMAC-SHA256(secret, `${ts}:${rawBody}`).
 * Not exercised against live Paddle in this repository (no credentials); covered by signature/parsing tests.
 */
const cfg = () => config.payments.paddle;
const base = () => (cfg().environment === 'production' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com');

async function paddle<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${base()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${cfg().apiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await r.json().catch(() => null)) as { data?: T; error?: { detail?: string } } | null;
  if (!r.ok) throw new ProviderError(`Paddle ${method} ${path} failed: ${json?.error?.detail ?? r.status}`);
  return json!.data as T;
}

const minor = (v: unknown) => Math.round(Number(v ?? 0));
const d = (v: unknown) => (typeof v === 'string' ? new Date(v) : null);

export const paddleProvider: PaymentProvider = {
  id: 'paddle',
  displayName: 'Paddle',
  recurring: true,
  isConfigured: () => !!(cfg().apiKey && cfg().webhookSecret && cfg().priceId),
  currencyFor: () => 'USD',
  amountFor: (a) => a,

  async createCheckout(req) {
    const tx = await paddle<{ id: string; checkout?: { url?: string } }>('POST', '/transactions', {
      items: [{ price_id: cfg().priceId, quantity: 1 }],
      ...(req.providerCustomerId ? { customer_id: req.providerCustomerId } : {}),
      custom_data: { organizationId: req.organizationId, checkoutSessionId: req.checkoutSessionId },
      checkout: { url: req.successUrl },
    });
    if (!tx.checkout?.url) throw new ProviderError('Paddle did not return a checkout URL (set a default payment link in Paddle)');
    return { url: tx.checkout.url, providerSessionId: tx.id };
  },

  verifyWebhook(rawBody, headers) {
    const sig = header(headers, 'paddle-signature');
    const parts = Object.fromEntries(sig.split(';').map((kv) => kv.split('=') as [string, string]));
    if (!parts.ts || !parts.h1 || !cfg().webhookSecret) return false;
    if (Math.abs(Date.now() / 1000 - Number(parts.ts)) > 300) return false;
    const expected = createHmac('sha256', cfg().webhookSecret).update(`${parts.ts}:${rawBody.toString('utf8')}`).digest();
    const got = Buffer.from(parts.h1, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  },

  parseWebhook(rawBody): ParsedWebhook {
    const e = JSON.parse(rawBody.toString('utf8')) as { event_id: string; event_type: string; data: Record<string, any> };
    const x = e.data;
    const events: NormalizedEvent[] = [];
    const custom = (x.custom_data ?? {}) as Record<string, string>;
    switch (e.event_type) {
      case 'transaction.completed':
        events.push({
          kind: 'payment.succeeded',
          providerPaymentId: x.id,
          providerSubscriptionId: x.subscription_id ?? null,
          providerCustomerId: x.customer_id ?? null,
          organizationId: custom.organizationId ?? null,
          checkoutSessionId: custom.checkoutSessionId ?? null,
          amountCents: minor(x.details?.totals?.grand_total),
          currency: x.currency_code ?? 'USD',
          periodStart: d(x.billing_period?.starts_at),
          periodEnd: d(x.billing_period?.ends_at),
          methodSummary: x.payments?.[0]?.method_details?.card ? `${x.payments[0].method_details.card.type} •••• ${x.payments[0].method_details.card.last4}` : (x.payments?.[0]?.method_details?.type ?? null),
          hostedUrl: null,
          autoRenews: true,
        });
        break;
      case 'transaction.payment_failed':
        events.push({ kind: 'payment.failed', providerPaymentId: x.id, providerSubscriptionId: x.subscription_id ?? null, organizationId: custom.organizationId ?? null, checkoutSessionId: custom.checkoutSessionId ?? null, amountCents: minor(x.details?.totals?.grand_total), currency: x.currency_code ?? 'USD', reason: x.payments?.[0]?.error_code ?? 'Payment failed' });
        break;
      case 'subscription.updated':
        events.push({ kind: 'subscription.cancel_scheduled', providerSubscriptionId: x.id, scheduled: x.scheduled_change?.action === 'cancel' });
        break;
      case 'subscription.canceled':
        events.push({ kind: 'subscription.canceled', providerSubscriptionId: x.id, endsAt: d(x.canceled_at) });
        break;
      case 'adjustment.updated':
      case 'adjustment.created':
        if (x.action === 'refund' && x.status === 'approved') events.push({ kind: 'refund.succeeded', providerPaymentId: x.transaction_id, amountCents: minor(x.totals?.total) });
        break;
    }
    return { eventId: e.event_id, type: e.event_type, events };
  },

  async cancelSubscription(id) {
    await paddle('POST', `/subscriptions/${encodeURIComponent(id)}/cancel`, { effective_from: 'next_billing_period' });
  },
  async resumeSubscription(id) {
    await paddle('PATCH', `/subscriptions/${encodeURIComponent(id)}`, { scheduled_change: null });
  },
  /** Full refunds only (partial Paddle refunds need per-line-item amounts). */
  async refund(transactionId, _amountCents, reason) {
    await paddle('POST', '/adjustments', { action: 'refund', transaction_id: transactionId, reason, type: 'full' });
  },
};
