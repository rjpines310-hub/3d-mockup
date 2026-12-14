/**
 * Payment provider adapter contract. The subscription system only talks to this interface and to
 * NormalizedEvent; switching or adding a provider (Paddle, PayMongo, Xendit …) never touches lifecycle code.
 */
export interface CheckoutRequest {
  checkoutSessionId: string;
  organizationId: string;
  email: string;
  planId: string;
  planName: string;
  amountCents: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
  providerCustomerId: string | null;
}

export interface CheckoutResult {
  url: string;
  providerSessionId: string;
}

export type NormalizedEvent =
  | {
      kind: 'payment.succeeded';
      providerPaymentId: string;
      providerSubscriptionId: string | null;
      providerCustomerId: string | null;
      organizationId: string | null;
      checkoutSessionId: string | null;
      amountCents: number;
      currency: string;
      periodStart: Date | null;
      periodEnd: Date | null;
      methodSummary: string | null;
      hostedUrl: string | null;
      /** false for prepaid passes that never auto-renew (e.g. PayMongo one-off checkout). */
      autoRenews: boolean;
    }
  | {
      kind: 'payment.failed';
      providerPaymentId: string;
      providerSubscriptionId: string | null;
      organizationId: string | null;
      checkoutSessionId: string | null;
      amountCents: number;
      currency: string;
      reason: string;
    }
  | { kind: 'subscription.cancel_scheduled'; providerSubscriptionId: string; scheduled: boolean }
  | { kind: 'subscription.canceled'; providerSubscriptionId: string; endsAt: Date | null }
  | { kind: 'refund.succeeded'; providerPaymentId: string; amountCents: number };

export interface ParsedWebhook {
  eventId: string;
  type: string;
  events: NormalizedEvent[];
}

export interface PaymentProvider {
  readonly id: 'sandbox' | 'paddle' | 'paymongo';
  readonly displayName: string;
  /** Whether credentials are present. Unconfigured providers cannot be selected for checkout. */
  isConfigured(): boolean;
  /** Billing currency this provider charges the plan in (providers differ; never assume). */
  currencyFor(planCurrency: string): string;
  /** Price in the provider's currency, in minor units. */
  amountFor(planAmountCents: number, planCurrency: string): number;
  /** Whether the provider renews automatically (true) or sells prepaid periods (false). */
  readonly recurring: boolean;
  createCheckout(req: CheckoutRequest): Promise<CheckoutResult>;
  /** Verify the signature over the exact raw body. Must be constant-time. */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): boolean;
  parseWebhook(rawBody: Buffer): ParsedWebhook;
  cancelSubscription(providerSubscriptionId: string): Promise<void>;
  resumeSubscription(providerSubscriptionId: string): Promise<void>;
  refund(providerPaymentId: string, amountCents: number, reason: string): Promise<void>;
}

export class ProviderError extends Error {}

export const header = (h: Record<string, string | string[] | undefined>, name: string): string => {
  const v = h[name.toLowerCase()];
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
};
