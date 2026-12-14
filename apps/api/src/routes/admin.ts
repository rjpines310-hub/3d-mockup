import { Router, type Request } from 'express';
import { prisma, type Prisma } from '@loomcad/database';
import { addMonth, formatPrice, normalizeLimits, resolveEffectivePlan, type PlanId } from '@loomcad/subscription-engine';
import { z } from 'zod';
import { HttpError, notFound, parse } from '../lib/http';
import { idParam } from '../lib/schemas';
import { requireAuth, requirePlatformRole } from '../middleware/auth';
import { audit } from '../lib/audit';
import { storage } from '../lib/storage';
import { config } from '../config';
import { getPlans, invalidatePlans, storageUsed } from '../services/entitlements';
import { SETTING_DEFAULTS, getSetting, setSetting, type SettingKey } from '../services/settings';
import { notifyOrgManagers, notifyUser } from '../services/notify';
import { downgradeToFree } from '../services/subscriptions';
import { PROVIDERS, providerById, providerStatus } from '../integrations/payments';
import { reprocessFailedWebhooks } from './billing';
import { deleteUserAccount } from './account';
import { staffReply, ticketDto, ticketInclude } from './platform';
import { kickExports } from '../workers/jobRunner';

export const adminRouter = Router();
adminRouter.use(requireAuth, requirePlatformRole('ADMIN', 'SUPPORT'));
const adminOnly = requirePlatformRole('ADMIN');

const DAY = 86400_000;
const page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(5).max(100).default(25) });
const range = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

function resolveRange(q: { from?: Date; to?: Date }) {
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getTime() - 30 * DAY);
  if (to.getTime() - from.getTime() > 400 * DAY) throw new HttpError(400, 'Range too large (max 400 days)', 'bad_range');
  return { from, to };
}

const premiumWhere = (now = new Date()): Prisma.SubscriptionWhereInput => ({
  planId: 'premium',
  OR: [{ status: 'ACTIVE' }, { status: 'PAST_DUE', graceUntil: { gt: now } }, { status: 'CANCELED', currentPeriodEnd: { gt: now } }],
});

// ───────────── overview & analytics ─────────────
adminRouter.get('/overview', async (req, res) => {
  const { from, to } = resolveRange(parse(range, req.query));
  const now = new Date();
  const [users, active, newUsers, orgs, premiumSubs, projects, failed, cancels, assetBytes, exportBytes, recent] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.user.count({ where: { deletedAt: null, lastLoginAt: { gte: new Date(now.getTime() - 30 * DAY) } } }),
    prisma.user.count({ where: { deletedAt: null, createdAt: { gte: from, lte: to } } }),
    prisma.organization.count(),
    prisma.subscription.findMany({ where: premiumWhere(now), select: { priceCents: true, currency: true, cancelAtPeriodEnd: true, status: true } }),
    prisma.project.count({ where: { deletedAt: null } }),
    prisma.payment.count({ where: { status: 'FAILED', createdAt: { gte: from, lte: to } } }),
    prisma.subscriptionEvent.count({ where: { type: { in: ['cancel_scheduled', 'canceled'] }, createdAt: { gte: from, lte: to } } }),
    prisma.artworkAsset.aggregate({ where: { deletedAt: null }, _sum: { sizeBytes: true } }),
    prisma.exportJob.aggregate({ where: { status: 'SUCCEEDED' }, _sum: { sizeBytes: true } }),
    prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 15, include: { user: { select: { name: true } } } }),
  ]);
  // MRR counts subscriptions that will renew (not cancelling), per currency; USD is the headline.
  const mrrByCurrency: Record<string, number> = {};
  for (const s of premiumSubs) if (!s.cancelAtPeriodEnd && s.status !== 'CANCELED') mrrByCurrency[s.currency] = (mrrByCurrency[s.currency] ?? 0) + s.priceCents;
  const mrr = mrrByCurrency.USD ?? 0;
  const series = await prisma.$queryRaw<{ day: Date; registrations: bigint; projects: bigint; revenue: bigint | null; failed: bigint }[]>`
    WITH days AS (SELECT generate_series(date_trunc('day', ${from}::timestamptz), date_trunc('day', ${to}::timestamptz), interval '1 day') AS day)
    SELECT d.day,
      (SELECT count(*) FROM "User" u WHERE date_trunc('day', u."createdAt") = d.day AND u."deletedAt" IS NULL) AS registrations,
      (SELECT count(*) FROM "Project" p WHERE date_trunc('day', p."createdAt") = d.day) AS projects,
      (SELECT sum(pa."amountCents" - pa."refundedCents") FROM "Payment" pa WHERE date_trunc('day', pa."createdAt") = d.day AND pa.status IN ('SUCCEEDED','PARTIALLY_REFUNDED','REFUNDED') AND pa.currency = 'USD') AS revenue,
      (SELECT count(*) FROM "Payment" pf WHERE date_trunc('day', pf."createdAt") = d.day AND pf.status = 'FAILED') AS failed
    FROM days d ORDER BY d.day`;
  res.json({
    range: { from: from.toISOString(), to: to.toISOString() },
    totals: {
      users,
      activeUsers: active,
      newUsers,
      workspaces: orgs,
      premium: premiumSubs.length,
      free: orgs - premiumSubs.length,
      projects,
      mrrCents: mrr,
      arrCents: mrr * 12,
      mrr: formatPrice(mrr),
      arr: formatPrice(mrr * 12),
      otherCurrencyMrr: Object.entries(mrrByCurrency).filter(([c]) => c !== 'USD').map(([c, v]) => formatPrice(v, c)),
      failedPayments: failed,
      cancellations: cancels,
      storageBytes: (assetBytes._sum.sizeBytes ?? 0) + (exportBytes._sum.sizeBytes ?? 0),
    },
    series: series.map((s) => ({ day: s.day.toISOString().slice(0, 10), registrations: Number(s.registrations), projects: Number(s.projects), revenueCents: Number(s.revenue ?? 0), failed: Number(s.failed) })),
    recent: recent.map((l) => ({ id: l.id, action: l.action, user: l.user?.name ?? null, entityType: l.entityType, createdAt: l.createdAt.toISOString() })),
  });
});

