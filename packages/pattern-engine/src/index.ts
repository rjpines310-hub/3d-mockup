/**
 * @loomcad/pattern-engine
 * 2D pattern pieces (in cm) generated from garment measurements.
 *
 * Panel-local coordinates (shared with the design engine and UV atlas):
 *   x = 0 on the centre line, +x to the viewer's right when looking at the panel from the outside
 *   y = 0 at the top reference line (HPS line for bodies, top of sleeve cap for sleeves), +y downward
 *
 * The same shape functions drive the 3D garment builder, so the 3D mesh *is* the pattern
 * wrapped onto the body form: pattern coordinates double as distortion-free UVs.
 */
import { polygonPerimeter, smoothPiecewise, clamp, type Vec2 } from '@loomcad/geometry-engine';
import type { MeasurementValues } from '@loomcad/shared-types';
import { getSchema } from '@loomcad/measurement-engine';
import { sample, buildPiece } from './piece';

export interface PatternEdge {
  id: string;
  name: string;
  points: Vec2[];
  seamAllowance: number;
}

export interface PatternNotch {
  edgeId: string;
  at: Vec2;
  label: string;
}

export interface PatternPiece {
  id: string;
  name: string;
  /** Number of times this piece is cut. */
  cutCount: number;
  mirrored: boolean;
  /** Closed outline (seam line), in panel-local cm, clockwise from top-left in y-down space. */
  outline: Vec2[];
  /** Closed cutting line including seam allowance. */
  cutLine: Vec2[];
  edges: PatternEdge[];
  notches: PatternNotch[];
  grainline: [Vec2, Vec2];
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  areaCm2: number;
}

export interface SewingRelationship {
  id: string;
  a: { pieceId: string; edgeId: string };
  b: { pieceId: string; edgeId: string };
  /** 'same' = sew a.start→a.end to b.start→b.end; 'reversed' = a.start meets b.end. */
  direction: 'same' | 'reversed';
  stitch: { type: '4-thread overlock' | 'coverstitch' | 'single needle' | 'bind'; spi: number };
}

// ───────────────────────────── T-shirt body shape functions ─────────────────────────────

export interface TshirtBodyShape {
  chestHalf: number;
  shoulderHalf: number;
  neckHalf: number;
  shoulderDrop: number;
  armholeY: number;
  chestY: number;
  waistY: number;
  length: number;
  /** Top edge y for a given x (neck curve + shoulder slope). */
  topY(x: number, side: 'front' | 'back'): number;
  /** Shoulder line y (neck curve ignored), used for over-the-shoulder rounding. */
  shoulderLineY(x: number): number;
  /** Half width of the panel at height y (armhole curve above `armholeY`). */
  halfExtent(y: number): number;
  /** Half circumference the body section must have at y (constant above the armhole). */
  sectionHalfWidth(y: number): number;
}

export function tshirtBodyShape(m: MeasurementValues): TshirtBodyShape {
  const g = (k: string) => {
    const v = m[k];
    if (v === undefined) throw new Error(`Missing measurement ${k}`);
    return v;
  };
  const chestHalf = g('chestWidth') / 2;
  const shoulderHalf = Math.min(g('shoulderWidth') / 2, chestHalf - 0.5);
  const neckHalf = Math.min(g('neckWidth') / 2, shoulderHalf - 4);
  const length = g('bodyLength');
  const shoulderDrop = (shoulderHalf - neckHalf) * 0.3;
  const armholeY = Math.max(g('armholeDepth'), shoulderDrop + 8);
  const chestY = armholeY + 2.5;
  const waistY = clamp(length * 0.62, chestY + 5, length - 5);
  const waistHalf = g('waistWidth') / 2;
  const hemHalf = g('hemWidth') / 2;
  const frontNeck = g('neckDepth');
  const backNeck = g('backNeckDepth');

  const shoulderLineY = (x: number) => {
    const ax = Math.abs(x);
    return ax <= neckHalf ? 0 : (shoulderDrop * (ax - neckHalf)) / (shoulderHalf - neckHalf);
  };
  const topY = (x: number, side: 'front' | 'back') => {
    const ax = Math.abs(x);
    if (ax >= neckHalf) return shoulderLineY(x);
    const depth = side === 'front' ? frontNeck : backNeck;
    const t = ax / neckHalf;
    return depth * Math.sqrt(Math.max(0, 1 - t * t));
  };
  const bodyHalf = (y: number) =>
    smoothPiecewise(
      [
        [chestY, chestHalf],
        [waistY, waistHalf],
        [length, hemHalf],
      ],
      y,
    );
  const halfExtent = (y: number) => {
    if (y <= shoulderDrop) return shoulderHalf;
    if (y < armholeY) {
      const t = (y - shoulderDrop) / (armholeY - shoulderDrop);
      return shoulderHalf + (chestHalf - shoulderHalf) * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
    }
    return y < chestY ? chestHalf : bodyHalf(y);
  };
  const sectionHalfWidth = (y: number) => (y < chestY ? chestHalf : bodyHalf(y));

  return { chestHalf, shoulderHalf, neckHalf, shoulderDrop, armholeY, chestY, waistY, length, topY, shoulderLineY, halfExtent, sectionHalfWidth };
}

