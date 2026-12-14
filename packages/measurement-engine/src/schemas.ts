import type { FitProfile, MeasurementDefinition, MeasurementIssue, MeasurementValues, SizeCode } from '@loomcad/shared-types';

export interface MeasurementDependency {
  source: string;
  target: string;
  /** Return new target value, or null to leave it unchanged. */
  update: (prevSource: number, nextSource: number, prevTarget: number, next: MeasurementValues) => number | null;
}

export interface MeasurementSchema {
  garmentTemplateId: string;
  definitions: MeasurementDefinition[];
  baseSize: SizeCode;
  /** Sizes beyond this use `gradeBreakMultiplier` (plus-size grading). */
  gradeBreakSize: SizeCode;
  gradeBreakMultiplier: Record<string, number>;
  baseSizes: Record<FitProfile, MeasurementValues>;
  rules: Array<(v: MeasurementValues) => MeasurementIssue | null>;
  dependencies: MeasurementDependency[];
  /** Seam allowances (cm) per seam type, used by the pattern engine. */
  seamAllowances: Record<string, number>;
}

const def = (
  key: string,
  label: string,
  group: string,
  min: number,
  max: number,
  gradeStep: number,
  description: string,
  kind: MeasurementDefinition['kind'] = 'finished',
): MeasurementDefinition => ({ key, label, group, min, max, gradeStep, description, kind });

/** Keep a dependent measurement in proportion with its source. */
const proportional = (source: string, target: string): MeasurementDependency => ({
  source,
  target,
  update: (ps, ns, pt) => (ps > 0 ? pt * (ns / ps) : null),
});

/** Move a dependent measurement by the same delta, only if it was equal (linked) before. */
const linkedIfEqual = (source: string, target: string): MeasurementDependency => ({
  source,
  target,
  update: (ps, ns, pt) => (Math.abs(ps - pt) < 0.05 ? ns : null),
});

const rule = (key: string, severity: 'error' | 'warning', test: (v: MeasurementValues) => boolean, message: string) =>
  (v: MeasurementValues): MeasurementIssue | null => (test(v) ? null : { key, severity, message });

const n = (v: MeasurementValues, k: string) => v[k] ?? 0;

// ───────────────────────────── T-shirt ─────────────────────────────

const TSHIRT_DEFS: MeasurementDefinition[] = [
  def('chestWidth', 'Chest width', 'Body', 36, 90, 2.5, 'Half chest, measured flat 2.5 cm below the armhole (pit to pit).'),
  def('waistWidth', 'Waist width', 'Body', 34, 90, 2.5, 'Half waist, measured flat at the narrowest point.'),
  def('hemWidth', 'Bottom hem width', 'Body', 34, 95, 2.5, 'Half hem, measured flat along the bottom edge.'),
  def('bodyLength', 'Body length', 'Body', 45, 100, 2, 'From high point shoulder (HPS) to hem.'),
  def('shoulderWidth', 'Shoulder width', 'Shoulder & armhole', 30, 70, 1.5, 'Shoulder point to shoulder point, straight across the back.'),
  def('armholeDepth', 'Armhole depth', 'Shoulder & armhole', 15, 34, 1, 'Vertical distance from HPS to the underarm point.'),
  def('sleeveLength', 'Sleeve length', 'Sleeve', 8, 70, 1, 'From shoulder point to sleeve hem along the top of the sleeve.'),
  def('sleeveWidth', 'Sleeve width', 'Sleeve', 12, 35, 1, 'Half bicep, measured flat 2.5 cm below the underarm.'),
  def('sleeveOpening', 'Sleeve opening', 'Sleeve', 9, 30, 0.8, 'Half sleeve opening, measured flat at the hem.'),
  def('neckWidth', 'Neck width', 'Neck', 13, 26, 0.5, 'Seam to seam across the neck opening.'),
  def('neckDepth', 'Front neck depth', 'Neck', 5, 20, 0.3, 'From HPS line down to the centre-front neck seam.'),
  def('backNeckDepth', 'Back neck depth', 'Neck', 1, 6, 0.1, 'From HPS line down to the centre-back neck seam.'),
  def('collarHeight', 'Collar height', 'Neck', 1, 5, 0, 'Finished height of the neck rib.'),
];

const TSHIRT_MENS: MeasurementValues = {
  chestWidth: 53, waistWidth: 51.5, hemWidth: 52.5, bodyLength: 73, shoulderWidth: 46, armholeDepth: 23,
  sleeveLength: 21, sleeveWidth: 20.5, sleeveOpening: 17, neckWidth: 18, neckDepth: 9.5, backNeckDepth: 2, collarHeight: 2,
};
const TSHIRT_WOMENS: MeasurementValues = {
  chestWidth: 46, waistWidth: 41.5, hemWidth: 46, bodyLength: 64, shoulderWidth: 38, armholeDepth: 19.5,
  sleeveLength: 15, sleeveWidth: 17, sleeveOpening: 15, neckWidth: 17, neckDepth: 10, backNeckDepth: 2, collarHeight: 1.8,
};
const TSHIRT_UNISEX: MeasurementValues = {
  chestWidth: 52, waistWidth: 51, hemWidth: 52, bodyLength: 71, shoulderWidth: 45, armholeDepth: 22.5,
  sleeveLength: 20, sleeveWidth: 20, sleeveOpening: 16.5, neckWidth: 18, neckDepth: 9.5, backNeckDepth: 2, collarHeight: 2,
};