// ───────────── users ─────────────
adminRouter.get('/users', async (req, res) => {
  const q = parse(page.extend({ search: z.string().max(100).optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'DELETED']).optional(), plan: z.enum(['free', 'premium']).optional(), accountType: z.enum(['INDIVIDUAL', 'BRAND', 'MANUFACTURER']).optional(), verified: z.enum(['true', 'false']).optional() }), req.query);
  const where: Prisma.UserWhereInput = {};
  if (q.status === 'DELETED') where.deletedAt = { not: null };
  else {
    where.deletedAt = null;
    if (q.status) where.status = q.status;
  }
  if (q.search) where.OR = [{ email: { contains: q.search, mode: 'insensitive' } }, { name: { contains: q.search, mode: 'insensitive' } }];
  if (q.accountType) where.accountType = q.accountType;
  if (q.verified) where.emailVerifiedAt = q.verified === 'true' ? { not: null } : null;
  if (q.plan === 'premium') where.memberships = { some: { role: 'OWNER', organization: { subscription: premiumWhere() } } };
  if (q.plan === 'free') where.memberships = { none: { role: 'OWNER', organization: { subscription: premiumWhere() } } };
  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: { memberships: { include: { organization: { include: { subscription: true, _count: { select: { projects: { where: { deletedAt: null } } } } } } } } },
    }),
  ]);
  res.json({
    total,
    page: q.page,
    pageSize: q.pageSize,
    users: rows.map((u) => {
      const owned = u.memberships.find((m) => m.role === 'OWNER');
      const sub = owned?.organization.subscription;
      const eff = resolveEffectivePlan(sub ? { planId: sub.planId, status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, graceUntil: sub.graceUntil } : null);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        accountType: u.accountType,
        platformRole: u.platformRole,
        status: u.deletedAt ? 'DELETED' : u.status,
        emailVerified: !!u.emailVerifiedAt,
        plan: eff.planId,
        projects: u.memberships.reduce((n, m) => n + m.organization._count.projects, 0),
        workspaces: u.memberships.length,
        createdAt: u.createdAt.toISOString(),
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      };
    }),
  });
});

adminRouter.get('/users/:id', async (req, res) => {
  const u = await prisma.user.findUnique({
    where: { id: parse(idParam, req.params.id) },
    include: { profile: true, memberships: { include: { organization: { include: { subscription: true, _count: { select: { projects: { where: { deletedAt: null } }, assets: { where: { deletedAt: null } } } } } } } } },
  });
  if (!u) throw notFound('User');
  const workspaces = await Promise.all(
    u.memberships.map(async (m) => {
      const s = m.organization.subscription;
      const eff = resolveEffectivePlan(s ? { planId: s.planId, status: s.status, currentPeriodEnd: s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd, graceUntil: s.graceUntil } : null);
      return {
        id: m.organizationId,
        name: m.organization.name,
        role: m.role,
        plan: eff.planId,
        subscription: s ? { status: s.status, provider: s.provider, currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null, cancelAtPeriodEnd: s.cancelAtPeriodEnd, graceUntil: s.graceUntil?.toISOString() ?? null } : null,
        projects: m.organization._count.projects,
        assets: m.organization._count.assets,
        storageBytes: await storageUsed(m.organizationId),
        sandboxDeclineRenewals: (m.organization.settings as Record<string, unknown>)?.sandboxDeclineRenewals === true,
      };
    }),
  );
  const activity = await prisma.auditLog.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 30 });
  await audit(req, 'admin.user_view', 'User', u.id, null);
  res.json({
    id: u.id,
    name: u.name,
    email: u.email,
    accountType: u.accountType,
    platformRole: u.platformRole,
    status: u.deletedAt ? 'DELETED' : u.status,
    suspendedReason: u.suspendedReason,
    emailVerified: !!u.emailVerifiedAt,
    googleLinked: !!u.googleId,
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    profile: { jobTitle: u.profile?.jobTitle ?? null, country: u.profile?.country ?? null },
    workspaces,
    activity: activity.map((a) => ({ id: a.id, action: a.action, entityType: a.entityType, createdAt: a.createdAt.toISOString(), ip: a.ip })),
  });
});

async function targetUser(req: Request) {
  const u = await prisma.user.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!u || u.deletedAt) throw notFound('User');
  if (u.id === req.userId) throw new HttpError(409, 'You cannot change your own account here', 'self');
  return u;
}

