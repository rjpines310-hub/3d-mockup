/**
 * @loomcad/measurement-engine
 * Garment-specific parametric measurement schemas, size grading, unit conversion,
 * dependency validation and body → finished-garment conversion (wearing ease).
 */
import {
  SIZE_CODES,
  type FitProfile,
  type MeasurementDefinition,
  type MeasurementIssue,
  type MeasurementValues,
  type SizeCode,
  type Unit,
} from '@loomcad/shared-types';

export * from './schemas';
import { MEASUREMENT_SCHEMAS, type MeasurementSchema } from './schemas';

// ───────────────────────────── units ─────────────────────────────

export const CM_PER_INCH = 2.54;

export function toUnit(cm: number, unit: Unit): number {
  return unit === 'cm' ? cm : cm / CM_PER_INCH;
}

export function fromUnit(value: number, unit: Unit): number {
  return unit === 'cm' ? value : value * CM_PER_INCH;
}

export function formatLength(cm: number, unit: Unit, digits = unit === 'cm' ? 1 : 2): string {
  const v = toUnit(cm, unit);
  return `${Number(v.toFixed(digits))} ${unit}`;
}

// ───────────────────────────── grading ─────────────────────────────

export function getSchema(garmentTemplateId: string): MeasurementSchema {
  const schema = MEASUREMENT_SCHEMAS[garmentTemplateId];
  if (!schema) throw new Error(`No measurement schema for garment template "${garmentTemplateId}"`);
  return schema;
}

/** Number of grade steps between the fit's base size and `size`. */
export function sizeSteps(baseSize: SizeCode, size: SizeCode): number {
  return SIZE_CODES.indexOf(size) - SIZE_CODES.indexOf(baseSize);
}

/**
 * Grade a full measurement set for a size. Grading is linear per step from the base size,
 * with an optional larger increment for sizes beyond the "break" size (plus-size grading).
 */
export function gradeMeasurements(garmentTemplateId: string, fit: FitProfile, size: SizeCode): MeasurementValues {
  const schema = getSchema(garmentTemplateId);
  const base = schema.baseSizes[fit];
  const steps = sizeSteps(schema.baseSize, size);
  const breakSteps = sizeSteps(schema.baseSize, schema.gradeBreakSize);
  const out: MeasurementValues = {};
  for (const def of schema.definitions) {
    const b = base[def.key];
    if (b === undefined) throw new Error(`Base size for ${fit} missing "${def.key}"`);
    const regular = Math.min(steps, breakSteps);
    const beyond = Math.max(0, steps - breakSteps);
    const mult = schema.gradeBreakMultiplier[def.key] ?? 1;
    const v = b + def.gradeStep * regular + def.gradeStep * mult * beyond;
    out[def.key] = round1(clamp(v, def.min, def.max));
  }
  return out;
}

/** Full size chart: size → measurements. */
export function buildSizeChart(garmentTemplateId: string, fit: FitProfile): Record<SizeCode, MeasurementValues> {
  const chart = {} as Record<SizeCode, MeasurementValues>;
  for (const s of SIZE_CODES) chart[s] = gradeMeasurements(garmentTemplateId, fit, s);
  return chart;
}

// ───────────────────────────── validation ─────────────────────────────

export function validateMeasurements(garmentTemplateId: string, values: MeasurementValues): MeasurementIssue[] {
  const schema = getSchema(garmentTemplateId);
  const issues: MeasurementIssue[] = [];
  for (const def of schema.definitions) {
    const v = values[def.key];
    if (v === undefined || !Number.isFinite(v)) {
      issues.push({ key: def.key, severity: 'error', message: `${def.label} is required` });
      continue;
    }
    if (v < def.min || v > def.max) {
      issues.push({ key: def.key, severity: 'error', message: `${def.label} must be between ${def.min} and ${def.max} cm` });
    }
  }
  for (const rule of schema.rules) {
    const issue = rule(values);
    if (issue) issues.push(issue);
  }
  return issues;
}

/**
 * Apply a single measurement edit and resolve dependent measurements.
 * Dependencies are declared per schema (e.g. hem width follows chest width when it was equal).
 */
export function applyMeasurementChange(
  garmentTemplateId: string,
  values: MeasurementValues,
  key: string,
  newValue: number,
): MeasurementValues {
  const schema = getSchema(garmentTemplateId);
  const def = schema.definitions.find((d) => d.key === key);
  if (!def) throw new Error(`Unknown measurement "${key}"`);
  const next: MeasurementValues = { ...values, [key]: round1(clamp(newValue, def.min, def.max)) };
  for (const dep of schema.dependencies) {
    if (dep.source !== key) continue;
    const prevSource = values[key]!;
    const prevTarget = values[dep.target]!;
    const updated = dep.update(prevSource, next[key]!, prevTarget, next);
    if (updated !== null) {
      const tdef = schema.definitions.find((d) => d.key === dep.target)!;
      next[dep.target] = round1(clamp(updated, tdef.min, tdef.max));
    }
  }
  return next;
}

// ───────────────────────────── body measurements & ease ─────────────────────────────

export interface BodyMeasurements {
  /** Full circumferences, cm. */
  chest: number;
  waist: number;
  hip: number;
  /** Straight measurements, cm. */
  shoulderWidth: number;
  armLength: number;
  neckCircumference: number;
  backLength: number; // nape to waist
  height: number;
  inseam: number;
  thigh: number;
}