const TSHIRT_RULES = [
  rule('shoulderWidth', 'error', (v) => n(v, 'shoulderWidth') < n(v, 'chestWidth') * 2 * 0.5 + 12 && n(v, 'shoulderWidth') > n(v, 'neckWidth') + 10,
    'Shoulder width must exceed neck width + 10 cm and stay plausible relative to chest.'),
  rule('neckWidth', 'error', (v) => n(v, 'neckWidth') < n(v, 'shoulderWidth') - 10, 'Neck width must leave at least 5 cm of shoulder on each side.'),
  rule('sleeveOpening', 'error', (v) => n(v, 'sleeveOpening') <= n(v, 'sleeveWidth'), 'Sleeve opening cannot exceed sleeve width.'),
  rule('armholeDepth', 'error', (v) => n(v, 'armholeDepth') < n(v, 'bodyLength') * 0.55, 'Armhole depth must be less than 55% of body length.'),
  rule('neckDepth', 'error', (v) => n(v, 'neckDepth') < n(v, 'armholeDepth') - 4, 'Front neck depth must sit at least 4 cm above the underarm.'),
  rule('sleeveWidth', 'warning', (v) => n(v, 'sleeveWidth') * 2 >= n(v, 'armholeDepth') * 1.55,
    'Bicep is narrow for this armhole; the sleeve cap may not ease into the armhole.'),
  rule('waistWidth', 'warning', (v) => n(v, 'waistWidth') >= n(v, 'chestWidth') * 0.75, 'Waist suppression above 25% is unusual for a knit T-shirt.'),
];

const TSHIRT_DEPS: MeasurementDependency[] = [
  linkedIfEqual('chestWidth', 'hemWidth'),
  proportional('chestWidth', 'waistWidth'),
  proportional('sleeveWidth', 'sleeveOpening'),
];

// ───────────────────────────── Hoodie ─────────────────────────────

const HOODIE_DEFS: MeasurementDefinition[] = [
  ...TSHIRT_DEFS.filter((d) => !['collarHeight', 'backNeckDepth'].includes(d.key)).map((d) => (d.key === 'sleeveLength' ? { ...d, min: 40, max: 85 } : d)),
  def('hoodHeight', 'Hood height', 'Hood', 30, 45, 0.5, 'From neck seam to the top of the hood.'),
  def('hoodWidth', 'Hood width', 'Hood', 20, 32, 0.5, 'Half hood, measured flat at the widest point.'),
  def('hoodOpening', 'Hood opening', 'Hood', 50, 75, 1, 'Length of the face opening edge.'),
  def('drawstringLength', 'Drawstring length', 'Hood', 100, 170, 2, 'Total cord length.', 'construction'),
  def('pocketWidth', 'Pocket width', 'Pocket', 20, 40, 1, 'Kangaroo pocket width at the top.'),
  def('pocketHeight', 'Pocket height', 'Pocket', 14, 26, 0.5, 'Kangaroo pocket height.'),
  def('cuffWidth', 'Cuff width', 'Ribbing', 6, 14, 0.3, 'Half cuff, measured flat (relaxed).'),
  def('ribbingHeight', 'Ribbing height', 'Ribbing', 3, 10, 0, 'Height of hem and cuff ribbing.'),
];

const hoodieFrom = (t: MeasurementValues, extra: MeasurementValues): MeasurementValues => {
  const { collarHeight: _c, backNeckDepth: _b, ...rest } = t;
  return { ...rest, ...extra };
};

// ───────────────────────────── Pants ─────────────────────────────

const PANTS_DEFS: MeasurementDefinition[] = [
  def('waist', 'Waist', 'Waist & hip', 28, 80, 2.5, 'Half waist, measured flat along the waistband top.'),
  def('hip', 'Hip', 'Waist & hip', 35, 90, 2.5, 'Half hip, measured flat 18 cm below the waistband.'),
  def('rise', 'Front rise', 'Rise', 18, 40, 0.6, 'Crotch seam to top of waistband, front.'),
  def('thigh', 'Thigh', 'Leg', 20, 50, 1.3, 'Half thigh, measured flat 2.5 cm below the crotch.'),
  def('knee', 'Knee', 'Leg', 15, 35, 0.8, 'Half knee, measured flat at inseam midpoint.'),
  def('legOpening', 'Leg opening', 'Leg', 12, 30, 0.6, 'Half leg opening, measured flat.'),
  def('inseam', 'Inseam', 'Leg', 50, 95, 0, 'Crotch to hem along the inside leg.'),
  def('outseam', 'Outseam', 'Leg', 70, 125, 0.6, 'Waistband top to hem along the side seam.'),
  def('waistbandHeight', 'Waistband height', 'Waist & hip', 2, 8, 0, 'Finished waistband height.'),
];

const PANTS_RULES = [
  rule('hip', 'error', (v) => n(v, 'hip') >= n(v, 'waist'), 'Hip must be at least the waist measurement.'),
  rule('outseam', 'error', (v) => Math.abs(n(v, 'outseam') - (n(v, 'inseam') + n(v, 'rise'))) < 8, 'Outseam should be roughly inseam + rise.'),
  rule('knee', 'error', (v) => n(v, 'knee') <= n(v, 'thigh'), 'Knee cannot exceed thigh.'),
];

const SHORTS_DEFS: MeasurementDefinition[] = [
  ...PANTS_DEFS.filter((d) => !['knee', 'inseam', 'outseam', 'legOpening'].includes(d.key)),
  def('legOpening', 'Leg opening', 'Leg', 20, 42, 0.8, 'Half leg opening, measured flat.'),
  def('inseam', 'Inseam', 'Leg', 5, 35, 0, 'Crotch to hem along the inside leg.'),
  def('outseam', 'Outseam', 'Leg', 28, 65, 0.6, 'Waistband top to hem along the side seam.'),
];

const SHORTS_RULES = [PANTS_RULES[0]!, PANTS_RULES[1]!, rule('legOpening', 'warning', (v) => n(v, 'legOpening') <= n(v, 'thigh') + 2, 'Leg opening is wider than the thigh.')];