adminRouter.post('/users/:id/suspend', adminOnly, async (req, res) => {
  const u = await targetUser(req);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
  if (u.platformRole === 'ADMIN') throw new HttpError(409, 'Remove admin rights before suspending', 'admin');
  await prisma.user.update({ where: { id: u.id }, data: { status: 'SUSPENDED', suspendedReason: reason, sessionVersion: { increment: 1 } } });
  await audit(req, 'admin.user_suspend', 'User', u.id, null, { reason });
  await notifyUser(u.id, { type: 'system', title: 'Account suspended', body: reason }, { template: 'account-suspended', content: { subject: 'Your DropMesh account was suspended', title: 'Account suspended', paragraphs: [`Reason: ${reason}`, 'Your data has not been deleted. Reply to support if you believe this is a mistake.'] } });
  res.json({ ok: true });
});

adminRouter.post('/users/:id/reactivate', adminOnly, async (req, res) => {
  const u = await targetUser(req);
  await prisma.user.update({ where: { id: u.id }, data: { status: 'ACTIVE', suspendedReason: null } });
  await audit(req, 'admin.user_reactivate', 'User', u.id, null);
  res.json({ ok: true });
});

adminRouter.post('/users/:id/verify', adminOnly, async (req, res) => {
  const u = await targetUser(req);
  await prisma.user.update({ where: { id: u.id }, data: { emailVerifiedAt: u.emailVerifiedAt ?? new Date() } });
  await audit(req, 'admin.user_verify', 'User', u.id, null);
  res.json({ ok: true });
});

adminRouter.post('/users/:id/role', adminOnly, async (req, res) => {
  const u = await targetUser(req);
  const { platformRole } = parse(z.object({ platformRole: z.enum(['USER', 'SUPPORT', 'ADMIN']) }), req.body);
  await prisma.user.update({ where: { id: u.id }, data: { platformRole, sessionVersion: { increment: 1 } } });
  await audit(req, 'admin.user_role', 'User', u.id, null, { from: u.platformRole, to: platformRole });
  res.json({ ok: true });
});

/** Retention policy: personal data anonymised; solely-owned workspaces (projects, assets) deleted. */
adminRouter.delete('/users/:id', adminOnly, async (req, res) => {
  const u = await targetUser(req);
  const { confirm } = parse(z.object({ confirm: z.string() }), req.body ?? {});
  if (confirm !== u.email) throw new HttpError(400, 'Type the user’s email to confirm deletion', 'confirm');
  if (u.platformRole === 'ADMIN') throw new HttpError(409, 'Remove admin rights first', 'admin');
  await deleteUserAccount(u.id);
  await audit(req, 'admin.user_delete', 'User', u.id, null, { email: u.email });
  res.status(204).end();
});

// ───────────── subscriptions & plans ─────────────
adminRouter.get('/subscriptions', async (req, res) => {
  const q = parse(page.extend({ plan: z.enum(['free', 'premium']).optional(), status: z.enum(['ACTIVE', 'PAST_DUE', 'CANCELED', 'EXPIRED']).optional(), cancelling: z.enum(['true']).optional() }), req.query);
  const where: Prisma.SubscriptionWhereInput = { planId: q.plan, status: q.status, ...(q.cancelling ? { cancelAtPeriodEnd: true } : {}) };
  const [total, rows] = await Promise.all([
    prisma.subscription.count({ where }),
    prisma.subscription.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { organization: { include: { memberships: { where: { role: 'OWNER' }, include: { user: { select: { email: true, name: true } } }, take: 1 } } } } }),
  ]);
  res.json({
    total,
    subscriptions: rows.map((s) => ({
      id: s.id,
      organizationId: s.organizationId,
      workspace: s.organization.name,
      owner: s.organization.memberships[0]?.user ?? null,
      planId: s.planId,
      effectivePlan: resolveEffectivePlan({ planId: s.planId, status: s.status, currentPeriodEnd: s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd, graceUntil: s.graceUntil }).planId,
      status: s.status,
      provider: s.provider,
      price: s.planId === 'premium' ? formatPrice(s.priceCents, s.currency) : '—',
      currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      graceUntil: s.graceUntil?.toISOString() ?? null,
      updatedAt: s.updatedAt.toISOString(),
    })),
  });
});

adminRouter.get('/subscriptions/:id/events', async (req, res) => {
  const ev = await prisma.subscriptionEvent.findMany({ where: { subscriptionId: parse(idParam, req.params.id) }, orderBy: { createdAt: 'desc' }, take: 100 });
  res.json(ev.map((e) => ({ id: e.id, type: e.type, fromStatus: e.fromStatus, toStatus: e.toStatus, data: e.data, createdAt: e.createdAt.toISOString() })));
});

adminRouter.get('/subscription-events', async (req, res) => {
  const q = parse(z.object({ type: z.string().max(40).optional() }), req.query);
  const ev = await prisma.subscriptionEvent.findMany({ where: { type: q.type ?? { not: 'renewal_notice' } }, orderBy: { createdAt: 'desc' }, take: 100, include: { subscription: { include: { organization: { select: { name: true } } } } } });
  res.json(ev.map((e) => ({ id: e.id, type: e.type, workspace: e.subscription.organization.name, fromStatus: e.fromStatus, toStatus: e.toStatus, data: e.data, createdAt: e.createdAt.toISOString() })));
});