export interface SleeveShape {
  capWidth: number;
  openingWidth: number;
  capHeight: number;
  length: number;
  topY(x: number): number;
  halfWidth(y: number): number;
}

export function tshirtSleeveShape(m: MeasurementValues): SleeveShape {
  const capWidth = (m.sleeveWidth ?? 20) * 2;
  const openingWidth = Math.min((m.sleeveOpening ?? 16) * 2, capWidth);
  const length = m.sleeveLength ?? 20;
  const capHeight = clamp((m.armholeDepth ?? 22) * 0.42, 4, length * 0.8);
  const topY = (x: number) => {
    const t = clamp(Math.abs(x) / (capWidth / 2), 0, 1);
    return (capHeight * (1 - Math.cos(Math.PI * t))) / 2;
  };
  const halfWidth = (y: number) => {
    if (y <= capHeight) return capWidth / 2;
    const t = (y - capHeight) / Math.max(length - capHeight, 1e-6);
    return (capWidth + (openingWidth - capWidth) * t) / 2;
  };
  return { capWidth, openingWidth, capHeight, length, topY, halfWidth };
}

// ───────────────────────────── piece generation ─────────────────────────────

export function tshirtPatternPieces(m: MeasurementValues, style: TopStyle = {}): PatternPiece[] {
  const sa = getSchema('tshirt-classic').seamAllowances;
  const body = tshirtBodyShape(m);
  const sleeve = tshirtSleeveShape(m);
  const N = 24;

  const bodyPiece = (side: 'front' | 'back'): PatternPiece => {
    const { neckHalf: nh, shoulderHalf: shh, shoulderDrop, armholeY, length } = body;
    const neck = sample(N, (t) => {
      const x = -nh + 2 * nh * t;
      return [x, body.topY(x, side)];
    });
    const shoulderR = sample(4, (t) => {
      const x = nh + (shh - nh) * t;
      return [x, body.shoulderLineY(x)];
    });
    const armholeR = sample(N, (t) => {
      const y = shoulderDrop + (armholeY - shoulderDrop) * t;
      return [body.halfExtent(y), y];
    });
    const sideR = sample(N, (t) => {
      const y = armholeY + (length - armholeY) * t;
      return [body.halfExtent(y), y];
    });
    const hem = sample(8, (t) => [body.halfExtent(length) * (1 - 2 * t), length]);
    const mirror = (pts: Vec2[]) => pts.map(([x, y]) => [-x, y] as Vec2).reverse();
    // Wearer's left is viewer's right on the front, viewer's left on the back.
    const R = side === 'front' ? 'left' : 'right';
    const L = side === 'front' ? 'right' : 'left';
    const edges: PatternEdge[] = [
      { id: 'neck', name: 'Neckline', points: neck, seamAllowance: sa.neck! },
      { id: `shoulder-${R}`, name: `Shoulder (${R})`, points: shoulderR, seamAllowance: sa.shoulder! },
      { id: `armhole-${R}`, name: `Armhole (${R})`, points: armholeR, seamAllowance: sa.armhole! },
      { id: `side-${R}`, name: `Side seam (${R})`, points: sideR, seamAllowance: sa.side! },
      { id: 'hem', name: 'Hem', points: hem, seamAllowance: sa.hem! },
      { id: `side-${L}`, name: `Side seam (${L})`, points: mirror(sideR), seamAllowance: sa.side! },
      { id: `armhole-${L}`, name: `Armhole (${L})`, points: mirror(armholeR), seamAllowance: sa.armhole! },
      { id: `shoulder-${L}`, name: `Shoulder (${L})`, points: mirror(shoulderR), seamAllowance: sa.shoulder! },
    ];
    const notchY = body.chestY;
    const notches: PatternNotch[] = [
      { edgeId: `side-${R}`, at: [body.halfExtent(notchY + 10), notchY + 10], label: 'side match' },
      { edgeId: `side-${L}`, at: [-body.halfExtent(notchY + 10), notchY + 10], label: 'side match' },
      { edgeId: 'neck', at: [0, body.topY(0, side)], label: side === 'front' ? 'CF' : 'CB' },
    ];
    return buildPiece(side, side === 'front' ? 'Front body' : 'Back body', 1, edges, notches, [[0, body.armholeY], [0, length - 6]]);
  };

  const sleevePiece = (wearerSide: 'left' | 'right'): PatternPiece => {
    const hw = sleeve.capWidth / 2;
    const cap = sample(N, (t) => {
      const x = -hw + 2 * hw * t;
      return [x, sleeve.topY(x)];
    });
    const underR = sample(6, (t) => {
      const y = sleeve.capHeight + (sleeve.length - sleeve.capHeight) * t;
      return [sleeve.halfWidth(y), y];
    });
    const hem = sample(6, (t) => [sleeve.openingWidth / 2 - sleeve.openingWidth * t, sleeve.length]);
    const underL = underR.map(([x, y]) => [-x, y] as Vec2).reverse();
    const edges: PatternEdge[] = [
      { id: 'cap', name: 'Sleeve cap', points: cap, seamAllowance: sa.armhole! },
      { id: 'underarm-back', name: 'Underarm (back)', points: underR, seamAllowance: sa.side! },
      { id: 'hem', name: 'Sleeve hem', points: hem, seamAllowance: sa.sleeveHem! },
      { id: 'underarm-front', name: 'Underarm (front)', points: underL, seamAllowance: sa.side! },
    ];
    return buildPiece(
      `sleeve-${wearerSide}`,
      `Sleeve (${wearerSide})`,
      1,
      edges,
      [{ edgeId: 'cap', at: [0, 0], label: 'shoulder' }],
      [[0, sleeve.capHeight], [0, sleeve.length - 2]],
      wearerSide === 'right',
    );
  };

  const sleeves = style.sleeves !== false ? [sleevePiece('left'), sleevePiece('right')] : [];
  // Styled tees cut their neck finish as a real piece: the collar, or a rib neckband.
  const extras = teeUsesPieces(style) ? styleExtraPieces(m, body, style, m.collarHeight ?? 2, sa.neck!) : [];
  return [bodyPiece('front'), bodyPiece('back'), ...sleeves, ...extras];
}