export const MEASUREMENT_SCHEMAS: Record<string, MeasurementSchema> = {
  'tshirt-classic': {
    garmentTemplateId: 'tshirt-classic',
    definitions: TSHIRT_DEFS,
    baseSize: 'M',
    gradeBreakSize: 'XL',
    gradeBreakMultiplier: { chestWidth: 1.2, waistWidth: 1.3, hemWidth: 1.3, sleeveWidth: 1.2, sleeveOpening: 1.15 },
    baseSizes: { mens: TSHIRT_MENS, womens: TSHIRT_WOMENS, unisex: TSHIRT_UNISEX },
    rules: TSHIRT_RULES,
    dependencies: TSHIRT_DEPS,
    seamAllowances: { side: 1, shoulder: 1, armhole: 1, neck: 0.8, hem: 2.5, sleeveHem: 2.5 },
  },
  'hoodie-pullover': {
    garmentTemplateId: 'hoodie-pullover',
    definitions: HOODIE_DEFS,
    baseSize: 'M',
    gradeBreakSize: 'XL',
    gradeBreakMultiplier: { chestWidth: 1.2 },
    baseSizes: {
      mens: hoodieFrom({ ...TSHIRT_MENS, chestWidth: 58, waistWidth: 56, hemWidth: 50, bodyLength: 70, sleeveLength: 64, sleeveWidth: 22, sleeveOpening: 11, armholeDepth: 25 },
        { hoodHeight: 36, hoodWidth: 25, hoodOpening: 62, drawstringLength: 140, pocketWidth: 30, pocketHeight: 19, cuffWidth: 9, ribbingHeight: 6 }),
      womens: hoodieFrom({ ...TSHIRT_WOMENS, chestWidth: 52, waistWidth: 50, hemWidth: 45, bodyLength: 62, sleeveLength: 60, sleeveWidth: 19, sleeveOpening: 9.5, armholeDepth: 22 },
        { hoodHeight: 34, hoodWidth: 23.5, hoodOpening: 58, drawstringLength: 130, pocketWidth: 27, pocketHeight: 17, cuffWidth: 8, ribbingHeight: 5.5 }),
      unisex: hoodieFrom({ ...TSHIRT_UNISEX, chestWidth: 57, waistWidth: 55, hemWidth: 49, bodyLength: 69, sleeveLength: 63, sleeveWidth: 21.5, sleeveOpening: 10.5, armholeDepth: 24.5 },
        { hoodHeight: 35.5, hoodWidth: 24.5, hoodOpening: 61, drawstringLength: 140, pocketWidth: 29, pocketHeight: 18.5, cuffWidth: 8.5, ribbingHeight: 6 }),
    },
    rules: TSHIRT_RULES.filter((_, i) => i !== 4),
    dependencies: [proportional('chestWidth', 'waistWidth'), proportional('chestWidth', 'pocketWidth')],
    seamAllowances: { side: 1, shoulder: 1, armhole: 1, neck: 1, hem: 1, sleeveHem: 1, hood: 1 },
  },
  'pants-trouser': {
    garmentTemplateId: 'pants-trouser',
    definitions: PANTS_DEFS,
    baseSize: 'M',
    gradeBreakSize: 'XL',
    gradeBreakMultiplier: { waist: 1.2, hip: 1.2 },
    baseSizes: {
      mens: { waist: 42, hip: 53, rise: 27, thigh: 33, knee: 23, legOpening: 19, inseam: 81, outseam: 107, waistbandHeight: 4 },
      womens: { waist: 37, hip: 50, rise: 25, thigh: 30, knee: 21, legOpening: 17.5, inseam: 78, outseam: 102, waistbandHeight: 4 },
      unisex: { waist: 40, hip: 52, rise: 26.5, thigh: 32, knee: 22.5, legOpening: 18.5, inseam: 80, outseam: 105.5, waistbandHeight: 4 },
    },
    rules: PANTS_RULES,
    dependencies: [
      { source: 'inseam', target: 'outseam', update: (ps, ns, pt) => pt + (ns - ps) },
      { source: 'rise', target: 'outseam', update: (ps, ns, pt) => pt + (ns - ps) },
    ],
    seamAllowances: { side: 1.5, inseam: 1.5, crotch: 1, waist: 1, hem: 3 },
  },
  shorts: {
    garmentTemplateId: 'shorts',
    definitions: SHORTS_DEFS,
    baseSize: 'M',
    gradeBreakSize: 'XL',
    gradeBreakMultiplier: { waist: 1.2, hip: 1.2 },
    baseSizes: {
      mens: { waist: 42, hip: 55, rise: 28.5, thigh: 34, legOpening: 31, inseam: 19, outseam: 47.5, waistbandHeight: 4 },
      womens: { waist: 37, hip: 51, rise: 26, thigh: 31, legOpening: 28, inseam: 12, outseam: 38, waistbandHeight: 4 },
      unisex: { waist: 40, hip: 54, rise: 28, thigh: 33, legOpening: 30, inseam: 18, outseam: 46, waistbandHeight: 4 },
    },
    rules: SHORTS_RULES,
    dependencies: [
      { source: 'inseam', target: 'outseam', update: (ps, ns, pt) => pt + (ns - ps) },
      { source: 'rise', target: 'outseam', update: (ps, ns, pt) => pt + (ns - ps) },
    ],
    seamAllowances: { side: 1.5, inseam: 1.5, crotch: 1, waist: 1, hem: 3 },
  },
};

// Sweatpants and joggers share the trouser measurements, with a relaxed / tapered base fit.
const PANTS = MEASUREMENT_SCHEMAS['pants-trouser']!;
const withBase = (id: string, f: (v: MeasurementValues) => MeasurementValues): MeasurementSchema => ({
  ...PANTS,
  garmentTemplateId: id,
  baseSizes: { mens: f(PANTS.baseSizes.mens), womens: f(PANTS.baseSizes.womens), unisex: f(PANTS.baseSizes.unisex) },
});
MEASUREMENT_SCHEMAS.sweatpants = withBase('sweatpants', (v) => ({ ...v, thigh: v.thigh! + 1.5, knee: v.knee! + 2, legOpening: v.legOpening! + 1.5 }));
MEASUREMENT_SCHEMAS.joggers = withBase('joggers', (v) => ({ ...v, thigh: v.thigh! + 1, knee: v.knee! - 1, legOpening: v.legOpening! - 4 }));

