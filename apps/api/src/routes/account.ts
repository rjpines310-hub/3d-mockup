import { Router } from 'express';
import multer from 'multer';
import { prisma, type Prisma } from '@loomcad/database';
import { z } from 'zod';
import { HttpError, notFound, parse } from '../lib/http';
import { requireAuth } from '../middleware/auth';
import { audit } from '../lib/audit';
import { storage } from '../lib/storage';
import { sniffImage } from '../lib/files';
import { verifyPassword, clearSessionCookie } from '../lib/auth';
import { idParam, ACCOUNT_TYPES } from '../lib/schemas';
import { sessionFor } from './auth';
import { PROVIDERS, providerById } from '../integrations/payments';

export const accountRouter = Router();

const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

const prefsSchema = z.object({
  unit: z.enum(['cm', 'in']).optional(),
  defaultFit: z.enum(['mens', 'womens', 'unisex']).optional(),
  reduceMotion: z.boolean().optional(),
  autosave: z.boolean().optional(),
});
const notifSchema = z.object({ billing: z.boolean().optional(), usageWarnings: z.boolean().optional(), productUpdates: z.boolean().optional(), support: z.boolean().optional(), projects: z.boolean().optional() });

accountRouter.get('/avatar/:userId', async (req, res) => {
  // Avatars are visible to teammates; keep them behind auth.
  const p = await prisma.userProfile.findUnique({ where: { userId: parse(idParam, req.params.userId) } });
  const obj = p?.avatarKey ? await storage.get(p.avatarKey) : null;
  if (!obj) throw notFound('Avatar');
  res.setHeader('Content-Type', obj.contentType ?? 'image/png');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  obj.stream.pipe(res);
});

accountRouter.use(requireAuth);

accountRouter.get('/profile', async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! }, include: { profile: true } });
  res.json({
    name: u.name,
    email: u.email,
    accountType: u.accountType,
    emailVerified: !!u.emailVerifiedAt,
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    googleLinked: !!u.googleId,
    hasPassword: !!u.passwordHash,
    jobTitle: u.profile?.jobTitle ?? '',
    phone: u.profile?.phone ?? '',
    country: u.profile?.country ?? '',
    timezone: u.profile?.timezone ?? '',
    preferences: u.profile?.preferences ?? {},
    notificationPrefs: u.profile?.notificationPrefs ?? {},
  });
});

accountRouter.patch('/profile', async (req, res) => {
  const b = parse(
    z.object({
      name: z.string().trim().min(1).max(100).optional(),
      accountType: z.enum(ACCOUNT_TYPES).optional(),
      jobTitle: z.string().trim().max(100).optional(),
      phone: z.string().trim().max(40).optional(),
      country: z.string().trim().max(60).optional(),
      timezone: z.string().trim().max(60).optional(),
      preferences: prefsSchema.optional(),
      notificationPrefs: notifSchema.optional(),
    }),
    req.body,
  );
  const cur = await prisma.userProfile.findUnique({ where: { userId: req.userId! } });
  const profile = {
    jobTitle: b.jobTitle,
    phone: b.phone,
    country: b.country,
    timezone: b.timezone,
    preferences: b.preferences ? ({ ...((cur?.preferences as object) ?? {}), ...b.preferences } as Prisma.InputJsonValue) : undefined,
    notificationPrefs: b.notificationPrefs ? ({ ...((cur?.notificationPrefs as object) ?? {}), ...b.notificationPrefs } as Prisma.InputJsonValue) : undefined,
  };
  await prisma.user.update({
    where: { id: req.userId! },
    data: { name: b.name, accountType: b.accountType, profile: { upsert: { create: { ...profile, preferences: profile.preferences ?? {}, notificationPrefs: profile.notificationPrefs ?? {} }, update: profile } } },
  });
  await audit(req, 'account.update', 'User', req.userId!, null, { fields: Object.keys(b) });
  res.json(await sessionFor(req.userId!));
});

accountRouter.put('/avatar', avatarUpload.single('file'), async (req, res) => {
  const f = req.file;
  if (!f) throw new HttpError(400, 'Missing file', 'bad_file');
  const mime = sniffImage(f.buffer);
  if (!mime || mime === 'image/svg+xml') throw new HttpError(415, 'Use a PNG, JPG or WebP image', 'unsupported_type');
  const key = `avatars/${req.userId}.${mime.split('/')[1]}`;
  const prev = await prisma.userProfile.findUnique({ where: { userId: req.userId! } });
  if (prev?.avatarKey && prev.avatarKey !== key) await storage.delete(prev.avatarKey);
  await storage.put(key, f.buffer, mime);
  await prisma.userProfile.upsert({ where: { userId: req.userId! }, create: { userId: req.userId!, avatarKey: key }, update: { avatarKey: key } });
  res.json(await sessionFor(req.userId!));
});

