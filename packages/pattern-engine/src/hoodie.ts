/**
 * Pullover hoodie pattern: T-shirt-style body and set-in long sleeves, plus a two-piece hood, kangaroo
 * pocket, rib cuffs and a rib waistband. Every piece here is also a printable 3D panel (same id, same
 * panel-local cm: x from the piece centre line, y down from the top).
 */
import { clamp, type Vec2 } from '@loomcad/geometry-engine';
import type { MeasurementValues } from '@loomcad/shared-types';
import { getSchema } from '@loomcad/measurement-engine';
import { PLACKET, tshirtBodyShape, tshirtSleeveShape, type PatternEdge, type PatternPiece, type SewingRelationship, type TopStyle, type TshirtBodyShape } from './index';
import { buildPiece, sample } from './piece';

/** Rib height (cm) of the hoodie's cuffs and waistband. */
export const hoodieRib = (m: MeasurementValues) => m.ribbingHeight ?? 6;

/**
 * The body and sleeve measurements the T-shirt shape functions need for a hoodie: the body stops above
 * the waistband and hangs straight (the rib draws it in), the sleeve stops above the cuff and is wider
 * there than the cuff (gathered into it).
 */
export function hoodieShellMeasurements(m: MeasurementValues): MeasurementValues {
  const rib = hoodieRib(m);
  const chest = m.chestWidth ?? 57;
  return {
    ...m,
    bodyLength: (m.bodyLength ?? 69) - rib,
    waistWidth: Math.max(m.waistWidth ?? chest, chest * 0.96),
    hemWidth: Math.max(m.hemWidth ?? chest, chest * 0.96),
    sleeveLength: (m.sleeveLength ?? 63) - rib,
    sleeveOpening: Math.min(Math.max(m.sleeveOpening ?? 10.5, (m.cuffWidth ?? 8.5) * 1.4), m.sleeveWidth ?? 21),
    backNeckDepth: m.backNeckDepth ?? 2.5,
    collarHeight: 0,
  };
}

/** Length of one side of the neckline (centre front → centre back), cm. */
export function halfNecklineLength(body: TshirtBodyShape): number {
  const len = (side: 'front' | 'back') => {
    let s = 0;
    const N = 40;
    for (let i = 1; i <= N; i++) {
      const x0 = (body.neckHalf * (i - 1)) / N, x1 = (body.neckHalf * i) / N;
      s += Math.hypot(x1 - x0, body.topY(x1, side) - body.topY(x0, side));
    }
    return s;
  };
  return len('front') + len('back');
}

export interface HoodShape {
  /** Width (face edge → back seam) and height (top → neck), cm. */
  W: number;
  H: number;
  /** Neck edge length (= one side of the neckline). */
  Ln: number;
  /** Right boundary x (back seam) of the piece at height y; the face edge is x = -W/2. */
  xRight(y: number): number;
}

export function hoodShape(m: MeasurementValues, body: TshirtBodyShape): HoodShape {
  const W = m.hoodWidth ?? 24.5;
  const H = m.hoodHeight ?? 35.5;
  const Ln = halfNecklineLength(body);
  const R = W * 0.5;
  const yb = H * 0.68;
  const xN = clamp(-W / 2 + Ln, -W / 2 + 4, W / 2 + 6);
  const xRight = (y: number) => {
    if (y < R) return W / 2 - R + Math.sqrt(Math.max(0, R * R - (R - y) * (R - y)));
    if (y <= yb) return W / 2;
    const t = clamp((y - yb) / (H - yb), 0, 1);
    return W / 2 - (W / 2 - xN) * (1 - Math.sqrt(Math.max(0, 1 - t * t)));
  };
  return { W, H, Ln, xRight };
}

export interface PocketShape {
  top: number;
  bottom: number;
  height: number;
  /** Half width at depth y below the pocket top. */
  halfWidth(y: number): number;
  /** Height of the sewn vertical part of each side above the bottom. */
  sideSewn: number;
}

export function pocketShape(m: MeasurementValues): PocketShape {
  const top = m.pocketWidth ?? 29;
  const bottom = top + 10;
  const height = m.pocketHeight ?? 18.5;
  const sideSewn = Math.min(5, height * 0.3);
  const halfWidth = (y: number) => (y >= height - sideSewn ? bottom / 2 : top / 2 + ((bottom - top) / 2) * clamp(y / (height - sideSewn), 0, 1));
  return { top, bottom, height, halfWidth, sideSewn };
}

const N = 24;
const mirrorX = (pts: Vec2[]) => pts.map(([x, y]) => [-x, y] as Vec2).reverse();