// ───────────────────────────── Variants ─────────────────────────────
// Garments sharing a builder with a base template differ in their base proportions (and ranges).

type Fn = (v: MeasurementValues, fit: FitProfile) => MeasurementValues;
type Limits = Record<string, { min?: number; max?: number }>;
const r1 = (x: number) => Math.round(x * 10) / 10;
const roundAll = (v: MeasurementValues) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r1(x)]));
const variant = (base: string, id: string, f: Fn, limits: Limits = {}): MeasurementSchema => {
  const b = MEASUREMENT_SCHEMAS[base]!;
  const bs = (fit: FitProfile) => roundAll(f(b.baseSizes[fit], fit));
  return {
    ...b,
    garmentTemplateId: id,
    definitions: b.definitions.map((d) => (limits[d.key] ? { ...d, ...limits[d.key] } : d)),
    baseSizes: { mens: bs('mens'), womens: bs('womens'), unisex: bs('unisex') },
  };
};
const add = (v: MeasurementValues, d: MeasurementValues): MeasurementValues => {
  const o = { ...v };
  for (const [k, x] of Object.entries(d)) o[k] = (o[k] ?? 0) + x;
  return o;
};
const straight = (v: MeasurementValues): MeasurementValues => ({ ...v, waistWidth: v.chestWidth!, hemWidth: v.chestWidth! });

// Tops on the T-shirt builder.
const TEE_VARIANTS: Record<string, [Fn, Limits?]> = {
  'tshirt-oversized': [
    (v) => {
      const chest = v.chestWidth! + 10;
      return { ...v, chestWidth: chest, waistWidth: chest, hemWidth: chest + 1, shoulderWidth: chest + 1, bodyLength: v.bodyLength! + 4, armholeDepth: v.armholeDepth! + 6, sleeveLength: v.sleeveLength! + 10, sleeveWidth: v.sleeveWidth! + 6, sleeveOpening: v.sleeveOpening! + 6, neckWidth: v.neckWidth! + 1, collarHeight: 2.6 };
    },
  ],
  'tshirt-boxy': [(v) => straight(add(v, { chestWidth: 7, shoulderWidth: 4, bodyLength: -5, armholeDepth: 3, sleeveLength: 3, sleeveWidth: 4, sleeveOpening: 4.5, neckWidth: 1 }))],
  'tshirt-cropped': [(v) => straight(add(v, { chestWidth: 3, shoulderWidth: 2, bodyLength: -18, armholeDepth: 0.5, sleeveWidth: 1, sleeveOpening: 1 })), { bodyLength: { min: 30 } }],
  longsleeve: [(v, fit) => ({ ...v, sleeveLength: fit === 'womens' ? 58 : fit === 'mens' ? 64 : 62, sleeveOpening: fit === 'womens' ? 8.5 : 9.5, bodyLength: v.bodyLength! + 1 }), { sleeveOpening: { min: 7 } }],
  compression: [
    (v) => add(v, { chestWidth: -6, waistWidth: -8, hemWidth: -8, shoulderWidth: -3, armholeDepth: -2, sleeveWidth: -4, sleeveOpening: -3.5, neckWidth: -1, neckDepth: -1.5 }),
    { chestWidth: { min: 30 }, waistWidth: { min: 28 }, hemWidth: { min: 28 }, sleeveWidth: { min: 10 } },
  ],
  'crop-top': [
    (v) => add(v, { chestWidth: -4, waistWidth: -5, hemWidth: -5, shoulderWidth: -2, bodyLength: -27, armholeDepth: -1.5, sleeveLength: -5, sleeveWidth: -2, sleeveOpening: -2 }),
    { bodyLength: { min: 30 }, sleeveLength: { min: 5 } },
  ],
  jersey: [(v) => straight(add(v, { chestWidth: 3, shoulderWidth: 1, bodyLength: 2, sleeveLength: 2, sleeveWidth: 1.5, sleeveOpening: 2 }))],
  'football-jersey': [(v) => straight(add(v, { chestWidth: 5, shoulderWidth: 5, bodyLength: 3, armholeDepth: 2, sleeveLength: 3, sleeveWidth: 3, sleeveOpening: 3.5, neckDepth: 1.5 }))],
  'gym-tee': [(v) => add(v, { chestWidth: -1.5, waistWidth: -2.5, hemWidth: -2, sleeveLength: -1, sleeveWidth: -1, sleeveOpening: -1 })],
};
for (const [id, [f, lim]] of Object.entries(TEE_VARIANTS)) MEASUREMENT_SCHEMAS[id] = variant('tshirt-classic', id, f, lim);

// Crew-neck rib tops (sweatshirt builder): the hoodie body without hood and pocket, plus a rib neckband.
{
  const H = MEASUREMENT_SCHEMAS['hoodie-pullover']!;
  const drop = new Set(['hoodHeight', 'hoodWidth', 'hoodOpening', 'drawstringLength', 'pocketWidth', 'pocketHeight']);
  const crew = (id: string, f: Fn, collarMax = 5): MeasurementSchema => {
    const bs = (fit: FitProfile) => {
      const v = Object.fromEntries(Object.entries(H.baseSizes[fit]).filter(([k]) => !drop.has(k)));
      return roundAll(f({ ...v, neckDepth: v.neckDepth! - 1, collarHeight: 2.5 }, fit));
    };
    return {
      ...H,
      garmentTemplateId: id,
      definitions: [...H.definitions.filter((d) => !drop.has(d.key)), def('collarHeight', 'Collar height', 'Neck', 1, collarMax, 0, 'Finished height of the neck rib.')],
      baseSizes: { mens: bs('mens'), womens: bs('womens'), unisex: bs('unisex') },
      dependencies: [proportional('chestWidth', 'waistWidth')],
    };
  };
  MEASUREMENT_SCHEMAS.sweatshirt = crew('sweatshirt', (v) => v);
  MEASUREMENT_SCHEMAS.crewneck = crew('crewneck', (v) => add(v, { chestWidth: 1, hemWidth: 1, collarHeight: 0.5 }));
  MEASUREMENT_SCHEMAS.sweater = crew('sweater', (v) => add(v, { chestWidth: -3, waistWidth: -3, hemWidth: -2, armholeDepth: -1.5, sleeveWidth: -2, ribbingHeight: -1, collarHeight: -0.5 }));
  MEASUREMENT_SCHEMAS.turtleneck = crew(
    'turtleneck',
    // Front neck drop as on a real turtleneck pattern (~8 cm): any higher and the collar sits inside the neck.
    (v) => ({ ...add(v, { chestWidth: -4, waistWidth: -4, hemWidth: -3, armholeDepth: -2, sleeveWidth: -2.5, neckWidth: -1, ribbingHeight: -1 }), neckDepth: 8, collarHeight: 11 }),
    16,
  );
}