accountRouter.delete('/avatar', async (req, res) => {
  const prev = await prisma.userProfile.findUnique({ where: { userId: req.userId! } });
  if (prev?.avatarKey) await storage.delete(prev.avatarKey);
  await prisma.userProfile.updateMany({ where: { userId: req.userId! }, data: { avatarKey: null } });
  res.json(await sessionFor(req.userId!));
});

/** Onboarding: account type, optional business info, then mark complete. */
accountRouter.post('/onboarding', async (req, res) => {
  const b = parse(
    z.object({
      accountType: z.enum(ACCOUNT_TYPES),
      companyName: z.string().trim().max(100).optional(),
      website: z.string().trim().max(200).optional(),
      country: z.string().trim().max(60).optional(),
      complete: z.boolean().default(true),
    }),
    req.body,
  );
  const owner = await prisma.organizationMembership.findFirst({ where: { userId: req.userId!, role: 'OWNER' }, orderBy: { createdAt: 'asc' } });
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: req.userId! }, data: { accountType: b.accountType, onboardedAt: b.complete ? new Date() : undefined } });
    if (owner && (b.companyName || b.website || b.country)) {
      await tx.organization.update({ where: { id: owner.organizationId }, data: { name: b.companyName || undefined, website: b.website || undefined, country: b.country || undefined } });
    }
  });
  await audit(req, 'account.onboarding', 'User', req.userId!, owner?.organizationId ?? null, { accountType: b.accountType });
  res.json(await sessionFor(req.userId!));
});

/**
 * Self-service deletion. Personal data is anonymised and sessions end; workspaces the user solely owns are
 * deleted with their projects (after any paid subscription is cancelled). Payment/invoice rows are kept
 * where they belong to workspaces with other owners.
 */
accountRouter.post('/delete', async (req, res) => {
  const { password, confirm } = parse(z.object({ password: z.string().max(200).optional(), confirm: z.literal('DELETE') }), req.body);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
  if (u.passwordHash && !(await verifyPassword(password ?? '', u.passwordHash))) throw new HttpError(400, 'Password is incorrect', 'wrong_password');
  if (u.platformRole === 'ADMIN') throw new HttpError(409, 'Platform administrators cannot delete themselves here', 'admin');
  await deleteUserAccount(u.id);
  req.userId = u.id;
  await audit(req, 'account.delete', 'User', u.id, null);
  clearSessionCookie(res);
  res.status(204).end();
});

export async function deleteUserAccount(userId: string) {
  const owned = await prisma.organizationMembership.findMany({ where: { userId, role: 'OWNER' }, include: { organization: { include: { memberships: true } } } });
  for (const m of owned) {
    const otherOwners = m.organization.memberships.filter((x) => x.userId !== userId && x.role === 'OWNER').length;
    if (otherOwners === 0) {
      // Stop paid renewals at the provider before the workspace (and its subscription row) is removed.
      const sub = await prisma.subscription.findUnique({ where: { organizationId: m.organizationId } });
      if (sub?.provider && sub.providerSubscriptionId && PROVIDERS[sub.provider] && !sub.cancelAtPeriodEnd) await providerById(sub.provider).cancelSubscription(sub.providerSubscriptionId).catch(() => {});
      const assets = await prisma.artworkAsset.findMany({ where: { organizationId: m.organizationId }, select: { storageKey: true } });
      for (const a of assets) await storage.delete(a.storageKey);
      await prisma.organization.delete({ where: { id: m.organizationId } });
    }
  }
  await prisma.organizationMembership.deleteMany({ where: { userId } });
  await prisma.user.update({
    where: { id: userId },
    data: { deletedAt: new Date(), email: `deleted+${userId}@deleted.dropmesh`, name: 'Deleted user', passwordHash: null, googleId: null, sessionVersion: { increment: 1 }, profile: { delete: true } },
  }).catch(async () => {
    await prisma.user.update({ where: { id: userId }, data: { deletedAt: new Date(), email: `deleted+${userId}@deleted.dropmesh`, name: 'Deleted user', passwordHash: null, googleId: null, sessionVersion: { increment: 1 } } });
  });
  await prisma.notification.deleteMany({ where: { userId } });
}
