/**
 * @loomcad/subscription-engine
 * Plan definitions, entitlement resolution and limit checks. Pure TypeScript: the API enforces these rules,
 * the web app only uses them to explain limits. Plan values live in the database (admin-editable);
 * DEFAULT_PLANS are the seed values and the fallback when the database has none.
 */

export type PlanId = 'free' | 'premium';
export const PLAN_IDS: readonly PlanId[] = ['free', 'premium'];

export interface PlanLimits {
  /** Active (non-archived, non-deleted) projects. null = unlimited, subject to `fairUseProjects`. */
  maxActiveProjects: number | null;
  /** Hard ceiling applied when maxActiveProjects is null. */
  fairUseProjects: number;
  /** Total asset storage per workspace. */
  storageBytes: number;
  /** Largest single upload. */
  maxUploadBytes: number;
  /** Artwork/asset uploads per calendar month. null = fair use only. */
  uploadsPerMonth: number | null;
  /** Design layers per garment. */
  maxLayers: number;
  /** Exports per calendar month (all formats). */
  exportsPerMonth: number;
  /** Longest edge of a rendered PNG/JPG export, px. */
  maxExportPx: number;
  /** Saved versions kept per project. */
  maxVersions: number;
  /** Garment templates usable in projects: "all" or explicit ids. */
  templates: 'all' | string[];
  /** Fabrics usable in designs: "all" or explicit ids. */
  fabrics: 'all' | string[];
  allOverPrint: boolean;
  /** Custom (non-graded) sizes and direct measurement edits. */
  advancedMeasurements: boolean;
  techPacks: boolean;
  /** SVG / DXF pattern exports. */
  patternExports: boolean;
  /** GLB / GLTF exports. */
  modelExports: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  description: string;
  priceCents: number;
  currency: 'USD';
  interval: 'month';
  limits: PlanLimits;
  /** Rows for the public comparison table: value "true" | "false" | label. */
  features: { key: string; label: string; value: string }[];
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const FREE_TEMPLATES = ['tshirt-classic', 'shorts'];
export const FREE_FABRICS = ['cotton', 'cotton-jersey', 'french-terry', 'fleece', 'polyester', 'rib-knit'];

export const DEFAULT_PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    description: 'For students, hobbyists and anyone exploring 3D apparel design.',
    priceCents: 0,
    currency: 'USD',
    interval: 'month',
    limits: {
      maxActiveProjects: 3,
      fairUseProjects: 3,
      storageBytes: 100 * MB,
      maxUploadBytes: 10 * MB,
      uploadsPerMonth: 30,
      maxLayers: 8,
      exportsPerMonth: 30,
      maxExportPx: 1600,
      maxVersions: 10,
      templates: FREE_TEMPLATES,
      fabrics: FREE_FABRICS,
      allOverPrint: false,
      advancedMeasurements: false,
      techPacks: false,
      patternExports: false,
      modelExports: false,
    },
    features: [],
  },
  premium: {
    id: 'premium',
    name: 'Premium',
    description: 'For professional designers, independent brands and small fashion businesses.',
    priceCents: 499,
    currency: 'USD',
    interval: 'month',
    limits: {
      maxActiveProjects: null,
      fairUseProjects: 500,
      storageBytes: 10 * GB,
      maxUploadBytes: 25 * MB,
      uploadsPerMonth: null,
      maxLayers: 100,
      exportsPerMonth: 1000,
      maxExportPx: 4096,
      maxVersions: 200,
      templates: 'all',
      fabrics: 'all',
      allOverPrint: true,
      advancedMeasurements: true,
      techPacks: true,
      patternExports: true,
      modelExports: true,
    },
    features: [],
  },
};

/** Comparison table rows derived from limits so the pricing page never drifts from enforcement. */
export function featureRows(limits: PlanLimits): { key: string; label: string; value: string }[] {
  const yes = (b: boolean) => (b ? 'true' : 'false');
  return [
    { key: 'projects', label: 'Active projects', value: limits.maxActiveProjects === null ? 'Unlimited*' : String(limits.maxActiveProjects) },
    { key: 'templates', label: 'Garment templates', value: limits.templates === 'all' ? 'Full library' : 'Basic' },
    { key: 'fabrics', label: 'Fabric library', value: limits.fabrics === 'all' ? 'Expanded' : 'Basic' },
    { key: 'storage', label: 'Asset storage', value: formatBytes(limits.storageBytes) },
    { key: 'uploads', label: 'Artwork uploads', value: limits.uploadsPerMonth === null ? 'Unlimited*' : `${limits.uploadsPerMonth} / month` },
    { key: 'layers', label: 'Design layers per garment', value: String(limits.maxLayers) },
    { key: 'exportRes', label: 'PNG export resolution', value: `${limits.maxExportPx} px` },
    { key: 'exports', label: 'Exports', value: `${limits.exportsPerMonth} / month` },
    { key: 'allOverPrint', label: 'All-over print', value: yes(limits.allOverPrint) },
    { key: 'advancedMeasurements', label: 'Custom sizing & advanced measurements', value: yes(limits.advancedMeasurements) },
    { key: 'techPacks', label: 'Technical pack PDF', value: yes(limits.techPacks) },
    { key: 'patternExports', label: 'Pattern export (SVG, DXF)', value: yes(limits.patternExports) },
    { key: 'modelExports', label: '3D export (GLB, GLTF)', value: yes(limits.modelExports) },
    { key: 'versions', label: 'Version history', value: `${limits.maxVersions} versions` },
  ];
}