function bandPiece(id: string, name: string, halfW: number, h: number, sa: number): PatternPiece {
  const edges: PatternEdge[] = [
    { id: 'seam', name: 'Sewn edge', points: sample(8, (t) => [-halfW + 2 * halfW * t, 0]), seamAllowance: sa },
    { id: 'join-right', name: 'Join', points: sample(2, (t) => [halfW, h * t]), seamAllowance: sa },
    { id: 'fold', name: 'Fold', points: sample(8, (t) => [halfW - 2 * halfW * t, h]), seamAllowance: 0 },
    { id: 'join-left', name: 'Join', points: sample(2, (t) => [-halfW, h * (1 - t)]), seamAllowance: sa },
  ];
  return buildPiece(id, name, 1, edges, [], [[0, 0.5], [0, h - 0.5]]);
}

/** Half-length (cm) of a crew rib neckband: a little shorter than the neckline, so it lies flat. */
export const neckbandHalf = (body: TshirtBodyShape) => halfNecklineLength(body) * 0.92;

/** Length (cm) of a centre-front placket / zipper strip from the front neck: short (polo, henley) or full. */
export function placketLength(body: TshirtBodyShape, style: TopStyle): number {
  const top = body.topY(0, 'front');
  return style.placket === 'short' ? Math.min(PLACKET.shortLength, body.length - top - 4) : body.length - top - 0.5;
}

/**
 * Style pieces beyond the body and sleeves: the neck finish (collar, or a rib neckband when `neck`) and
 * the centre-front placket or zipper strip.
 */
export function styleExtraPieces(m: MeasurementValues, body: TshirtBodyShape, style: TopStyle, collarH: number, sa: number, neck = true): PatternPiece[] {
  const out: PatternPiece[] = [];
  if (style.collar) {
    const name = style.collar === 'polo' ? 'Polo collar' : style.collar === 'stand' ? 'Stand collar' : 'Shirt collar';
    out.push(bandPiece('collar', name, halfNecklineLength(body), collarH, sa));
  } else if (neck) out.push(bandPiece('neckband', 'Neckband', neckbandHalf(body), collarH, sa));
  if (style.placket) {
    const zip = style.closure === 'zip';
    out.push(bandPiece(zip ? 'zipper' : 'placket', zip ? 'Zipper' : style.closure === 'snaps' ? 'Snap placket' : 'Button placket', PLACKET[style.closure ?? 'buttons'] / 2, placketLength(body, style), 1));
  }
  return out;
}

/**
 * Pullover top with rib cuffs and waistband. `hood: false` is the crew sweatshirt: no hood or pocket,
 * a rib neckband (collarHeight tall) sewn onto the neckline instead. Style details (collar, placket,
 * sleeveless, no pocket) add or drop pieces.
 */