export function tshirtSewingRelationships(opts: { sleeves?: boolean } = {}): SewingRelationship[] {
  const overlock = { type: '4-thread overlock' as const, spi: 12 };
  const rel = (id: string, ap: string, ae: string, bp: string, be: string, direction: 'same' | 'reversed', stitch = overlock): SewingRelationship => ({
    id,
    a: { pieceId: ap, edgeId: ae },
    b: { pieceId: bp, edgeId: be },
    direction,
    stitch,
  });
  return [
    rel('shoulder-left', 'front', 'shoulder-left', 'back', 'shoulder-left', 'reversed'),
    rel('shoulder-right', 'front', 'shoulder-right', 'back', 'shoulder-right', 'reversed'),
    rel('side-left', 'front', 'side-left', 'back', 'side-left', 'reversed'),
    rel('side-right', 'front', 'side-right', 'back', 'side-right', 'reversed'),
    ...(opts.sleeves === false
      ? []
      : [
          rel('set-sleeve-left-front', 'sleeve-left', 'cap', 'front', 'armhole-left', 'reversed'),
          rel('set-sleeve-left-back', 'sleeve-left', 'cap', 'back', 'armhole-left', 'same'),
          rel('set-sleeve-right-front', 'sleeve-right', 'cap', 'front', 'armhole-right', 'reversed'),
          rel('set-sleeve-right-back', 'sleeve-right', 'cap', 'back', 'armhole-right', 'same'),
          rel('underarm-left', 'sleeve-left', 'underarm-front', 'sleeve-left', 'underarm-back', 'reversed'),
          rel('underarm-right', 'sleeve-right', 'underarm-front', 'sleeve-right', 'underarm-back', 'reversed'),
        ]),
  ];
}

export function edgeLength(piece: PatternPiece, edgeId: string): number {
  const e = piece.edges.find((x) => x.id === edgeId);
  if (!e) throw new Error(`Edge ${edgeId} not found on ${piece.id}`);
  return polygonPerimeter(e.points, false);
}

/** Check that sewn edges have compatible lengths (allowing sleeve-cap ease). */
export function validateSewing(pieces: PatternPiece[], rels: SewingRelationship[]): Array<{ id: string; lengthA: number; lengthB: number; deltaCm: number }> {
  const byId = new Map(pieces.map((p) => [p.id, p]));
  return rels.map((r) => {
    const la = edgeLength(byId.get(r.a.pieceId)!, r.a.edgeId);
    const lb = edgeLength(byId.get(r.b.pieceId)!, r.b.edgeId);
    return { id: r.id, lengthA: la, lengthB: lb, deltaCm: la - lb };
  });
}