export function formatBytes(n: number): string {
  if (n >= GB) return `${+(n / GB).toFixed(1)} GB`;
  if (n >= MB) return `${Math.round(n / MB)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

export function formatPrice(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: cents % 100 === 0 && cents > 0 ? 0 : 2 }).format(cents / 100);
}

// ───────────────────────────── Entitlement resolution ─────────────────────────────

export type SubscriptionStatus = 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'EXPIRED';

export interface SubscriptionState {
  planId: string;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  graceUntil: Date | null;
}

export interface EffectivePlan {
  planId: PlanId;
  /** Why this plan applies, for UI and support. */
  reason: 'no-subscription' | 'active' | 'grace-period' | 'paid-through-period-end' | 'expired';
  /** When paid access ends (if known and paid). */
  accessUntil: Date | null;
}

/**
 * Which plan's entitlements apply right now. Paid access is never extended beyond the paid period except
 * by an explicit grace window after a failed renewal.
 */
export function resolveEffectivePlan(sub: SubscriptionState | null, now = new Date()): EffectivePlan {
  if (!sub || sub.planId === 'free') return { planId: 'free', reason: 'no-subscription', accessUntil: null };
  const planId = (PLAN_IDS as readonly string[]).includes(sub.planId) ? (sub.planId as PlanId) : 'free';
  const end = sub.currentPeriodEnd;
  const inPeriod = !end || end.getTime() > now.getTime();
  const inGrace = !!sub.graceUntil && sub.graceUntil.getTime() > now.getTime();
  switch (sub.status) {
    case 'ACTIVE':
      if (inPeriod) return { planId, reason: 'active', accessUntil: end };
      if (!sub.cancelAtPeriodEnd && inGrace) return { planId, reason: 'grace-period', accessUntil: sub.graceUntil };
      return { planId: 'free', reason: 'expired', accessUntil: null };
    case 'PAST_DUE':
      return inGrace ? { planId, reason: 'grace-period', accessUntil: sub.graceUntil } : { planId: 'free', reason: 'expired', accessUntil: null };
    case 'CANCELED':
      return inPeriod && end ? { planId, reason: 'paid-through-period-end', accessUntil: end } : { planId: 'free', reason: 'expired', accessUntil: null };
    case 'EXPIRED':
    default:
      return { planId: 'free', reason: 'expired', accessUntil: null };
  }
}

// ───────────────────────────── Limit checks ─────────────────────────────

export type LimitKey =
  | 'projects'
  | 'storage'
  | 'uploadSize'
  | 'uploads'
  | 'layers'
  | 'exports'
  | 'exportResolution'
  | 'template'
  | 'fabric'
  | 'allOverPrint'
  | 'advancedMeasurements'
  | 'techPacks'
  | 'patternExports'
  | 'modelExports';

export interface LimitViolation {
  limit: LimitKey;
  message: string;
  current?: number;
  max?: number;
}

/** Customer-facing copy for the upgrade modal: what the limit is and what Premium unlocks. */
export const LIMIT_COPY: Record<LimitKey, { title: string; unlock: string }> = {
  projects: { title: 'Active project limit reached', unlock: 'Unlimited active projects' },
  storage: { title: 'Storage is full', unlock: '10 GB of asset storage' },
  uploadSize: { title: 'File is too large for your plan', unlock: 'Uploads up to 25 MB' },
  uploads: { title: 'Monthly upload limit reached', unlock: 'Unlimited artwork uploads' },
  layers: { title: 'Design layer limit reached', unlock: 'Up to 100 layers per garment' },
  exports: { title: 'Monthly export limit reached', unlock: 'Higher export limits' },
  exportResolution: { title: 'High-resolution export is a Premium feature', unlock: 'PNG exports up to 4096 px' },
  template: { title: 'This garment is in the full template library', unlock: 'Every garment template' },
  fabric: { title: 'This fabric is in the expanded library', unlock: 'The expanded fabric and material library' },
  allOverPrint: { title: 'All-over print is a Premium feature', unlock: 'All-over-print designs on every panel' },
  advancedMeasurements: { title: 'Custom sizing is a Premium feature', unlock: 'Custom sizes and advanced measurements' },
  techPacks: { title: 'Technical packs are a Premium feature', unlock: 'Tech pack PDF exports' },
  patternExports: { title: 'Pattern export is a Premium feature', unlock: 'SVG and DXF pattern exports' },
  modelExports: { title: '3D export is a Premium feature', unlock: 'GLB and GLTF exports' },
};

export const allows = (list: 'all' | string[], id: string) => list === 'all' || list.includes(id);

export function checkProjectCount(limits: PlanLimits, activeCount: number): LimitViolation | null {
  const max = limits.maxActiveProjects ?? limits.fairUseProjects;
  if (activeCount >= max) {
    return { limit: 'projects', current: activeCount, max, message: `Your plan allows ${max} active project${max === 1 ? '' : 's'}. Archive a project or upgrade to create more.` };
  }
  return null;
}

export function checkStorage(limits: PlanLimits, usedBytes: number, addBytes: number): LimitViolation | null {
  if (addBytes > limits.maxUploadBytes) return { limit: 'uploadSize', current: addBytes, max: limits.maxUploadBytes, message: `Files on your plan can be up to ${formatBytes(limits.maxUploadBytes)}.` };
  if (usedBytes + addBytes > limits.storageBytes) return { limit: 'storage', current: usedBytes, max: limits.storageBytes, message: `This upload would exceed your ${formatBytes(limits.storageBytes)} storage.` };
  return null;
}

export function checkMonthly(limit: 'uploads' | 'exports', max: number | null, used: number, add = 1): LimitViolation | null {
  if (max !== null && used + add > max) return { limit, current: used, max, message: `You have used ${used} of ${max} ${limit} this month.` };
  return null;
}

export function checkFeature(limits: PlanLimits, feature: 'allOverPrint' | 'advancedMeasurements' | 'techPacks' | 'patternExports' | 'modelExports'): LimitViolation | null {
  return limits[feature] ? null : { limit: feature, message: LIMIT_COPY[feature].title };
}

export function checkExportResolution(limits: PlanLimits, longEdgePx: number): LimitViolation | null {
  return longEdgePx > limits.maxExportPx ? { limit: 'exportResolution', current: longEdgePx, max: limits.maxExportPx, message: `Your plan exports up to ${limits.maxExportPx} px.` } : null;
}

/** Minimal shape of a design document needed to validate it against a plan. */
export interface DesignForCheck {
  garmentTemplateId: string;
  fabricId: string;
  size: string;
  layers: { name: string; print?: string }[];
}

export const ALL_OVER_PREFIX = 'Pattern print · ';
export const isAllOverLayer = (l: { name: string; print?: string }) => l.print === 'all-over' || l.name.startsWith(ALL_OVER_PREFIX);

/**
 * Validate a design against plan rules. `previous` is the stored design: anything already present there is
 * tolerated, so a downgraded customer can keep editing an existing project without first removing Premium
 * content, but cannot add more of it.
 */
export function checkDesign(limits: PlanLimits, doc: DesignForCheck, previous?: DesignForCheck | null): LimitViolation | null {
  const prev = previous ?? null;
  if (!allows(limits.templates, doc.garmentTemplateId) && prev?.garmentTemplateId !== doc.garmentTemplateId) {
    return { limit: 'template', message: LIMIT_COPY.template.title };
  }
  if (!allows(limits.fabrics, doc.fabricId) && prev?.fabricId !== doc.fabricId) return { limit: 'fabric', message: LIMIT_COPY.fabric.title };
  const prevLayers = prev?.layers.length ?? 0;
  if (doc.layers.length > limits.maxLayers && doc.layers.length > prevLayers) {
    return { limit: 'layers', current: doc.layers.length, max: limits.maxLayers, message: `Your plan allows ${limits.maxLayers} layers per garment.` };
  }
  const aop = doc.layers.filter(isAllOverLayer).length;
  if (!limits.allOverPrint && aop > 0 && aop > (prev?.layers.filter(isAllOverLayer).length ?? 0)) return { limit: 'allOverPrint', message: LIMIT_COPY.allOverPrint.title };
  if (!limits.advancedMeasurements && doc.size === 'custom' && prev?.size !== 'custom') return { limit: 'advancedMeasurements', message: LIMIT_COPY.advancedMeasurements.title };
  return null;
}

/** Normalise a limits object loaded from JSON (admin edits) against the defaults for that plan. */
export function normalizeLimits(planId: PlanId, raw: unknown): PlanLimits {
  const base = DEFAULT_PLANS[planId].limits;
  if (!raw || typeof raw !== 'object') return { ...base };
  const r = raw as Record<string, unknown>;
  const out: PlanLimits = { ...base };
  for (const k of Object.keys(base) as (keyof PlanLimits)[]) {
    const v = r[k];
    const d = base[k];
    if (k === 'templates' || k === 'fabrics') {
      if (v === 'all' || (Array.isArray(v) && v.every((x) => typeof x === 'string'))) (out as unknown as Record<string, unknown>)[k] = v;
    } else if (k === 'maxActiveProjects' || k === 'uploadsPerMonth') {
      if (v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0)) (out as unknown as Record<string, unknown>)[k] = v;
    } else if (typeof d === 'boolean') {
      if (typeof v === 'boolean') (out as unknown as Record<string, unknown>)[k] = v;
    } else if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      (out as unknown as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

/** Calendar-month usage period key, UTC. */
export function usagePeriod(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Add one billing interval (calendar month, clamped to month length). */
export function addMonth(d: Date): Date {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + 1);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}
