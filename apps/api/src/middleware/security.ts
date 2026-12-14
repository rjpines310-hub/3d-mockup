import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { HttpError } from '../lib/http';

/**
 * Fixed-window in-memory rate limiter. Good for a single API instance; with several instances put the
 * counters in Redis (same interface) or rate-limit at Nginx.
 */
export function rateLimit(opts: { name: string; windowMs: number; max: number; key?: (req: Request) => string }) {
  const hits = new Map<string, { n: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.max(10_000, opts.windowMs)).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    if (config.isTest && !process.env.TEST_RATE_LIMIT) return next();
    const k = `${opts.name}:${opts.key ? opts.key(req) : req.ip}`;
    const now = Date.now();
    let h = hits.get(k);
    if (!h || h.reset <= now) {
      h = { n: 0, reset: now + opts.windowMs };
      hits.set(k, h);
    }
    h.n++;
    res.setHeader('RateLimit-Limit', String(opts.max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, opts.max - h.n)));
    if (h.n > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - now) / 1000)));
      return next(new HttpError(429, 'Too many requests. Please wait a moment and try again.', 'rate_limited'));
    }
    next();
  };
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie-authenticated requests: state-changing requests must come from our own origin.
 * Browsers always send Origin on cross-site POST/PUT/PATCH/DELETE; SameSite=Lax cookies are the second layer.
 * Webhooks (no cookies, signature-verified) are exempt.
 */
export function originGuard(req: Request, _res: Response, next: NextFunction) {
  if (SAFE.has(req.method) || req.path.startsWith('/api/webhooks/')) return next();
  const origin = req.headers.origin;
  if (!origin) return next(); // Non-browser clients (curl, server-to-server) don't carry ambient cookies cross-site.
  const allowed = new Set([new URL(config.appUrl).origin, ...config.allowedOrigins]);
  const host = req.headers.host;
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (allowed.has(origin)) return next();
  next(new HttpError(403, 'Cross-site request blocked', 'bad_origin'));
}

/** Extra headers on API responses (Helmet covers the rest). */
export function apiHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