export type EaseProfile = 'compression' | 'slim' | 'regular' | 'relaxed' | 'oversized';

/** Total circumferential wearing ease (cm) applied to chest by profile. */
export const CHEST_EASE: Record<EaseProfile, number> = {
  compression: -6,
  slim: 6,
  regular: 12,
  relaxed: 18,
  oversized: 28,
};

/**
 * Derive finished T-shirt measurements from a body profile and an ease profile.
 * Shape is never inferred from a clothing size: everything comes from the explicit body measurements.
 */
export function tshirtFromBody(body: BodyMeasurements, ease: EaseProfile, fit: FitProfile): MeasurementValues {
  const e = CHEST_EASE[ease];
  const looseness = (e + 6) / 34; // 0 (compression) .. 1 (oversized)
  const chestWidth = (body.chest + e) / 2;
  const waistWidth = Math.max((body.waist + e * 0.9) / 2, chestWidth * (fit === 'womens' ? 0.84 : 0.9));
  const hemWidth = Math.max((body.hip + e * 0.8) / 2, waistWidth);
  const shoulderWidth = body.shoulderWidth + e * 0.15;
  const base = gradeMeasurements('tshirt-classic', fit, 'M');
  return {
    ...base,
    chestWidth: round1(chestWidth),
    waistWidth: round1(waistWidth),
    hemWidth: round1(hemWidth),
    shoulderWidth: round1(shoulderWidth),
    bodyLength: round1(body.backLength + 26 + looseness * 6),
    sleeveWidth: round1(chestWidth * 0.39),
    sleeveOpening: round1(chestWidth * 0.32),
    armholeDepth: round1(18 + chestWidth * 0.08 + looseness * 3),
    neckWidth: round1(body.neckCircumference / Math.PI + 5),
  };
}

/** Fit evaluation: positive = ease (garment larger than body), negative = tension. */
export function evaluateFit(garment: MeasurementValues, body: BodyMeasurements): Array<{ area: string; easeCm: number; verdict: 'tight' | 'fitted' | 'comfortable' | 'loose' }> {
  const areas: Array<[string, number, number]> = [
    ['Chest', (garment.chestWidth ?? 0) * 2, body.chest],
    ['Waist', (garment.waistWidth ?? 0) * 2, body.waist],
    ['Hip / hem', (garment.hemWidth ?? 0) * 2, body.hip],
    ['Shoulder', garment.shoulderWidth ?? 0, body.shoulderWidth],
  ];
  return areas.map(([area, g, b]) => {
    const easeCm = round1(g - b);
    const verdict = easeCm < 0 ? 'tight' : easeCm < 6 ? 'fitted' : easeCm < 18 ? 'comfortable' : 'loose';
    return { area, easeCm, verdict };
  });
}

export function definitionsByGroup(defs: MeasurementDefinition[]): Record<string, MeasurementDefinition[]> {
  const out: Record<string, MeasurementDefinition[]> = {};
  for (const d of defs) (out[d.group] ??= []).push(d);
  return out;
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
function round1(v: number) {
  return Math.round(v * 10) / 10;
}

/**
 * Apply a silhouette to graded measurements. Boxy (streetwear / heavyweight blanks): wider, straight
 * body, dropped shoulders, deeper armholes and wider, longer sleeves. Regular returns `m` unchanged.
 */
export function applyCut(m: MeasurementValues, cut: 'regular' | 'boxy' | 'oversized' | undefined): MeasurementValues {
  // Cuts reshape tops only (bottoms carry no chest).
  if (m.chestWidth === undefined) return m;
  const v = (k: string, d: number) => m[k] ?? d;
  if (cut === 'oversized') {
    // Heavyweight oversized tee: long wide body, shoulder seam well down the arm, elbow-length wide sleeves.
    const chest = round1(v('chestWidth', 52) + 10);
    return {
      ...m,
      chestWidth: chest,
      waistWidth: chest,
      hemWidth: round1(chest + 1),
      shoulderWidth: round1(chest + 1),
      bodyLength: round1(v('bodyLength', 71) + 4),
      armholeDepth: round1(v('armholeDepth', 22.5) + 6),
      sleeveLength: round1(v('sleeveLength', 20) + 10),
      sleeveWidth: round1(v('sleeveWidth', 20) + 6),
      sleeveOpening: round1(v('sleeveOpening', 16.5) + 6),
      neckWidth: round1(v('neckWidth', 18) + 1),
      collarHeight: round1(Math.max(v('collarHeight', 2), 2.6)),
    };
  }
  if (cut !== 'boxy') return m;
  const chest = round1(v('chestWidth', 52) + 8);
  return {
    ...m,
    chestWidth: chest,
    waistWidth: chest,
    hemWidth: chest,
    shoulderWidth: round1(chest - 2),
    bodyLength: round1(v('bodyLength', 71) - 1),
    armholeDepth: round1(v('armholeDepth', 22.5) + 3.5),
    sleeveLength: round1(v('sleeveLength', 20) + 4),
    sleeveWidth: round1(v('sleeveWidth', 20) + 5),
    sleeveOpening: round1(v('sleeveOpening', 16.5) + 5.5),
    neckWidth: round1(v('neckWidth', 18) + 1),
  };
}