/** Complimentary Premium (support goodwill, partners). Recorded as provider "manual", never auto-renews. */
adminRouter.post('/organizations/:orgId/grant-premium', adminOnly, async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  const { months, note } = parse(z.object({ months: z.number().int().min(1).max(24), note: z.string().max(300).optional() }), req.body);
  const sub = (await prisma.subscription.findUnique({ where: { organizationId: orgId } })) ?? (await prisma.subscription.create({ data: { organizationId: orgId, planId: 'free' } }));
  if (sub.planId === 'premium' && sub.provider && sub.provider !== 'manual' && !sub.cancelAtPeriodEnd) throw new HttpError(409, 'This workspace has a paid subscription', 'paid');
  let end = sub.planId === 'premium' && sub.currentPeriodEnd && sub.currentPeriodEnd > new Date() ? sub.currentPeriodEnd : new Date();
  for (let i = 0; i < months; i++) end = addMonth(end);
  await prisma.$transaction([
    prisma.subscription.update({ where: { id: sub.id }, data: { planId: 'premium', status: 'ACTIVE', provider: 'manual', providerSubscriptionId: `manual:${orgId}`, currentPeriodStart: new Date(), currentPeriodEnd: end, cancelAtPeriodEnd: true, graceUntil: null, priceCents: 0 } }),
    prisma.subscriptionEvent.create({ data: { subscriptionId: sub.id, type: 'granted', fromStatus: sub.status, toStatus: 'ACTIVE', data: { months, note: note ?? null, by: req.userId } } }),
  ]);
  await audit(req, 'admin.grant_premium', 'Subscription', sub.id, orgId, { months, note });
  await notifyOrgManagers(orgId, { type: 'billing', title: `Premium granted for ${months} month${months > 1 ? 's' : ''}`, body: `Active until ${end.toDateString()}.`, link: '/app/billing' });
  res.json({ ok: true, currentPeriodEnd: end.toISOString() });
});

adminRouter.post('/organizations/:orgId/end-premium', adminOnly, async (req, res) => {
  const orgId = parse(idParam, req.params.orgId);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
  const sub = await prisma.subscription.findUnique({ where: { organizationId: orgId } });
  if (!sub || sub.planId !== 'premium') throw new HttpError(409, 'Workspace is not on Premium', 'not_premium');
  if (sub.provider && sub.providerSubscriptionId && PROVIDERS[sub.provider]) await providerById(sub.provider).cancelSubscription(sub.providerSubscriptionId).catch(() => {});
  await prisma.$transaction((tx) => downgradeToFree(tx, sub, `admin: ${reason}`));
  await audit(req, 'admin.end_premium', 'Subscription', sub.id, orgId, { reason });
  res.json({ ok: true });
});

/** Sandbox testing aid: make this workspace's renewals decline. */
adminRouter.post('/organizations/:orgId/sandbox-decline', adminOnly, async (req, res) => {
  if (!config.payments.sandboxEnabled) throw new HttpError(409, 'Sandbox is disabled', 'sandbox_off');
  const orgId = parse(idParam, req.params.orgId);
  const { decline } = parse(z.object({ decline: z.boolean() }), req.body);
  const org = await prisma.organization.findUnique({ where: { id: orgId } });
  if (!org) throw notFound('Organization');
  await prisma.organization.update({ where: { id: orgId }, data: { settings: { ...((org.settings as object) ?? {}), sandboxDeclineRenewals: decline } } });
  await audit(req, 'admin.sandbox_decline', 'Organization', orgId, orgId, { decline });
  res.json({ ok: true });
});

