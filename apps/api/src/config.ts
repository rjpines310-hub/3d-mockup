import { resolve } from 'node:path';

const env = process.env;
const isProduction = env.NODE_ENV === 'production';
const isTest = env.NODE_ENV === 'test' || !!env.VITEST;

if (isProduction && !env.JWT_SECRET) throw new Error('JWT_SECRET must be set in production');
if (isProduction && !env.APP_URL) throw new Error('APP_URL must be set in production');

const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

export const config = {
  isProduction,
  isTest,
  port: num(env.API_PORT, 4000),
  /** Public URL of the web app (links in emails, payment redirects). */
  appUrl: (env.APP_URL ?? 'http://127.0.0.1:5173').replace(/\/$/, ''),
  /** Public URL of this API as seen by payment providers (webhooks). Defaults to the app URL (Vite/Nginx proxy /api). */
  apiPublicUrl: (env.API_PUBLIC_URL ?? env.APP_URL ?? 'http://127.0.0.1:5173').replace(/\/$/, ''),
  /** Internal URL the API uses to call itself (sandbox webhook delivery). */
  apiInternalUrl: (env.API_INTERNAL_URL ?? `http://127.0.0.1:${num(env.API_PORT, 4000)}`).replace(/\/$/, ''),
  jwtSecret: env.JWT_SECRET ?? 'loomcad-dev-secret-change-me',
  /** Object-storage root for LocalDiskStorage. */
  storageDir: resolve(env.STORAGE_DIR ?? resolve(import.meta.dirname, '../storage')),
  /** Absolute ceiling for any single upload; plan limits are usually lower. */
  maxUploadBytes: 25 * 1024 * 1024,
  /** Extra origins allowed to make state-changing requests (comma separated). */
  allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),

  mail: {
    /** e.g. smtp://user:pass@smtp.example.com:587. Without it, emails go to the EmailMessage outbox and the console. */
    smtpUrl: env.SMTP_URL ?? '',
    from: env.MAIL_FROM ?? 'DropMesh <no-reply@dropmesh.local>',
  },

  google: {
    clientId: env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
  },

  payments: {
    /** Provider used for new checkouts unless the admin setting overrides it: sandbox | paddle | paymongo. */
    defaultProvider: env.PAYMENT_PROVIDER ?? 'sandbox',
    /** Sandbox is a local test provider; disable it in production unless explicitly enabled. */
    sandboxEnabled: env.PAYMENTS_SANDBOX === 'true' || (!isProduction && env.PAYMENTS_SANDBOX !== 'false'),
    sandboxSecret: env.SANDBOX_WEBHOOK_SECRET ?? 'dropmesh-sandbox-webhook-secret',
    paddle: {
      apiKey: env.PADDLE_API_KEY ?? '',
      webhookSecret: env.PADDLE_WEBHOOK_SECRET ?? '',
      priceId: env.PADDLE_PRICE_ID ?? '',
      environment: (env.PADDLE_ENV ?? 'sandbox') as 'sandbox' | 'production',
    },
    paymongo: {
      secretKey: env.PAYMONGO_SECRET_KEY ?? '',
      webhookSecret: env.PAYMONGO_WEBHOOK_SECRET ?? '',
    },
  },

  /** Background job runner inside the API process (set JOBS_ENABLED=false when running apps/workers separately). */
  jobsEnabled: env.JOBS_ENABLED !== 'false' && !isTest,
};
