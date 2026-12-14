import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../../config';
import { ProviderError, header, type NormalizedEvent, type ParsedWebhook, type PaymentProvider } from './types';

/**
 * PayMongo (Philippines). Uses Checkout Sessions (cards, GCash, Maya) to sell a PREPAID month of Premium:
 * PayMongo checkout does not auto-renew, so `recurring` is false and customers renew manually; the lifecycle
 * job expires access at the end of the paid month (with renewal reminders beforehand).
 * PayMongo charges in PHP; the PHP price comes from PAYMONGO_PRICE_PHP_CENTS (default ₱299.00).
 * Docs: https://developers.paymongo.com — signature header "Paymongo-Signature: t=…,te=…,li=…",
 * HMAC-SHA256(secret, `${t}.${rawBody}`), compared with te (test) or li (live).
 * Not exercised against live PayMongo here (no merchant account); covered by signature/parsing tests.
 */
const cfg = () => config.payments.paymongo;
const phpCents = () => Number(process.env.PAYMONGO_PRICE_PHP_CENTS ?? 29900);

async function paymongo<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`https://api.paymongo.com/v1${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${cfg().secretKey}:`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await r.json().catch(() => null)) as { data?: T; errors?: { detail?: string }[] } | null;
  if (!r.ok) throw new ProviderError(`PayMongo ${method} ${path} failed: ${json?.errors?.[0]?.detail ?? r.status}`);
  return json!.data as T;
}

export const paymongoProvider: PaymentProvider = {
  id: 'paymongo',
  displayName: 'PayMongo',
  recurring: false,
  isConfigured: () => !!(cfg().secretKey && cfg().webhookSecret),
  currencyFor: () => 'PHP',
  amountFor: () => phpCents(),

  async createCheckout(req) {
    const s = await paymongo<{ id: string; attributes: { checkout_url: string } }>('POST', '/checkout_sessions', {
      data: {
        attributes: {
          line_items: [{ name: `DropMesh ${req.planName} — 1 month`, amount: phpCents(), currency: 'PHP', quantity: 1 }],
          payment_method_types: ['card', 'gcash', 'paymaya'],
          success_url: req.successUrl,
          cancel_url: req.cancelUrl,
          description: `DropMesh ${req.planName} (1 month)`,
          billing: { email: req.email },
          metadata: { organizationId: req.organizationId, checkoutSessionId: req.checkoutSessionId },
        },
      },
    });
    return { url: s.attributes.checkout_url, providerSessionId: s.id };
  },

  verifyWebhook(rawBody, headers) {
    const h = header(headers, 'paymongo-signature');
    const parts = Object.fromEntries(h.split(',').map((kv) => kv.split('=') as [string, string]));
    if (!parts.t || !cfg().webhookSecret) return false;
    const sig = parts.li || parts.te;
    if (!sig) return false;
    const expected = createHmac('sha256', cfg().webhookSecret).update(`${parts.t}.${rawBody.toString('utf8')}`).digest();
    const got = Buffer.from(sig, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  },

  parseWebhook(rawBody): ParsedWebhook {
    const e = JSON.parse(rawBody.toString('utf8')) as { data: { id: string; attributes: { type: string; data: { id: string; attributes: Record<string, any> } } } };
    const type = e.data.attributes.type;
    const obj = e.data.attributes.data;
    const a = obj.attributes;
    const meta = (a.metadata ?? {}) as Record<string, string>;
    const events: NormalizedEvent[] = [];
    if (type === 'checkout_session.payment.paid') {
      const pay = a.payments?.[0];
      const start = new Date();
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      events.push({
        kind: 'payment.succeeded',
        providerPaymentId: pay?.id ?? obj.id,
        providerSubscriptionId: null,
        providerCustomerId: null,
        organizationId: meta.organizationId ?? null,
        checkoutSessionId: meta.checkoutSessionId ?? null,
        amountCents: Number(pay?.attributes?.amount ?? a.line_items?.[0]?.amount ?? 0),
        currency: (pay?.attributes?.currency ?? 'PHP').toUpperCase(),
        periodStart: start,
        periodEnd: end,
        methodSummary: pay?.attributes?.source?.type ?? null,
        hostedUrl: null,
        autoRenews: false,
      });
    } else if (type === 'payment.failed') {
      events.push({ kind: 'payment.failed', providerPaymentId: obj.id, providerSubscriptionId: null, organizationId: meta.organizationId ?? null, checkoutSessionId: meta.checkoutSessionId ?? null, amountCents: Number(a.amount ?? 0), currency: String(a.currency ?? 'PHP').toUpperCase(), reason: a.last_payment_error?.failed_message ?? 'Payment failed' });
    } else if (type === 'payment.refunded' || type === 'payment.refund.updated') {
      events.push({ kind: 'refund.succeeded', providerPaymentId: a.payment_id ?? obj.id, amountCents: Number(a.amount ?? 0) });
    }
    return { eventId: e.data.id, type, events };
  },

  // Prepaid periods: nothing to cancel or resume at the provider.
  async cancelSubscription() {},
  async resumeSubscription() {},
  async refund(paymentId, amountCents, reason) {
    await paymongo('POST', '/refunds', { data: { attributes: { amount: amountCents, payment_id: paymentId, reason: 'requested_by_customer', notes: reason.slice(0, 200) } } });
  },
};