/** Sandbox testing aid: move the renewal date to now so the next lifecycle tick renews (or fails). */
adminRouter.post('/organizations/:orgId/sandbox-renew-now', adminOnly, async (req, res) => {
  if (!config.payments.sandboxEnabled) throw new HttpError(409, 'Sandbox is disabled', 'sandbox_off');
  const orgId = parse(idParam, req.params.orgId);
  const sub = await prisma.subscription.findUnique({ where: { organizationId: orgId } });
  if (!sub || sub.provider !== 'sandbox' || sub.planId !== 'premium') throw new HttpError(409, 'No sandbox Premium subscription', 'not_sandbox');
  await prisma.subscription.update({ where: { id: sub.id }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
  await audit(req, 'admin.sandbox_renew_now', 'Subscription', sub.id, orgId);
  res.json({ ok: true });
});

adminRouter.get('/plans', async (_req, res) => {
  const plans = await getPlans();
  const counts = await prisma.subscription.groupBy({ by: ['planId'], _count: true });
  res.json(Object.values(plans).map((p) => ({ ...p, price: formatPrice(p.priceCents, p.currency), subscribers: counts.find((c) => c.planId === p.id)?._count ?? 0 })));
});

const limitsSchema = z.record(z.string(), z.unknown());
adminRouter.patch('/plans/:id', adminOnly, async (req, res) => {
  const id = parse(z.enum(['free', 'premium']), req.params.id) as PlanId;
  const b = parse(
    z.object({
      name: z.string().trim().min(1).max(40).optional(),
      description: z.string().trim().max(300).optional(),
      priceCents: z.number().int().min(0).max(100_000).optional(),
      active: z.boolean().optional(),
      limits: limitsSchema.optional(),
      features: z.array(z.object({ key: z.string().min(1).max(40), label: z.string().min(1).max(80), value: z.string().max(60) })).max(40).optional(),
    }),
    req.body,
  );
  if (id === 'free' && b.priceCents !== undefined && b.priceCents !== 0) throw new HttpError(400, 'The Free plan must stay at $0', 'free_price');
  if (id === 'free' && b.active === false) throw new HttpError(400, 'The Free plan cannot be disabled', 'free_inactive');
  const before = (await getPlans())[id];
  const limits = b.limits ? normalizeLimits(id, { ...before.limits, ...b.limits }) : undefined;
  await prisma.$transaction(async (tx) => {
    await tx.subscriptionPlan.upsert({
      where: { id },
      create: { id, name: b.name ?? before.name, description: b.description ?? before.description, priceCents: b.priceCents ?? before.priceCents, currency: 'USD', interval: 'month', active: b.active ?? true, limits: (limits ?? before.limits) as unknown as Prisma.InputJsonValue },
      update: { name: b.name, description: b.description, priceCents: b.priceCents, active: b.active, limits: limits as unknown as Prisma.InputJsonValue | undefined },
    });
    if (b.features) {
      await tx.planFeature.deleteMany({ where: { planId: id } });
      await tx.planFeature.createMany({ data: b.features.map((f, i) => ({ planId: id, key: f.key, label: f.label, value: f.value, sortOrder: i })) });
    }
  });
  invalidatePlans();
  await audit(req, b.priceCents !== undefined && b.priceCents !== before.priceCents ? 'admin.plan_price' : 'admin.plan_update', 'SubscriptionPlan', id, null, {
    ...(b.priceCents !== undefined ? { priceFrom: before.priceCents, priceTo: b.priceCents } : {}),
    fields: Object.keys(b),
  });
  res.json((await getPlans())[id]);
});

// ───────────── payments, refunds, webhooks ─────────────
adminRouter.get('/payments', async (req, res) => {
  const q = parse(page.extend({ status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED']).optional(), provider: z.string().max(20).optional() }), req.query);
  const where: Prisma.PaymentWhereInput = { status: q.status, provider: q.provider };
  const [total, rows, sums] = await Promise.all([
    prisma.payment.count({ where }),
    prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { organization: { select: { name: true } }, invoice: { select: { number: true } } } }),
    prisma.payment.groupBy({ by: ['currency', 'status'], _sum: { amountCents: true, refundedCents: true }, _count: true }),
  ]);
  res.json({
    total,
    summary: sums.map((s) => ({ currency: s.currency, status: s.status, count: s._count, amount: formatPrice(s._sum.amountCents ?? 0, s.currency), refunded: formatPrice(s._sum.refundedCents ?? 0, s.currency) })),
    payments: rows.map((p) => ({ id: p.id, workspace: p.organization.name, organizationId: p.organizationId, provider: p.provider, reference: p.providerPaymentId, amount: formatPrice(p.amountCents, p.currency), amountCents: p.amountCents, refundedCents: p.refundedCents, currency: p.currency, status: p.status, failureReason: p.failureReason, invoice: p.invoice?.number ?? null, createdAt: p.createdAt.toISOString() })),
  });
});

adminRouter.post('/payments/:id/refund', adminOnly, async (req, res) => {
  const p = await prisma.payment.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!p) throw notFound('Payment');
  if (p.status !== 'SUCCEEDED' && p.status !== 'PARTIALLY_REFUNDED') throw new HttpError(409, 'Only successful payments can be refunded', 'not_refundable');
  const b = parse(z.object({ amountCents: z.number().int().positive().optional(), reason: z.string().trim().min(3).max(300), endAccess: z.boolean().default(false) }), req.body);
  const amount = Math.min(b.amountCents ?? p.amountCents - p.refundedCents, p.amountCents - p.refundedCents);
  if (amount <= 0) throw new HttpError(409, 'Nothing left to refund', 'not_refundable');
  // The provider performs the refund; its webhook updates our records.
  await providerById(p.provider).refund(p.providerPaymentId, amount, b.reason);
  await audit(req, 'admin.refund', 'Payment', p.id, p.organizationId, { amountCents: amount, reason: b.reason, endAccess: b.endAccess });
  if (b.endAccess) {
    const sub = await prisma.subscription.findUnique({ where: { organizationId: p.organizationId } });
    if (sub?.planId === 'premium') {
      if (sub.provider && sub.providerSubscriptionId) await providerById(sub.provider).cancelSubscription(sub.providerSubscriptionId).catch(() => {});
      await prisma.$transaction((tx) => downgradeToFree(tx, sub, `refund: ${b.reason}`));
    }
  }
  res.json({ ok: true, requestedCents: amount, payment: await prisma.payment.findUnique({ where: { id: p.id } }) });
});

adminRouter.get('/webhooks', async (req, res) => {
  const q = parse(z.object({ failed: z.enum(['true']).optional() }), req.query);
  const rows = await prisma.paymentWebhook.findMany({ where: q.failed ? { processedAt: null } : {}, orderBy: { receivedAt: 'desc' }, take: 100 });
  res.json(rows.map((w) => ({ id: w.id, provider: w.provider, eventId: w.eventId, type: w.type, processed: !!w.processedAt, error: w.error, receivedAt: w.receivedAt.toISOString() })));
});

adminRouter.post('/webhooks/reprocess', adminOnly, async (req, res) => {
  const r = await reprocessFailedWebhooks(100);
  await audit(req, 'admin.webhooks_reprocess', 'PaymentWebhook', null, null, r);
  res.json(r);
});

// ───────────── projects, storage, jobs (aggregates; no design content) ─────────────
adminRouter.get('/projects', async (_req, res) => {
  const [byTemplate, byStatus, total, trashed, versions, recent] = await Promise.all([
    prisma.project.groupBy({ by: ['garmentTemplateId'], where: { deletedAt: null }, _count: true }),
    prisma.project.groupBy({ by: ['status'], where: { deletedAt: null }, _count: true }),
    prisma.project.count({ where: { deletedAt: null } }),
    prisma.project.count({ where: { deletedAt: { not: null } } }),
    prisma.projectVersion.count(),
    prisma.project.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 25, select: { id: true, garmentTemplateId: true, status: true, createdAt: true, updatedAt: true, organization: { select: { name: true } }, _count: { select: { versions: true, exportJobs: true } } } }),
  ]);
  res.json({
    total,
    trashed,
    versions,
    byTemplate: byTemplate.map((t) => ({ templateId: t.garmentTemplateId, count: t._count })).sort((a, b) => b.count - a.count),
    byStatus: byStatus.map((s) => ({ status: s.status, count: s._count })),
    // Metadata only: names, designs, thumbnails and artwork stay private to the customer.
    recent: recent.map((p) => ({ id: p.id, workspace: p.organization.name, templateId: p.garmentTemplateId, status: p.status, versions: p._count.versions, exports: p._count.exportJobs, createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString() })),
  });
});