export * from './hoodie';
export * from './pants';
import { hoodiePatternPieces, hoodieSewingRelationships, styleExtraPieces } from './hoodie';
import { pantsPatternPieces, pantsSewingRelationships, type PantsVariant } from './pants';

/** Parametric builder families: every buildable template is drawn by one of these. */
export type GarmentFamily = 'tshirt-classic' | 'hoodie-pullover' | 'sweatshirt' | 'shorts' | 'sweatpants' | 'joggers';

/**
 * Template → builder family. Variants share their family's pattern and 3D builder and differ only in
 * their measurements (e.g. an oversized tee is the T-shirt pattern with oversized proportions).
 */
export const GARMENT_FAMILY: Record<string, GarmentFamily> = {
  'tshirt-classic': 'tshirt-classic',
  'tshirt-oversized': 'tshirt-classic',
  'tshirt-boxy': 'tshirt-classic',
  'tshirt-cropped': 'tshirt-classic',
  longsleeve: 'tshirt-classic',
  compression: 'tshirt-classic',
  'crop-top': 'tshirt-classic',
  jersey: 'tshirt-classic',
  'football-jersey': 'tshirt-classic',
  'gym-tee': 'tshirt-classic',
  'hoodie-pullover': 'hoodie-pullover',
  sweatshirt: 'sweatshirt',
  crewneck: 'sweatshirt',
  sweater: 'sweatshirt',
  turtleneck: 'sweatshirt',
  shorts: 'shorts',
  'athletic-shorts': 'shorts',
  'basketball-shorts': 'shorts',
  'running-shorts': 'shorts',
  'gym-shorts': 'shorts',
  'compression-shorts': 'shorts',
  'cycling-shorts': 'shorts',
  sweatpants: 'sweatpants',
  'cargo-pants': 'sweatpants',
  jeans: 'sweatpants',
  chinos: 'sweatpants',
  trousers: 'sweatpants',
  leggings: 'sweatpants',
  joggers: 'joggers',
};

/**
 * Construction details of a top on top of its family: sleeves, collar, centre-front placket / closure,
 * hood and pocket. Each detail is a real pattern piece (and printable 3D panel).
 */
export interface TopStyle {
  /** Default true. Sleeveless tops keep open armholes. */
  sleeves?: boolean;
  /** Hoodie family: default true. */
  hood?: boolean;
  /** Hoodie family: kangaroo pocket, default true. */
  pocket?: boolean;
  /** Replaces the crew rib: polo (knit, fold-down), shirt (stand + fall) or stand-up collar. */
  collar?: CollarKind;
  /** Centre-front strip: a short placket (polo, henley) or a full-length opening. */
  placket?: 'short' | 'full';
  closure?: 'buttons' | 'zip' | 'snaps';
}
export type CollarKind = 'polo' | 'shirt' | 'stand';

/**
 * Split of a collar's total height (the `collarHeight` measurement) into its stand and the fall folded
 * down over it: a polo collar is mostly fall, a shirt collar a band plus a slightly taller fall.
 */
export function collarSplit(kind: CollarKind, height: number): { stand: number; fall: number } {
  const fall = kind === 'polo' ? 0.58 : kind === 'shirt' ? 0.53 : 0;
  return { stand: height * (1 - fall), fall: height * fall };
}

/** Placket / zipper strip width (cm) and the short placket's length (polo / henley, size M reference). */
export const PLACKET = { buttons: 3.3, snaps: 3.4, zip: 2.5, shortLength: 14 };

