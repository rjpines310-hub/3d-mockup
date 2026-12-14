import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../../config';
import { header, type CheckoutRequest, type NormalizedEvent, type ParsedWebhook, type PaymentProvider } from './types';

/**
 * Sandbox provider: a local stand-in for a real payment processor, for development and demos.
 * It behaves like one from the API's point of view — hosted checkout page, provider-side ids, HMAC-signed
 * webhooks delivered server-to-server, automatic monthly renewals — so the real lifecycle code is exercised.
 * No money moves and no card data is collected.
 */
export interface SandboxEventBody {
  id: string;
  type: 'payment.succeeded' | 'payment.failed' | 'subscription.cancel_scheduled' | 'subscription.canceled' | 'refund.succeeded';
  created: string;
  data: Record<string, unknown>;
}

const sign = (ts: string, body: string) => createHmac('sha256', config.payments.sandboxSecret).update(`${ts}.${body}`).digest('hex');
export const sandboxId = (prefix: string) => `${prefix}_${randomBytes(9).toString('base64url')}`;

type Dispatcher = (rawBody: Buffer, headers: Record<string, string>) => Promise<{ status: number }>;
let dispatcher: Dispatcher | null = null;
/** The webhook module registers its handler so sandbox deliveries run the full verify → store → process path in-process. */
export function setSandboxDispatcher(d: Dispatcher) {
  dispatcher = d;
}

/** Deliver a signed event to our webhook handler (as the provider would). Falls back to HTTP if no in-process handler. */
export async function deliverSandboxEvent(type: SandboxEventBody['type'], data: Record<string, unknown>): Promise<{ ok: boolean; status: number }> {
  const body = JSON.stringify({ id: sandboxId('evt'), type, created: new Date().toISOString(), data } satisfies SandboxEventBody);
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = { 'content-type': 'application/json', 'x-sandbox-signature': `t=${ts},v1=${sign(ts, body)}` };
  if (dispatcher) {
    const r = await dispatcher(Buffer.from(body), headers);
    return { ok: r.status < 300, status: r.status };
  }
  const r = await fetch(`${config.apiInternalUrl}/api/webhooks/sandbox`, { method: 'POST', headers, body });
  return { ok: r.ok, status: r.status };
}

/** For tests: produce the exact headers the sandbox would send. */
export function sandboxSignatureHeader(body: string, ts = String(Math.floor(Date.now() / 1000))) {
  return `t=${ts},v1=${sign(ts, body)}`;
}

const date = (v: unknown) => (typeof v === 'string' ? new Date(v) : null);
const str = (v: unknown) => (typeof v === 'string' ? v : null);

export const sandboxProvider: PaymentProvider = {
  id: 'sandbox',
  displayName: 'Sandbox (test mode)',
  recurring: true,
  isConfigured: () => config.payments.sandboxEnabled,
  currencyFor: (c) => c,
  amountFor: (a) => a,

  async createCheckout(req: CheckoutRequest) {
    // The hosted page is served by this API under /api so the web app's proxy makes it same-origin.
    return { url: `${config.apiPublicUrl}/api/billing/sandbox/checkout/${req.checkoutSessionId}`, providerSessionId: sandboxId('cs') };
  },

  verifyWebhook(rawBody, headers) {
    const h = header(headers, 'x-sandbox-signature');
    const parts = Object.fromEntries(h.split(',').map((kv) => kv.split('=') as [string, string]));
    if (!parts.t || !parts.v1) return false;
    // Reject replays older than 5 minutes.
    if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
    const expected = Buffer.from(sign(parts.t, rawBody.toString('utf8')), 'hex');
    const got = Buffer.from(parts.v1, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  },

  parseWebhook(rawBody): ParsedWebhook {
    const e = JSON.parse(rawBody.toString('utf8')) as SandboxEventBody;
    const d = e.data;
    let ev: NormalizedEvent;
    switch (e.type) {
      case 'payment.succeeded':
        ev = {
          kind: 'payment.succeeded',
          providerPaymentId: String(d.paymentId),
          providerSubscriptionId: str(d.subscriptionId),
          providerCustomerId: str(d.customerId),
          organizationId: str(d.organizationId),
          checkoutSessionId: str(d.checkoutSessionId),
          amountCents: Number(d.amountCents),
          currency: String(d.currency),
          periodStart: date(d.periodStart),
          periodEnd: date(d.periodEnd),
          methodSummary: str(d.methodSummary),
          hostedUrl: null,
          autoRenews: true,
        };
        break;
      case 'payment.failed':
        ev = { kind: 'payment.failed', providerPaymentId: String(d.paymentId), providerSubscriptionId: str(d.subscriptionId), organizationId: str(d.organizationId), checkoutSessionId: str(d.checkoutSessionId), amountCents: Number(d.amountCents), currency: String(d.currency), reason: String(d.reason ?? 'Card declined') };
        break;
      case 'subscription.cancel_scheduled':
        ev = { kind: 'subscription.cancel_scheduled', providerSubscriptionId: String(d.subscriptionId), scheduled: d.scheduled !== false };
        break;
      case 'subscription.canceled':
        ev = { kind: 'subscription.canceled', providerSubscriptionId: String(d.subscriptionId), endsAt: date(d.endsAt) };
        break;
      case 'refund.succeeded':
        ev = { kind: 'refund.succeeded', providerPaymentId: String(d.paymentId), amountCents: Number(d.amountCents) };
        break;
      default:
        return { eventId: e.id, type: String(e.type), events: [] };
    }
    return { eventId: e.id, type: e.type, events: [ev] };
  },

  async cancelSubscription(providerSubscriptionId) {
    await deliverSandboxEvent('subscription.cancel_scheduled', { subscriptionId: providerSubscriptionId, scheduled: true });
  },
  async resumeSubscription(providerSubscriptionId) {
    await deliverSandboxEvent('subscription.cancel_scheduled', { subscriptionId: providerSubscriptionId, scheduled: false });
  },
  async refund(providerPaymentId, amountCents) {
    await deliverSandboxEvent('refund.succeeded', { paymentId: providerPaymentId, amountCents });
  },
};