adminRouter.get('/storage', async (_req, res) => {
  const [byOrg, byKind, large, total, buckets] = await Promise.all([
    prisma.artworkAsset.groupBy({ by: ['organizationId'], where: { deletedAt: null }, _sum: { sizeBytes: true }, _count: true, orderBy: { _sum: { sizeBytes: 'desc' } }, take: 20 }),
    prisma.artworkAsset.groupBy({ by: ['mimeType'], where: { deletedAt: null }, _sum: { sizeBytes: true }, _count: true }),
    prisma.artworkAsset.findMany({ where: { deletedAt: null }, orderBy: { sizeBytes: 'desc' }, take: 15, select: { id: true, mimeType: true, sizeBytes: true, createdAt: true, organization: { select: { name: true } } } }),
    prisma.artworkAsset.aggregate({ where: { deletedAt: null }, _sum: { sizeBytes: true }, _count: true }),
    prisma.$queryRaw<{ bucket: string; count: bigint }[]>`
      SELECT CASE WHEN "sizeBytes" < 102400 THEN '< 100 KB' WHEN "sizeBytes" < 1048576 THEN '100 KB – 1 MB' WHEN "sizeBytes" < 5242880 THEN '1 – 5 MB' WHEN "sizeBytes" < 15728640 THEN '5 – 15 MB' ELSE '> 15 MB' END AS bucket, count(*)
      FROM "ArtworkAsset" WHERE "deletedAt" IS NULL GROUP BY 1`,
  ]);
  const orgs = await prisma.organization.findMany({ where: { id: { in: byOrg.map((o) => o.organizationId) } }, select: { id: true, name: true } });
  const exportsAgg = await prisma.exportJob.aggregate({ where: { status: 'SUCCEEDED' }, _sum: { sizeBytes: true }, _count: true });
  res.json({
    assets: { bytes: total._sum.sizeBytes ?? 0, count: total._count },
    exports: { bytes: exportsAgg._sum.sizeBytes ?? 0, count: exportsAgg._count },
    byWorkspace: byOrg.map((o) => ({ organizationId: o.organizationId, workspace: orgs.find((x) => x.id === o.organizationId)?.name ?? '—', bytes: o._sum.sizeBytes ?? 0, count: o._count })),
    byType: byKind.map((k) => ({ mimeType: k.mimeType, bytes: k._sum.sizeBytes ?? 0, count: k._count })),
    sizeBuckets: buckets.map((b) => ({ bucket: b.bucket, count: Number(b.count) })),
    largest: large.map((a) => ({ id: a.id, workspace: a.organization.name, mimeType: a.mimeType, sizeBytes: a.sizeBytes, createdAt: a.createdAt.toISOString() })),
  });
});

