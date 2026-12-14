import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLANS,
  addMonth,
  checkDesign,
  checkExportResolution,
  checkMonthly,
  checkProjectCount,
  checkStorage,
  featureRows,
  normalizeLimits,
  resolveEffectivePlan,
  type SubscriptionState,
} from './index';

const now = new Date('2026-06-15T12:00:00Z');
const day = 86400_000;
const sub = (p: Partial<SubscriptionState>): SubscriptionState => ({ planId: 'premium', status: 'ACTIVE', currentPeriodEnd: new Date(now.getTime() + 10 * day), cancelAtPeriodEnd: false, graceUntil: null, ...p });
const free = DEFAULT_PLANS.free.limits;
const premium = DEFAULT_PLANS.premium.limits;

describe('resolveEffectivePlan', () => {
  it('is free without a subscription', () => {
    expect(resolveEffectivePlan(null, now).planId).toBe('free');
  });
  it('grants premium while the paid period runs', () => {
    expect(resolveEffectivePlan(sub({}), now)).toMatchObject({ planId: 'premium', reason: 'active' });
  });
  it('keeps access after cancellation until the period ends, then drops to free', () => {
    expect(resolveEffectivePlan(sub({ status: 'CANCELED' }), now).planId).toBe('premium');
    expect(resolveEffectivePlan(sub({ status: 'CANCELED', currentPeriodEnd: new Date(now.getTime() - day) }), now).planId).toBe('free');
  });
  it('honours the grace window after a failed renewal only', () => {
    const past = new Date(now.getTime() - day);
    expect(resolveEffectivePlan(sub({ status: 'PAST_DUE', currentPeriodEnd: past, graceUntil: new Date(now.getTime() + day) }), now).reason).toBe('grace-period');
    expect(resolveEffectivePlan(sub({ status: 'PAST_DUE', currentPeriodEnd: past, graceUntil: past }), now).planId).toBe('free');
    // An ACTIVE subscription whose period lapsed without renewal and no grace: free.
    expect(resolveEffectivePlan(sub({ currentPeriodEnd: past }), now).planId).toBe('free');
    // Cancel-at-period-end never gets grace.
    expect(resolveEffectivePlan(sub({ currentPeriodEnd: past, cancelAtPeriodEnd: true, graceUntil: new Date(now.getTime() + day) }), now).planId).toBe('free');
  });
  it('treats expired and unknown plans as free', () => {
    expect(resolveEffectivePlan(sub({ status: 'EXPIRED' }), now).planId).toBe('free');
    expect(resolveEffectivePlan(sub({ planId: 'enterprise' }), now).planId).toBe('free');
  });
});

describe('limits', () => {
  it('free allows 3 active projects', () => {
    expect(checkProjectCount(free, 2)).toBeNull();
    expect(checkProjectCount(free, 3)?.limit).toBe('projects');
    expect(checkProjectCount(premium, 499)).toBeNull();
    expect(checkProjectCount(premium, 500)?.limit).toBe('projects');
  });
  it('checks upload size before total storage', () => {
    expect(checkStorage(free, 0, 11 * 1024 * 1024)?.limit).toBe('uploadSize');
    expect(checkStorage(free, 99 * 1024 * 1024, 2 * 1024 * 1024)?.limit).toBe('storage');
    expect(checkStorage(free, 0, 1024)).toBeNull();
  });
  it('monthly counters and export resolution', () => {
    expect(checkMonthly('exports', 30, 29)).toBeNull();
    expect(checkMonthly('exports', 30, 30)?.limit).toBe('exports');
    expect(checkMonthly('uploads', null, 10_000)).toBeNull();
    expect(checkExportResolution(free, 3000)?.limit).toBe('exportResolution');
    expect(checkExportResolution(premium, 3000)).toBeNull();
  });
});

describe('checkDesign', () => {
  const base = { garmentTemplateId: 'tshirt-classic', fabricId: 'cotton-jersey', size: 'M', layers: [] as { name: string; print?: string }[] };
  it('rejects premium templates, fabrics, all-over print and custom sizing on free', () => {
    expect(checkDesign(free, { ...base, garmentTemplateId: 'hoodie-pullover' })?.limit).toBe('template');
    expect(checkDesign(free, { ...base, fabricId: 'silk' })?.limit).toBe('fabric');
    expect(checkDesign(free, { ...base, layers: [{ name: 'x', print: 'all-over' }] })?.limit).toBe('allOverPrint');
    expect(checkDesign(free, { ...base, size: 'custom' })?.limit).toBe('advancedMeasurements');
    expect(checkDesign(free, { ...base, layers: Array.from({ length: 9 }, (_, i) => ({ name: `l${i}` })) })?.limit).toBe('layers');
    expect(checkDesign(premium, { ...base, garmentTemplateId: 'hoodie-pullover', fabricId: 'silk', size: 'custom' })).toBeNull();
  });
  it('tolerates premium content already saved before a downgrade, but not more of it', () => {
    const prev = { ...base, fabricId: 'silk', size: 'custom', layers: Array.from({ length: 12 }, (_, i) => ({ name: `l${i}` })) };
    expect(checkDesign(free, { ...prev, layers: prev.layers.slice(0, 11) }, prev)).toBeNull();
    expect(checkDesign(free, { ...prev, layers: [...prev.layers, { name: 'more' }] }, prev)?.limit).toBe('layers');
  });
});

describe('helpers', () => {
  it('normalises admin-edited limits and ignores bad values', () => {
    const l = normalizeLimits('free', { maxActiveProjects: 5, storageBytes: -1, techPacks: 'yes', templates: ['a'], uploadsPerMonth: null });
    expect(l.maxActiveProjects).toBe(5);
    expect(l.storageBytes).toBe(free.storageBytes);
    expect(l.techPacks).toBe(false);
    expect(l.templates).toEqual(['a']);
    expect(l.uploadsPerMonth).toBeNull();
  });
  it('adds calendar months without overflowing short months', () => {
    expect(addMonth(new Date('2026-01-31T00:00:00Z')).toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(addMonth(new Date('2026-12-15T00:00:00Z')).toISOString()).toBe('2027-01-15T00:00:00.000Z');
  });
  it('derives comparison rows from limits', () => {
    expect(featureRows(premium).find((r) => r.key === 'techPacks')?.value).toBe('true');
    expect(featureRows(free).find((r) => r.key === 'projects')?.value).toBe('3');
  });
});
