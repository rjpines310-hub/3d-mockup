import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { prisma } from '@loomcad/database';
import { authRouter } from './routes/auth';
import { accountRouter } from './routes/account';
import { orgRouter } from './routes/organizations';
import { projectRouter } from './routes/projects';
import { assetRouter } from './routes/assets';
import { libraryRouter } from './routes/library';
import { billingRouter, webhookRouter } from './routes/billing';
import { exportRouter } from './routes/exports';
import { adminRouter } from './routes/admin';
import { notificationRouter, publicRouter, supportRouter } from './routes/platform';
import { errorHandler } from './lib/http';
import { apiHeaders, originGuard, rateLimit } from './middleware/security';
import { readToken } from './middleware/auth';
import { verifySession } from './lib/auth';
import { getSetting } from './services/settings';

/** Maintenance mode: everything except auth, public content, health, webhooks and platform staff gets 503. */
async function maintenance(req: Request, res: Response, next: NextFunction) {
  const m = await getSetting('platform.maintenance').catch(() => ({ enabled: false, message: '' }));
  if (!m.enabled) return next();
  const p = req.path;
  if (p.startsWith('/api/health') || p.startsWith('/api/auth/') || p.startsWith('/api/public/') || p.startsWith('/api/webhooks/') || p.startsWith('/api/admin/')) return next();
  const claims = verifySession(readToken(req) ?? '');
  if (claims) {
    const u = await prisma.user.findUnique({ where: { id: claims.sub }, select: { platformRole: true } });
    if (u && u.platformRole !== 'USER') return next();
  }
  res.status(503).json({ error: { code: 'maintenance', message: m.message } });
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-origin' },
      contentSecurityPolicy: { directives: { 'form-action': ["'self'"], 'frame-ancestors': ["'none'"] } },
    }),
  );
  app.use(originGuard);
  app.use('/api', apiHeaders);
  // Webhooks need the exact raw body for signature verification: mount before the JSON parser.
  app.use('/api/webhooks', rateLimit({ name: 'webhooks', windowMs: 60_000, max: 600 }), webhookRouter);
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use('/api', rateLimit({ name: 'api', windowMs: 60_000, max: 1200 }));

  app.get('/api/health', async (_req, res) => {
    let db = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      db = 'unavailable';
    }
    res.status(db === 'ok' ? 200 : 503).json({ status: db === 'ok' ? 'ok' : 'degraded', db, time: new Date().toISOString() });
  });

  app.use(maintenance);
  app.use('/api/auth', authRouter);
  app.use('/api/public', publicRouter);
  app.use('/api/account', accountRouter);
  app.use('/api/organizations', orgRouter);
  app.use('/api/library', libraryRouter);
  app.use('/api/billing', billingRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/support', supportRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', projectRouter);
  app.use('/api', assetRouter);
  app.use('/api', exportRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } });
  });
  app.use(errorHandler);
  return app;
}
