import { HttpError } from '../../lib/http';
import { getSetting } from '../../services/settings';
import { paddleProvider } from './paddle';
import { paymongoProvider } from './paymongo';
import { sandboxProvider } from './sandbox';
import type { PaymentProvider } from './types';

export const PROVIDERS: Record<string, PaymentProvider> = {
  sandbox: sandboxProvider,
  paddle: paddleProvider,
  paymongo: paymongoProvider,
};

export function providerById(id: string): PaymentProvider {
  const p = PROVIDERS[id];
  if (!p) throw new HttpError(404, 'Unknown payment provider', 'unknown_provider');
  return p;
}

/** Provider for new checkouts: the admin setting, if configured. */
export async function activeProvider(): Promise<PaymentProvider> {
  const id = await getSetting('billing.provider');
  const p = PROVIDERS[id];
  if (!p || !p.isConfigured()) throw new HttpError(503, 'Online payments are not available right now. Please try again later.', 'payments_unavailable');
  return p;
}

export function providerStatus() {
  return Object.values(PROVIDERS).map((p) => ({ id: p.id, name: p.displayName, configured: p.isConfigured(), recurring: p.recurring }));
}

export type { PaymentProvider } from './types';