adminRouter.get('/jobs', async (req, res) => {
  const q = parse(z.object({ status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED']).optional() }), req.query);
  const [rows, counts] = await Promise.all([
    prisma.exportJob.findMany({ where: { status: q.status }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, format: true, status: true, error: true, attempts: true, sizeBytes: true, createdAt: true, finishedAt: true, project: { select: { organization: { select: { name: true } } } } } }),
    prisma.exportJob.groupBy({ by: ['status'], _count: true }),
  ]);
  res.json({
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    jobs: rows.map((j) => ({ id: j.id, workspace: j.project.organization.name, format: j.format, status: j.status, error: j.error, attempts: j.attempts, sizeBytes: j.sizeBytes, createdAt: j.createdAt.toISOString(), finishedAt: j.finishedAt?.toISOString() ?? null })),
  });
});

adminRouter.post('/jobs/:id/retry', adminOnly, async (req, res) => {
  const j = await prisma.exportJob.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!j || j.status !== 'FAILED') throw new HttpError(409, 'Only failed jobs can be retried', 'not_failed');
  await prisma.exportJob.update({ where: { id: j.id }, data: { status: 'QUEUED', attempts: 0, error: null, finishedAt: null } });
  await audit(req, 'admin.job_retry', 'ExportJob', j.id, null);
  kickExports();
  res.json({ ok: true });
});

// ───────────── support ─────────────
adminRouter.get('/tickets', async (req, res) => {
  const q = parse(z.object({ status: z.enum(['OPEN', 'PENDING', 'RESOLVED', 'CLOSED']).optional(), category: z.string().max(30).optional() }), req.query);
  const [rows, counts] = await Promise.all([
    prisma.supportTicket.findMany({ where: { status: q.status, category: q.category }, include: ticketInclude, orderBy: [{ updatedAt: 'desc' }], take: 200 }),
    prisma.supportTicket.groupBy({ by: ['status'], _count: true }),
  ]);
  res.json({ counts: Object.fromEntries(counts.map((c) => [c.status, c._count])), tickets: rows.map((t) => ({ ...ticketDto(t, true), messages: undefined, messageCount: t.messages.length, lastMessageAt: t.messages.at(-1)?.createdAt.toISOString() ?? t.createdAt.toISOString() })) });
});

adminRouter.get('/tickets/:id', async (req, res) => {
  const t = await prisma.supportTicket.findUnique({ where: { id: parse(idParam, req.params.id) }, include: ticketInclude });
  if (!t) throw notFound('Ticket');
  res.json(ticketDto(t, true));
});

adminRouter.post('/tickets/:id/reply', async (req, res) => {
  const id = parse(idParam, req.params.id);
  const b = parse(z.object({ body: z.string().trim().min(1).max(10000), status: z.enum(['OPEN', 'PENDING', 'RESOLVED', 'CLOSED']).optional() }), req.body);
  await staffReply(id, req.userId!, b.body, b.status);
  await audit(req, 'admin.ticket_reply', 'SupportTicket', id, null);
  const t = await prisma.supportTicket.findUniqueOrThrow({ where: { id }, include: ticketInclude });
  res.json(ticketDto(t, true));
});

adminRouter.patch('/tickets/:id', async (req, res) => {
  const id = parse(idParam, req.params.id);
  const b = parse(z.object({ status: z.enum(['OPEN', 'PENDING', 'RESOLVED', 'CLOSED']).optional(), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional() }), req.body);
  await prisma.supportTicket.update({ where: { id }, data: b });
  await audit(req, 'admin.ticket_update', 'SupportTicket', id, null, b);
  res.json(ticketDto(await prisma.supportTicket.findUniqueOrThrow({ where: { id }, include: ticketInclude }), true));
});

/**
 * Content investigation: staff may view a specific project thumbnail or asset ONLY when a content-report
 * ticket references it. Every access is audit-logged.
 */
adminRouter.get('/tickets/:id/reported-content', async (req, res) => {
  const t = await prisma.supportTicket.findUnique({ where: { id: parse(idParam, req.params.id) } });
  if (!t || t.category !== 'content-report' || !t.referenceId) throw new HttpError(404, 'This ticket does not reference reported content', 'not_found');
  let key: string | null = null;
  if (t.referenceType === 'asset') key = (await prisma.artworkAsset.findUnique({ where: { id: t.referenceId } }))?.storageKey ?? null;
  if (t.referenceType === 'project') key = (await prisma.project.findUnique({ where: { id: t.referenceId } }))?.thumbnailKey ?? null;
  const obj = key ? await storage.get(key) : null;
  if (!obj) throw notFound('Reported content');
  await audit(req, 'admin.reported_content_view', t.referenceType ?? 'unknown', t.referenceId, t.organizationId, { ticket: t.number });
  res.setHeader('Content-Type', obj.contentType ?? 'application/octet-stream');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  obj.stream.pipe(res);
});

adminRouter.get('/contact-messages', async (_req, res) => {
  const rows = await prisma.contactMessage.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  res.json(rows.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })));
});

adminRouter.patch('/contact-messages/:id', async (req, res) => {
  const { handled } = parse(z.object({ handled: z.boolean() }), req.body);
  await prisma.contactMessage.update({ where: { id: parse(idParam, req.params.id) }, data: { handled } });
  res.json({ ok: true });
});

