import { prisma, type Prisma } from '@loomcad/database';
import {
  DEFAULT_PLANS,
  LIMIT_COPY,
  PLAN_IDS,
  checkMonthly,
  checkProjectCount,
  checkStorage,
  featureRows,
  normalizeLimits,
  resolveEffectivePlan,
  usagePeriod,
  type EffectivePlan,
  type LimitViolation,
  type PlanId,
  type PlanLimits,
} from '@loomcad/subscription-engine';
import { HttpError } from '../lib/http';

/**
 * Central entitlement service: the only place the API decides what a workspace may do.
 * Plans are read from SubscriptionPlan (admin-editable) with the engine defaults as fallback.
 */
export interface PlanRecord {
  id: PlanId;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  interval: string;
  active: boolean;
  limits: PlanLimits;
  features: { key: string; label: string; value: string }[];
}

let planCache: { at: number; plans: Record<PlanId, PlanRecord> } | null = null;
let plansEnsured = false;

/** Create the Free and Premium plan rows from the engine defaults if they are missing (fresh databases). */
export async function ensurePlans() {
  if (plansEnsured) return;
  for (const id of PLAN_IDS) {
    const d = DEFAULT_PLANS[id];
    await prisma.subscriptionPlan.upsert({
      where: { id },
      create: { id, name: d.name, description: d.description, priceCents: d.priceCents, currency: d.currency, interval: d.interval, limits: d.limits as unknown as Prisma.InputJsonValue, sortOrder: id === 'free' ? 0 : 1 },
      update: {},
    });
  }
  plansEnsured = true;
}

export async function getPlans(): Promise<Record<PlanId, PlanRecord>> {
  if (planCache && Date.now() - planCache.at < 10_000) return planCache.plans;
  await ensurePlans();
  const rows = await prisma.subscriptionPlan.findMany({ include: { features: { orderBy: { sortOrder: 'asc' } } } });
  const plans = {} as Record<PlanId, PlanRecord>;
  for (const id of PLAN_IDS) {
    const r = rows.find((x) => x.id === id);
    const d = DEFAULT_PLANS[id];
    const limits = normalizeLimits(id, r?.limits);
    plans[id] = {
      id,
      name: r?.name ?? d.name,
      description: r?.description ?? d.description,
      priceCents: r?.priceCents ?? d.priceCents,
      currency: r?.currency ?? d.currency,
      interval: r?.interval ?? d.interval,
      active: r?.active ?? true,
      limits,
      features: r?.features.length ? r.features.map((f) => ({ key: f.key, label: f.label, value: f.value })) : featureRows(limits),
    };
  }
  planCache = { at: Date.now(), plans };
  return plans;
}

export function invalidatePlans() {
  planCache = null;
}

export interface OrgEntitlements {
  organizationId: string;
  effective: EffectivePlan;
  plan: PlanRecord;
  limits: PlanLimits;
}

export async function getEntitlements(organizationId: string, db: Prisma.TransactionClient = prisma): Promise<OrgEntitlements> {
  const sub = await db.subscription.findUnique({ where: { organizationId } });
  const effective = resolveEffectivePlan(sub ? { planId: sub.planId, status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, graceUntil: sub.graceUntil } : null);
  const plans = await getPlans();
  const plan = plans[effective.planId];
  return { organizationId, effective, plan, limits: plan.limits };
}

/** Throw the uniform 402 the web app turns into the upgrade modal. */
export function limitError(v: LimitViolation, planId: PlanId): HttpError {
  return new HttpError(402, v.message, 'plan_limit', { ...v, planId, title: LIMIT_COPY[v.limit].title, unlock: LIMIT_COPY[v.limit].unlock });
}

export function enforce(v: LimitViolation | null, ent: OrgEntitlements) {
  if (v) throw limitError(v, ent.effective.planId);
}

// ───────────── usage ─────────────

export const activeProjectWhere = (organizationId: string): Prisma.ProjectWhereInput => ({ organizationId, deletedAt: null, status: { not: 'ARCHIVED' } });

export async function storageUsed(organizationId: string, db: Prisma.TransactionClient = prisma): Promise<number> {
  const r = await db.artworkAsset.aggregate({ where: { organizationId, deletedAt: null }, _sum: { sizeBytes: true } });
  const exportsBytes = await db.exportJob.aggregate({ where: { project: { organizationId }, status: 'SUCCEEDED' }, _sum: { sizeBytes: true } });
  return (r._sum.sizeBytes ?? 0) + (exportsBytes._sum.sizeBytes ?? 0);
}

export async function monthlyUsage(organizationId: string, metric: 'uploads' | 'exports', period = usagePeriod()): Promise<number> {
  const r = await prisma.usageRecord.findUnique({ where: { organizationId_metric_period: { organizationId, metric, period } } });
  return r?.quantity ?? 0;
}

export async function recordUsage(organizationId: string, metric: 'uploads' | 'exports', quantity = 1) {
  const period = usagePeriod();
  await prisma.usageRecord.upsert({
    where: { organizationId_metric_period: { organizationId, metric, period } },
    create: { organizationId, metric, period, quantity },
    update: { quantity: { increment: quantity } },
  });
}

export async function assertCanCreateProject(organizationId: string) {
  const ent = await getEntitlements(organizationId);
  const n = await prisma.project.count({ where: activeProjectWhere(organizationId) });
  enforce(checkProjectCount(ent.limits, n), ent);
  return ent;
}

export async function assertCanUpload(organizationId: string, bytes: number) {
  const ent = await getEntitlements(organizationId);
  enforce(checkStorage(ent.limits, await storageUsed(organizationId), bytes), ent);
  enforce(checkMonthly('uploads', ent.limits.uploadsPerMonth, await monthlyUsage(organizationId, 'uploads')), ent);
  return ent;
}

export async function assertCanExport(organizationId: string) {
  const ent = await getEntitlements(organizationId);
  enforce(checkMonthly('exports', ent.limits.exportsPerMonth, await monthlyUsage(organizationId, 'exports')), ent);
  return ent;
}

/** Usage summary for dashboards and the billing page. */
export async function usageSummary(organizationId: string) {
  const ent = await getEntitlements(organizationId);
  const [projects, storage, uploads, exportsUsed, totalProjects] = await Promise.all([
    prisma.project.count({ where: activeProjectWhere(organizationId) }),
    storageUsed(organizationId),
    monthlyUsage(organizationId, 'uploads'),
    monthlyUsage(organizationId, 'exports'),
    prisma.project.count({ where: { organizationId, deletedAt: null } }),
  ]);
  const l = ent.limits;
  return {
    planId: ent.effective.planId,
    planName: ent.plan.name,
    reason: ent.effective.reason,
    accessUntil: ent.effective.accessUntil?.toISOString() ?? null,
    limits: l,
    usage: {
      activeProjects: { used: projects, max: l.maxActiveProjects ?? l.fairUseProjects, unlimited: l.maxActiveProjects === null },
      totalProjects,
      storageBytes: { used: storage, max: l.storageBytes },
      uploads: { used: uploads, max: l.uploadsPerMonth, unlimited: l.uploadsPerMonth === null },
      exports: { used: exportsUsed, max: l.exportsPerMonth },
      period: usagePeriod(),
    },
  };
}