export function hoodiePatternPieces(m: MeasurementValues, opts: TopStyle = {}): PatternPiece[] {
  const hooded = opts.hood !== false;
  const pocketed = hooded && opts.pocket !== false;
  const sleeved = opts.sleeves !== false;
  const sa = getSchema('hoodie-pullover').seamAllowances;
  const shell = hoodieShellMeasurements(m);
  const body = tshirtBodyShape(shell);
  const sleeve = tshirtSleeveShape(shell);
  const rib = hoodieRib(m);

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
    const R = side === 'front' ? 'left' : 'right';
    const L = side === 'front' ? 'right' : 'left';
    const edges: PatternEdge[] = [
      { id: 'neck', name: hooded ? 'Neckline (hood)' : 'Neckline (rib)', points: neck, seamAllowance: sa.neck! },
      { id: `shoulder-${R}`, name: `Shoulder (${R})`, points: shoulderR, seamAllowance: sa.shoulder! },
      { id: `armhole-${R}`, name: `Armhole (${R})`, points: armholeR, seamAllowance: sa.armhole! },
      { id: `side-${R}`, name: `Side seam (${R})`, points: sideR, seamAllowance: sa.side! },
      { id: 'hem', name: 'Waistband seam', points: hem, seamAllowance: sa.hem! },
      { id: `side-${L}`, name: `Side seam (${L})`, points: mirrorX(sideR), seamAllowance: sa.side! },
      { id: `armhole-${L}`, name: `Armhole (${L})`, points: mirrorX(armholeR), seamAllowance: sa.armhole! },
      { id: `shoulder-${L}`, name: `Shoulder (${L})`, points: mirrorX(shoulderR), seamAllowance: sa.shoulder! },
    ];
    return buildPiece(side, side === 'front' ? 'Front body' : 'Back body', 1, edges, [{ edgeId: 'neck', at: [0, body.topY(0, side)], label: side === 'front' ? 'CF' : 'CB' }], [[0, body.armholeY], [0, length - 6]]);
  };

  const sleevePiece = (wearerSide: 'left' | 'right'): PatternPiece => {
    const hw = sleeve.capWidth / 2;
    const cap = sample(N, (t) => {
      const x = -hw + 2 * hw * t;
      return [x, sleeve.topY(x)];
    });
    const underR = sample(8, (t) => {
      const y = sleeve.capHeight + (sleeve.length - sleeve.capHeight) * t;
      return [sleeve.halfWidth(y), y];
    });
    const hem = sample(6, (t) => [sleeve.openingWidth / 2 - sleeve.openingWidth * t, sleeve.length]);
    const edges: PatternEdge[] = [
      { id: 'cap', name: 'Sleeve cap', points: cap, seamAllowance: sa.armhole! },
      { id: 'underarm-back', name: 'Underarm (back)', points: underR, seamAllowance: sa.side! },
      { id: 'hem', name: 'Cuff seam', points: hem, seamAllowance: sa.sleeveHem! },
      { id: 'underarm-front', name: 'Underarm (front)', points: mirrorX(underR), seamAllowance: sa.side! },
    ];
    return buildPiece(`sleeve-${wearerSide}`, `Sleeve (${wearerSide})`, 1, edges, [{ edgeId: 'cap', at: [0, 0], label: 'shoulder' }], [[0, sleeve.capHeight], [0, sleeve.length - 2]], wearerSide === 'right');
  };

  const hood = hoodShape(m, body);
  const hoodPiece = (wearerSide: 'left' | 'right'): PatternPiece => {
    const { W, H, xRight } = hood;
    const top = sample(8, (t) => [-W / 2 + (xRight(0) + W / 2) * t, 0]);
    const back = sample(40, (t) => [xRight(H * t), H * t]);
    const neck = sample(12, (t) => [xRight(H) - (xRight(H) + W / 2) * t, H]);
    const face = sample(10, (t) => [-W / 2, H * (1 - t)]);
    let edges: PatternEdge[] = [
      { id: 'centre', name: 'Centre seam', points: [...top.slice(0, -1), ...back], seamAllowance: sa.hood! },
      { id: 'neck', name: 'Neck seam', points: neck, seamAllowance: sa.hood! },
      { id: 'face', name: 'Face opening', points: face, seamAllowance: 2 },
    ];
    // The right half is the mirror image (seen from outside the face edge is on the right).
    if (wearerSide === 'right') edges = edges.reverse().map((e) => ({ ...e, points: mirrorX(e.points) }));
    return buildPiece(`hood-${wearerSide}`, `Hood (${wearerSide})`, 1, edges, [], [[0, 3], [0, H - 3]], wearerSide === 'right');
  };

  const pocket = pocketShape(m);
  const pocketPiece = (): PatternPiece => {
    const { height: h, halfWidth, sideSewn } = pocket;
    const yo = h - sideSewn;
    const edges: PatternEdge[] = [
      { id: 'top', name: 'Top (sewn)', points: sample(8, (t) => [-halfWidth(0) + 2 * halfWidth(0) * t, 0]), seamAllowance: 1 },
      { id: 'opening-right', name: 'Hand opening', points: sample(8, (t) => [halfWidth(yo * t), yo * t]), seamAllowance: 1 },
      { id: 'side-right', name: 'Side (sewn)', points: sample(2, (t) => [halfWidth(h), yo + sideSewn * t]), seamAllowance: 1 },
      { id: 'bottom', name: 'Bottom (into waistband seam)', points: sample(8, (t) => [halfWidth(h) - 2 * halfWidth(h) * t, h]), seamAllowance: 1 },
      { id: 'side-left', name: 'Side (sewn)', points: sample(2, (t) => [-halfWidth(h), h - sideSewn * t]), seamAllowance: 1 },
      { id: 'opening-left', name: 'Hand opening', points: sample(8, (t) => [-halfWidth(yo * (1 - t)), yo * (1 - t)]), seamAllowance: 1 },
    ];
    return buildPiece('pocket', 'Kangaroo pocket', 1, edges, [], [[0, 1], [0, h - 1]]);
  };

  return [
    bodyPiece('front'),
    bodyPiece('back'),
    ...(sleeved ? [sleevePiece('left'), sleevePiece('right')] : []),
    ...(hooded ? [hoodPiece('left'), hoodPiece('right')] : []),
    ...(pocketed ? [pocketPiece()] : []),
    ...styleExtraPieces(m, body, opts, m.collarHeight ?? 2.5, sa.neck!, !hooded),
    ...(sleeved ? [bandPiece('cuff-left', 'Cuff (left)', m.cuffWidth ?? 8.5, rib, sa.sleeveHem!), bandPiece('cuff-right', 'Cuff (right)', m.cuffWidth ?? 8.5, rib, sa.sleeveHem!)] : []),
    bandPiece('waistband', 'Waistband', m.hemWidth ?? 49, rib, sa.hem!),
  ];
}

export function hoodieSewingRelationships(opts: { hood?: boolean; sleeves?: boolean } = {}): SewingRelationship[] {
  const overlock = { type: '4-thread overlock' as const, spi: 12 };
  const rel = (id: string, ap: string, ae: string, bp: string, be: string, direction: 'same' | 'reversed'): SewingRelationship => ({
    id,
    a: { pieceId: ap, edgeId: ae },
    b: { pieceId: bp, edgeId: be },
    direction,
    stitch: overlock,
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
    ...(opts.hood !== false ? [rel('hood-centre', 'hood-left', 'centre', 'hood-right', 'centre', 'same')] : []),
  ];
}