// ───────────── content, announcements, settings ─────────────
const str = (max: number) => z.string().trim().max(max);
const SETTING_SCHEMAS: { [K in SettingKey]: z.ZodTypeAny } = {
  'branding.name': str(40).min(1),
  'branding.tagline': str(120),
  'branding.supportEmail': z.string().trim().email(),
  'billing.provider': z.enum(['sandbox', 'paddle', 'paymongo']),
  'billing.graceDays': z.number().int().min(0).max(30),
  'billing.renewalNoticeDays': z.number().int().min(0).max(14),
  'uploads.allowedTypes': z.array(z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'model/gltf-binary'])).min(1),
  'uploads.maxBytes': z.number().int().min(100_000).max(config.maxUploadBytes),
  'platform.maintenance': z.object({ enabled: z.boolean(), message: str(300) }),
  'platform.registrationOpen': z.boolean(),
  'retention.deletedProjectDays': z.number().int().min(1).max(365),
  'content.hero': z.object({ headline: str(120).min(1), description: str(400), primaryCta: str(30).min(1), secondaryCta: str(30).min(1) }),
  'content.features': z.array(z.object({ title: str(60).min(1), body: str(300), bullets: z.array(str(120)).max(8) })).max(12),
  'content.faq': z.array(z.object({ q: str(200).min(1), a: str(2000).min(1) })).max(40),
  'content.testimonials': z.array(z.object({ quote: str(400).min(1), name: str(80).min(1), role: str(80), sample: z.boolean() })).max(12),
  'content.pricing': z.object({ headline: str(120).min(1), subhead: str(400), terms: str(1500) }),
  'content.support': z.object({ email: z.string().trim().email(), hours: str(120), responseTime: str(120) }),
};

adminRouter.get('/settings', async (_req, res) => {
  const values: Record<string, unknown> = {};
  for (const k of Object.keys(SETTING_DEFAULTS) as SettingKey[]) values[k] = await getSetting(k);
  res.json({
    values,
    system: {
      providers: providerStatus(),
      mail: config.mail.smtpUrl ? 'smtp' : 'outbox (development: emails are logged, not sent)',
      storage: process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local disk',
      jobs: config.jobsEnabled ? 'in-process runner' : 'external workers',
      sandbox: config.payments.sandboxEnabled,
      appUrl: config.appUrl,
    },
  });
});

adminRouter.put('/settings/:key', adminOnly, async (req, res) => {
  const key = req.params.key as SettingKey;
  const schema = SETTING_SCHEMAS[key];
  if (!schema) throw notFound('Setting');
  const value = parse(schema, req.body?.value);
  if (key === 'billing.provider' && !PROVIDERS[value as string]?.isConfigured()) throw new HttpError(400, `${value} is not configured on the server (missing credentials)`, 'provider_unconfigured');
  const before = await getSetting(key);
  await setSetting(key, value, req.userId!);
  await audit(req, key.startsWith('content.') ? 'admin.content_update' : 'admin.setting_update', 'SystemSetting', key, null, key.startsWith('content.') ? {} : { from: before, to: value });
  res.json({ key, value });
});

adminRouter.get('/announcements', async (_req, res) => {
  res.json(await prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }));
});

const annSchema = z.object({ title: str(120).min(1), body: str(1000), level: z.enum(['info', 'success', 'warning']).default('info'), active: z.boolean().default(true), startsAt: z.coerce.date().optional(), endsAt: z.coerce.date().nullable().optional() });
adminRouter.post('/announcements', adminOnly, async (req, res) => {
  const b = parse(annSchema, req.body);
  const a = await prisma.announcement.create({ data: { ...b, startsAt: b.startsAt ?? new Date(), endsAt: b.endsAt ?? null } });
  await audit(req, 'admin.announcement_create', 'Announcement', a.id, null, { title: a.title });
  res.status(201).json(a);
});
adminRouter.patch('/announcements/:id', adminOnly, async (req, res) => {
  const b = parse(annSchema.partial(), req.body);
  const a = await prisma.announcement.update({ where: { id: parse(idParam, req.params.id) }, data: b });
  await audit(req, 'admin.announcement_update', 'Announcement', a.id, null);
  res.json(a);
});
adminRouter.delete('/announcements/:id', adminOnly, async (req, res) => {
  const id = parse(idParam, req.params.id);
  await prisma.announcement.delete({ where: { id } });
  await audit(req, 'admin.announcement_delete', 'Announcement', id, null);
  res.status(204).end();
});

adminRouter.get('/emails', async (_req, res) => {
  const rows = await prisma.emailMessage.findMany({ orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, to: true, subject: true, template: true, status: true, error: true, createdAt: true, text: true } });
  res.json(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })));
});

// ───────────── audit logs ─────────────
adminRouter.get('/audit', async (req, res) => {
  const q = parse(page.extend({ action: z.string().max(60).optional(), userId: z.string().max(64).optional(), entityType: z.string().max(40).optional(), adminOnly: z.enum(['true']).optional() }).merge(range), req.query);
  const where: Prisma.AuditLogWhereInput = {
    userId: q.userId,
    entityType: q.entityType,
    createdAt: q.from || q.to ? { gte: q.from, lte: q.to } : undefined,
    action: q.adminOnly ? { startsWith: 'admin.' } : q.action ? { contains: q.action } : undefined,
  };
  const [total, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { user: { select: { name: true, email: true } }, organization: { select: { name: true } } } }),
  ]);
  res.json({ total, logs: rows.map((l) => ({ id: l.id, action: l.action, entityType: l.entityType, entityId: l.entityId, user: l.user, workspace: l.organization?.name ?? null, metadata: l.metadata, ip: l.ip, createdAt: l.createdAt.toISOString() })) });
});