// Full-length bottoms on the straight-leg pants builder.
const PANTS_VARIANTS_M: Record<string, [Fn, Limits?]> = {
  'cargo-pants': [(v) => add(v, { hip: 1.5, thigh: 2.5, knee: 2.5, legOpening: 1.5 })],
  jeans: [(v) => add(v, { hip: -1, thigh: -1, knee: -2, legOpening: -1, rise: -1, outseam: -1 })],
  chinos: [(v) => add(v, { knee: -1, legOpening: -1 })],
  trousers: [(v) => v],
  leggings: [
    (v) => ({ ...add(v, { waist: -5, hip: -9, rise: -1.5, outseam: -1.5 }), thigh: v.thigh! * 0.68, knee: v.knee! * 0.6, legOpening: v.legOpening! * 0.5 }),
    { hip: { min: 30 }, waist: { min: 24 }, thigh: { min: 14 }, knee: { min: 9 }, legOpening: { min: 6 } },
  ],
};
for (const [id, [f, lim]] of Object.entries(PANTS_VARIANTS_M)) MEASUREMENT_SCHEMAS[id] = variant('pants-trouser', id, f, lim);

// Shorts: outseam is kept at inseam + rise.
const withOutseam = (v: MeasurementValues): MeasurementValues => ({ ...v, outseam: v.inseam! + v.rise! });
const tight: Limits = { hip: { min: 30 }, waist: { min: 24 }, thigh: { min: 16 }, legOpening: { min: 14 } };
const SHORTS_VARIANTS: Record<string, [Fn, Limits?]> = {
  'athletic-shorts': [(v) => withOutseam(add(v, { inseam: -4, legOpening: 1 }))],
  'basketball-shorts': [(v) => withOutseam(add(v, { hip: 2, thigh: 2, inseam: 10, legOpening: 3 })), { legOpening: { max: 46 } }],
  'running-shorts': [(v) => withOutseam({ ...add(v, { thigh: -1, legOpening: 2 }), inseam: 8 })],
  'gym-shorts': [(v) => withOutseam(add(v, { inseam: -2 }))],
  'compression-shorts': [(v) => withOutseam({ ...add(v, { waist: -4, hip: -7, rise: -2, thigh: -9 }), legOpening: v.thigh! - 10, inseam: 16 }), tight],
  'cycling-shorts': [(v) => withOutseam({ ...add(v, { waist: -4, hip: -7, rise: -2, thigh: -9 }), legOpening: v.thigh! - 12, inseam: 24 }), tight],
};
for (const [id, [f, lim]] of Object.entries(SHORTS_VARIANTS)) MEASUREMENT_SCHEMAS[id] = variant('shorts', id, f, lim);

// Styled tops (collar / placket / zip / sleeveless, see pattern-engine TOP_STYLES) share their builder's schema.
const TEE_STYLED = ['polo-shirt', 'henley', 'tank-top', 'basketball-jersey', 'button-up-shirt', 'flannel-shirt', 'dress-shirt', 'blouse', 'uniform', 'workwear',
  'school-uniform', 'corporate-uniform', 'baseball-jersey', 'cycling-jersey', 'chef', 'denim-jacket', 'leather-jacket', 'coat', 'blazer', 'raglan-shirt', 'dress', 'gown'];
for (const id of TEE_STYLED) MEASUREMENT_SCHEMAS[id] = variant('tshirt-classic', id, (v) => v);
for (const id of ['hoodie-zip', 'windbreaker']) MEASUREMENT_SCHEMAS[id] = variant('hoodie-pullover', id, (v) => v);
for (const id of ['sports-bra', 'bomber', 'varsity', 'track-jacket', 'fleece-jacket', 'puffer-jacket', 'jacket', 'cardigan'])
  MEASUREMENT_SCHEMAS[id] = variant('sweatshirt', id, (v) => v);