const SHIRT: TopStyle = { collar: 'shirt', placket: 'full', closure: 'buttons' };
const ZIP_JACKET: TopStyle = { collar: 'stand', placket: 'full', closure: 'zip' };
export const TOP_STYLES: Record<string, TopStyle> = {
  'polo-shirt': { collar: 'polo', placket: 'short', closure: 'buttons' },
  henley: { placket: 'short', closure: 'buttons' },
  'tank-top': { sleeves: false },
  'basketball-jersey': { sleeves: false },
  'sports-bra': { sleeves: false },
  'button-up-shirt': SHIRT,
  'flannel-shirt': SHIRT,
  'dress-shirt': SHIRT,
  blouse: { collar: 'shirt', placket: 'short', closure: 'buttons' },
  uniform: SHIRT,
  workwear: SHIRT,
  'school-uniform': SHIRT,
  'corporate-uniform': SHIRT,
  'baseball-jersey': { placket: 'full', closure: 'buttons' },
  'cycling-jersey': ZIP_JACKET,
  chef: { collar: 'stand', placket: 'full', closure: 'buttons' },
  'denim-jacket': SHIRT,
  'leather-jacket': { collar: 'shirt', placket: 'full', closure: 'zip' },
  coat: SHIRT,
  blazer: SHIRT,
  'hoodie-zip': { pocket: false, placket: 'full', closure: 'zip' },
  windbreaker: { pocket: false, placket: 'full', closure: 'zip' },
  bomber: ZIP_JACKET,
  varsity: { collar: 'stand', placket: 'full', closure: 'snaps' },
  'track-jacket': ZIP_JACKET,
  'fleece-jacket': ZIP_JACKET,
  'puffer-jacket': ZIP_JACKET,
  jacket: ZIP_JACKET,
  cardigan: { placket: 'full', closure: 'buttons' },
};
const STYLED_FAMILY: Record<string, GarmentFamily> = {
  'polo-shirt': 'tshirt-classic', henley: 'tshirt-classic', 'tank-top': 'tshirt-classic', 'basketball-jersey': 'tshirt-classic',
  'button-up-shirt': 'tshirt-classic', 'flannel-shirt': 'tshirt-classic', 'dress-shirt': 'tshirt-classic', blouse: 'tshirt-classic',
  uniform: 'tshirt-classic', workwear: 'tshirt-classic', 'school-uniform': 'tshirt-classic', 'corporate-uniform': 'tshirt-classic',
  'baseball-jersey': 'tshirt-classic', 'cycling-jersey': 'tshirt-classic', chef: 'tshirt-classic', 'denim-jacket': 'tshirt-classic',
  'leather-jacket': 'tshirt-classic', coat: 'tshirt-classic', blazer: 'tshirt-classic', 'raglan-shirt': 'tshirt-classic',
  dress: 'tshirt-classic', gown: 'tshirt-classic',
  'hoodie-zip': 'hoodie-pullover', windbreaker: 'hoodie-pullover',
  'sports-bra': 'sweatshirt', bomber: 'sweatshirt', varsity: 'sweatshirt', 'track-jacket': 'sweatshirt', 'fleece-jacket': 'sweatshirt',
  'puffer-jacket': 'sweatshirt', jacket: 'sweatshirt', cardigan: 'sweatshirt',
};
Object.assign(GARMENT_FAMILY, STYLED_FAMILY);

export const topStyle = (templateId: string): TopStyle => TOP_STYLES[templateId] ?? {};

/** The plain T-shirt keeps its classic atlas (neck rib on a trim island); styled tees lay out real pieces. */
export const teeUsesPieces = (s: TopStyle): boolean => s.sleeves === false || !!s.collar || !!s.placket;

/** The builder family of a template (unknown ids fall back to themselves). */
export const garmentFamily = (templateId: string): string => GARMENT_FAMILY[templateId] ?? templateId;

/** Pants family → variant. */
export const PANTS_VARIANTS: Record<string, PantsVariant> = { shorts: 'shorts', sweatpants: 'sweatpants', joggers: 'joggers' };

/** Built by the pants builder (legs and waistband, no chest): shorts, trousers, leggings… */
export const isBottomsTemplate = (templateId: string): boolean => garmentFamily(templateId) in PANTS_VARIANTS;

/** Rib-trimmed tops (hoodie, crew sweatshirt): body hem and sleeve hems are sewn to rib, not turned. */
export const isRibbedTop = (templateId: string): boolean => ['hoodie-pullover', 'sweatshirt'].includes(garmentFamily(templateId));

/** Pattern pieces and sewing for any parametric template (piece ids = 3D panel ids). */
export function patternFor(templateId: string, m: MeasurementValues): { pieces: PatternPiece[]; sewing: SewingRelationship[] } {
  const family = garmentFamily(templateId);
  const style = topStyle(templateId);
  const sleeves = style.sleeves !== false;
  if (family === 'hoodie-pullover') return { pieces: hoodiePatternPieces(m, style), sewing: hoodieSewingRelationships({ sleeves }) };
  if (family === 'sweatshirt') return { pieces: hoodiePatternPieces(m, { ...style, hood: false }), sewing: hoodieSewingRelationships({ hood: false, sleeves }) };
  const pv = PANTS_VARIANTS[family];
  if (pv) return { pieces: pantsPatternPieces(m, pv), sewing: pantsSewingRelationships() };
  return { pieces: tshirtPatternPieces(m, style), sewing: tshirtSewingRelationships({ sleeves }) };
}