// ───────────────────────────── Size-M reference ─────────────────────────────
// Finished Size M piece measurements (unisex) per garment, from the DropMesh reference sheet. Mens/womens
// move by the same amounts; other sizes grade from these. Unlisted keys keep the derived proportions
// (waist/hem follow the chest; outseam = inseam + rise).
const IN = 2.54;
const REF_M: Record<string, MeasurementValues> = {
  // T-shirt family: chest/hem = half width flat, collarHeight = rib / band / collar height.
  // Unisex T-shirt M from the user's sheet (2026-11-27).
  'tshirt-classic': { chestWidth: 57, waistWidth: 55.9, hemWidth: 57, bodyLength: 70, shoulderWidth: 45, armholeDepth: 30, sleeveLength: 23, sleeveWidth: 30, sleeveOpening: 20, neckWidth: 22, neckDepth: 10, backNeckDepth: 2, collarHeight: 2 },
  // Unisex oversized T-shirt M from the user's sheet (2026-11-27).
  'tshirt-oversized': { chestWidth: 62, waistWidth: 62, hemWidth: 65, bodyLength: 73.7, shoulderWidth: 63, armholeDepth: 28.5, sleeveLength: 23, sleeveWidth: 25, sleeveOpening: 22, neckWidth: 19, neckDepth: 9.5, backNeckDepth: 2, collarHeight: 2.5 },
  // Unisex boxy T-shirt M from the user's sheet (2026-11-27).
  'tshirt-boxy': { chestWidth: 62, waistWidth: 62, hemWidth: 62, bodyLength: 68.5, shoulderWidth: 49, armholeDepth: 25.5, sleeveLength: 22, sleeveWidth: 24, sleeveOpening: 22, neckWidth: 18.5, neckDepth: 9.5, backNeckDepth: 2, collarHeight: 2.5 },
  // Unisex cropped T-shirt M from the user's sheet (2026-11-27).
  'tshirt-cropped': { chestWidth: 55, waistWidth: 55, hemWidth: 55, bodyLength: 50, shoulderWidth: 55, armholeDepth: 25, sleeveLength: 20, sleeveWidth: 25, sleeveOpening: 22.1, neckWidth: 16, neckDepth: 9.5, backNeckDepth: 2, collarHeight: 2 },
  longsleeve: { chestWidth: 50.8, bodyLength: 73.7, sleeveWidth: 20.5, sleeveLength: 64, sleeveOpening: 9, neckWidth: 17, collarHeight: 2.2 },
  'polo-shirt': { chestWidth: 53.3, bodyLength: 75, sleeveWidth: 21, sleeveLength: 22, sleeveOpening: 17, neckWidth: 18, collarHeight: 7 },
  henley: { chestWidth: 51, bodyLength: 73, sleeveWidth: 20.5, sleeveLength: 21, sleeveOpening: 17.5, neckWidth: 17.5, collarHeight: 2 },
  'tank-top': { chestWidth: 50, bodyLength: 73.5, shoulderWidth: 31, neckWidth: 19, collarHeight: 1.5, neckDepth: 13, armholeDepth: 26 },
  'crop-top': { chestWidth: 43, hemWidth: 43, bodyLength: 42, sleeveWidth: 16, sleeveLength: 14, sleeveOpening: 14, neckWidth: 17, collarHeight: 1.5 },
  jersey: { chestWidth: 52, bodyLength: 71, sleeveWidth: 20, sleeveLength: 22, sleeveOpening: 19, neckWidth: 18, collarHeight: 2.5 },
  'basketball-jersey': { chestWidth: 55, bodyLength: 76, shoulderWidth: 32, armholeDepth: 28, neckWidth: 20, collarHeight: 2.5, neckDepth: 14 },
  'football-jersey': { chestWidth: 58.5, bodyLength: 78.5, sleeveWidth: 26, sleeveLength: 20, sleeveOpening: 24, neckWidth: 19, collarHeight: 3 },
  'baseball-jersey': { chestWidth: 58, bodyLength: 76, sleeveWidth: 25, sleeveLength: 26, sleeveOpening: 21, neckWidth: 19, collarHeight: 3 },
  compression: { chestWidth: 43, bodyLength: 69, sleeveWidth: 15.5, sleeveLength: 20, sleeveOpening: 13.5, neckWidth: 16, collarHeight: 1.5 },
  'gym-tee': { chestWidth: 49.5, bodyLength: 71, sleeveWidth: 19.5, sleeveLength: 19.5, sleeveOpening: 16.5, neckWidth: 17, collarHeight: 2 },
  // Raglan: 62 cm from the neck = shoulder-point length + half the shoulder line.
  'raglan-shirt': { chestWidth: 50.8, bodyLength: 66, sleeveWidth: 20, sleeveLength: 48, sleeveOpening: 10, neckWidth: 17, collarHeight: 2 },
  'button-up-shirt': { chestWidth: 56, bodyLength: 78, shoulderWidth: 46, sleeveWidth: 21, sleeveLength: 64.5, sleeveOpening: 12.5, neckWidth: 18, collarHeight: 7.5 },
  'flannel-shirt': { chestWidth: 59, bodyLength: 78, shoulderWidth: 48, sleeveWidth: 23, sleeveLength: 64.5, sleeveOpening: 13, neckWidth: 18.5, collarHeight: 8 },
  'dress-shirt': { chestWidth: 54, bodyLength: 79, shoulderWidth: 45.5, sleeveWidth: 20, sleeveLength: 65, sleeveOpening: 12, neckWidth: 18, collarHeight: 7.5 },
  blouse: { chestWidth: 49, bodyLength: 66, shoulderWidth: 39, sleeveWidth: 18, sleeveLength: 58, sleeveOpening: 10, neckWidth: 17, collarHeight: 6 },
  uniform: { chestWidth: 57, bodyLength: 79, sleeveWidth: 22, sleeveLength: 24, sleeveOpening: 19, neckWidth: 18.5, collarHeight: 7.5 },
  'school-uniform': { chestWidth: 54, bodyLength: 74, sleeveWidth: 20.5, sleeveLength: 22, sleeveOpening: 17.5, neckWidth: 18, collarHeight: 7 },
  'corporate-uniform': { chestWidth: 55, bodyLength: 77, shoulderWidth: 46, sleeveWidth: 21, sleeveLength: 64.5, sleeveOpening: 12.5, neckWidth: 18, collarHeight: 7.5 },
  workwear: { chestWidth: 58.5, bodyLength: 79, shoulderWidth: 48, sleeveWidth: 23, sleeveLength: 64.5, sleeveOpening: 13, neckWidth: 18.5, collarHeight: 8 },
  'cycling-jersey': { chestWidth: 46, bodyLength: 70, sleeveWidth: 17, sleeveLength: 22, sleeveOpening: 15, neckWidth: 16.5, collarHeight: 4 },
  chef: { chestWidth: 60, bodyLength: 78, sleeveWidth: 23, sleeveLength: 62, sleeveOpening: 14, neckWidth: 18.5, collarHeight: 4.5 },
  'denim-jacket': { chestWidth: 56, bodyLength: 66, sleeveWidth: 22, sleeveLength: 64, sleeveOpening: 12.5, neckWidth: 19, collarHeight: 8 },
  'leather-jacket': { chestWidth: 54, bodyLength: 64, sleeveWidth: 21, sleeveLength: 63, sleeveOpening: 12, neckWidth: 19, collarHeight: 7 },
  coat: { chestWidth: 60, bodyLength: 95, sleeveWidth: 23, sleeveLength: 65, sleeveOpening: 15, neckWidth: 19.5, collarHeight: 9 },
  blazer: { chestWidth: 55, bodyLength: 76, shoulderWidth: 46, sleeveWidth: 21, sleeveLength: 64, sleeveOpening: 13.5, neckWidth: 18.5, collarHeight: 6 },
  dress: { chestWidth: 46, waistWidth: 40, hemWidth: 55, bodyLength: 95, shoulderWidth: 38, sleeveWidth: 16.5, sleeveLength: 15, sleeveOpening: 15, neckWidth: 18, neckDepth: 9, collarHeight: 1.5 },
  gown: { chestWidth: 46, waistWidth: 38, hemWidth: 75, bodyLength: 140, shoulderWidth: 38, sleeveWidth: 16.5, sleeveLength: 12, sleeveOpening: 15, neckWidth: 18, neckDepth: 10, collarHeight: 1.5 },
  // Hoodie family: bodyLength / sleeveLength include the rib; hemWidth = waistband, cuffWidth = cuff (half, flat).
  'hoodie-pullover': { chestWidth: 55.9, hemWidth: 48, bodyLength: 71, sleeveLength: 63, sleeveWidth: 24, hoodWidth: 25, hoodHeight: 36, pocketWidth: 26, pocketHeight: 22, drawstringLength: 135, cuffWidth: 9, ribbingHeight: 7 },
  'hoodie-zip': { chestWidth: 54.6, hemWidth: 47, bodyLength: 71, sleeveLength: 63, sleeveWidth: 24, hoodWidth: 25, hoodHeight: 36, drawstringLength: 135, cuffWidth: 9, ribbingHeight: 7 },
  windbreaker: { chestWidth: 60, hemWidth: 56, bodyLength: 72, sleeveLength: 62, sleeveWidth: 25, hoodWidth: 25, hoodHeight: 36, cuffWidth: 8, ribbingHeight: 3 },
  sweatshirt: { chestWidth: 55.9, hemWidth: 48, bodyLength: 68.5, sleeveLength: 63, sleeveWidth: 24, neckWidth: 19, collarHeight: 3, cuffWidth: 9, ribbingHeight: 7 },
  crewneck: { chestWidth: 57, hemWidth: 49, bodyLength: 70.5, sleeveLength: 64.5, sleeveWidth: 24.5, neckWidth: 19, collarHeight: 3.5, cuffWidth: 9, ribbingHeight: 7.5 },
  sweater: { chestWidth: 51, hemWidth: 44, bodyLength: 66, sleeveLength: 62, sleeveWidth: 19, neckWidth: 18, collarHeight: 2.5, cuffWidth: 8, ribbingHeight: 6.5 },
  cardigan: { chestWidth: 53, hemWidth: 46, bodyLength: 68, sleeveLength: 62, sleeveWidth: 19.5, neckWidth: 18.5, collarHeight: 2.5, cuffWidth: 8, ribbingHeight: 6 },
  turtleneck: { chestWidth: 51, hemWidth: 44, bodyLength: 67, sleeveLength: 62, sleeveWidth: 19, collarHeight: 10, cuffWidth: 8, ribbingHeight: 6 },
  bomber: { chestWidth: 61, hemWidth: 50, bodyLength: 67, sleeveLength: 64, sleeveWidth: 26, neckWidth: 20, collarHeight: 7, cuffWidth: 9, ribbingHeight: 8 },
  varsity: { chestWidth: 60, hemWidth: 50, bodyLength: 69, sleeveLength: 65, sleeveWidth: 25.5, neckWidth: 20, collarHeight: 7.5, cuffWidth: 9.5, ribbingHeight: 8 },
  'track-jacket': { chestWidth: 56, hemWidth: 48, bodyLength: 70, sleeveLength: 64, sleeveWidth: 21, neckWidth: 19, collarHeight: 7, cuffWidth: 8.5, ribbingHeight: 6 },
  'puffer-jacket': { chestWidth: 64, hemWidth: 58, bodyLength: 66, sleeveLength: 60, sleeveWidth: 28, neckWidth: 21, collarHeight: 10, cuffWidth: 10, ribbingHeight: 3 },
  'fleece-jacket': { chestWidth: 56, hemWidth: 52, bodyLength: 70, sleeveLength: 61, sleeveWidth: 22, neckWidth: 19.5, collarHeight: 8, cuffWidth: 9, ribbingHeight: 2 },
  jacket: { chestWidth: 58, hemWidth: 52, bodyLength: 70, sleeveLength: 63, sleeveWidth: 23, neckWidth: 19.5, collarHeight: 7, cuffWidth: 9, ribbingHeight: 5 },
  // Sports bra: 22 cm body + 4 cm underband, narrow straps.
  'sports-bra': { chestWidth: 32, hemWidth: 33, bodyLength: 26, ribbingHeight: 4, shoulderWidth: 26, neckWidth: 15, neckDepth: 8, armholeDepth: 13, collarHeight: 1.5 },
  // Bottoms: waist = waistband length (half, flat), thigh = (front + back panel width) / 2.
  joggers: { waist: 37, waistbandHeight: 5, thigh: 32.5, legOpening: 11, inseam: 30 * IN },
  sweatpants: { waist: 37, waistbandHeight: 5, thigh: 32.5, legOpening: 22, inseam: 31 * IN },
  'cargo-pants': { waist: 41, waistbandHeight: 4, thigh: 33, inseam: 32 * IN },
  jeans: { waist: 40.6, waistbandHeight: 4, thigh: 32.5, rise: 28.6, knee: (17.5 * IN) / 2, legOpening: (16 * IN) / 2, outseam: 107 },
  chinos: { waist: 41, waistbandHeight: 4, thigh: 30.5, rise: 26 },
  leggings: { waist: 31, waistbandHeight: 10, thigh: 15, inseam: 68 },
  'athletic-shorts': { waist: 36, waistbandHeight: 5, inseam: 9 * IN, outseam: 46 },
  'basketball-shorts': { waist: 36, waistbandHeight: 5, inseam: 26.7, outseam: 51 },
  'running-shorts': { waist: 35, waistbandHeight: 4, inseam: 5 * IN, outseam: 32 },
  'gym-shorts': { waist: 36, waistbandHeight: 5, inseam: 7 * IN, outseam: 42 },
  'compression-shorts': { waist: 32, waistbandHeight: 4.5, inseam: 9 * IN, outseam: 41 },
  'cycling-shorts': { waist: 31, waistbandHeight: 6, outseam: 42 },
};

const STRAP_TOPS: Record<string, true> = { 'tank-top': true, 'basketball-jersey': true, 'sports-bra': true };
// The user's T-shirt sheet is the sizing reference for every top on the T-shirt pattern without a sheet of
// its own. Casual short-sleeve tops take the T-shirt's own changes (widths, armhole, sleeve, neck by the same
// ratios); every other type (fitted, tailored, long-sleeve, outerwear, strap) keeps its cut and only takes the
// size change, the chest ratio. Lengths and collars keep their own values; strap tops keep their armholes.
{
  const USER_SHEETS = new Set(['tshirt-classic', 'tshirt-oversized', 'tshirt-boxy', 'tshirt-cropped']);
  const was: MeasurementValues = { chestWidth: 50.8, waistWidth: 49.8, hemWidth: 50.8, armholeDepth: 22.5, sleeveWidth: 21, sleeveOpening: 18, neckWidth: 17, neckDepth: 9 };
  const now = REF_M['tshirt-classic']!;
  const CASUAL = new Set(['polo-shirt', 'henley', 'jersey', 'football-jersey', 'baseball-jersey', 'gym-tee', 'uniform', 'school-uniform']);
  const size = now.chestWidth! / was.chestWidth!;
  for (const id of [...Object.keys(TEE_VARIANTS), ...TEE_STYLED]) {
    if (USER_SHEETS.has(id)) continue;
    const u = MEASUREMENT_SCHEMAS[id]!.baseSizes.unisex;
    const ref = { ...REF_M[id] };
    for (const [k, w] of Object.entries(was)) {
      if (!(k in u) || ((k === 'armholeDepth' || k === 'neckWidth') && id in STRAP_TOPS)) continue;
      if ((k === 'waistWidth' || k === 'hemWidth') && !(k in ref)) continue; // follow the chest
      let x = (ref[k] ?? u[k]!) * (CASUAL.has(id) ? now[k]! / w : size);
      if (k === 'armholeDepth') x = Math.min(x, 0.5 * (ref.bodyLength ?? u.bodyLength!)); // short tops
      ref[k] = Math.round(x * 10) / 10;
    }
    REF_M[id] = ref;
  }
}
for (const [id, ref] of Object.entries(REF_M)) {
  const s = MEASUREMENT_SCHEMAS[id];
  if (!s) throw new Error(`Reference for unknown schema "${id}"`);
  const u = s.baseSizes.unisex;
  const d: MeasurementValues = {};
  for (const [k, x] of Object.entries(ref)) {
    if (!(k in u)) throw new Error(`${id}: unknown measurement "${k}"`);
    d[k] = x - u[k]!;
  }
  if (d.chestWidth !== undefined) for (const k of ['waistWidth', 'hemWidth']) if (!(k in ref) && k in u) d[k] = d.chestWidth;
  if ('outseam' in u) {
    if (!('outseam' in ref)) d.outseam = (d.inseam ?? 0) + (d.rise ?? 0);
    else if (!('rise' in ref)) d.rise = d.outseam! - (d.inseam ?? 0);
  }
  // Mens/womens scale by the same ratio as unisex, so their own proportions carry over.
  const scale = (v: MeasurementValues) => {
    const o = { ...v };
    for (const [k, x] of Object.entries(d)) o[k] = u[k]! > 0 ? v[k]! * ((u[k]! + x) / u[k]!) : v[k]! + x;
    if (o.sleeveOpening !== undefined) o.sleeveOpening = Math.min(o.sleeveOpening, o.sleeveWidth! - 1);
    // Strap tops keep the reference strap width (shoulder − neck) in every fit.
    if (id in STRAP_TOPS) o.shoulderWidth = o.neckWidth! + (ref.shoulderWidth! - ref.neckWidth!);
    return roundAll(o);
  };
  const baseSizes = { mens: scale(s.baseSizes.mens), womens: scale(s.baseSizes.womens), unisex: roundAll(add(u, d)) };
  const all = Object.values(baseSizes);
  // Straps of sleeveless tops barely grow with size: the shoulder grades with the neck.
  const strap = id in STRAP_TOPS;
  const neckStep = s.definitions.find((x) => x.key === 'neckWidth')?.gradeStep ?? 0.5;
  // Ranges widen to cover the reference (shared definitions are copied, never mutated).
  const definitions = s.definitions.map((df) => {
    const lo = Math.min(...all.map((v) => v[df.key]!)), hi = Math.max(...all.map((v) => v[df.key]!));
    const out = lo >= df.min && hi <= df.max ? df : { ...df, min: Math.min(df.min, Math.floor(lo * 0.8)), max: Math.max(df.max, Math.ceil(hi * 1.25)) };
    return strap && df.key === 'shoulderWidth' ? { ...out, gradeStep: neckStep } : out;
  });
  MEASUREMENT_SCHEMAS[id] = { ...s, baseSizes, definitions };
}

// ───────────────────────────── Fit models ─────────────────────────────
// The Studio's 3D body models (apps/web/public/models) at size M. Garments are cut exactly to the reference
// sheet (no widening for the models); the models stand at these heights and grade by height per size.
export const FIT_MODEL = { mens: { chest: 104, hip: 108.4, height: 178 }, womens: { chest: 88.1, hip: 95.8, height: 165 } };
