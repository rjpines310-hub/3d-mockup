/**
 * Elastic-waist jersey bottoms (shorts, sweatpants, joggers): four leg pieces (front/back × left/right),
 * a waistband, and rib cuffs for joggers. Piece-local cm: y = 0 at the waistband seam, +y down;
 * x = 0 on the leg crease line, +x to the viewer's right seen from outside.
 */
import { clamp, smoothPiecewise, type Vec2 } from '@loomcad/geometry-engine';
import type { MeasurementValues } from '@loomcad/shared-types';
import type { PatternEdge, PatternPiece, SewingRelationship } from './index';
import { buildPiece, sample } from './piece';

export type PantsVariant = 'shorts' | 'sweatpants' | 'joggers';

export interface LegShape {
  /** Leg piece length (waistband seam → hem or cuff seam). */
  length: number;
  /** Crotch depth below the waistband seam. */
  riseY: number;
  /** Height of the hip line (where the crotch curve meets the straight centre seam). */
  hipY: number;
  /** Crotch extension (how far the fork reaches past the centre seam). */
  ext: number;
  /** Inner (crotch / inseam) edge, as a distance from the crease line (positive). */
  inner(y: number): number;
  /** Outer (side seam) edge distance from the crease line. */
  outer(y: number): number;
}

export interface PantsShape {
  front: LegShape;
  back: LegShape;
  waistbandHeight: number;
  /** Relaxed waistband half width (flat), cm. */
  waistHalf: number;
  /** Joggers: rib cuff height and relaxed half width. */
  cuff: { height: number; halfWidth: number } | null;
}

export function pantsShape(m: MeasurementValues, variant: PantsVariant): PantsShape {
  const hipC = 2 * (m.hip ?? 52);
  const wb = m.waistbandHeight ?? 4;
  const cuff = variant === 'joggers' ? { height: 7, halfWidth: Math.max(8, (m.legOpening ?? 18.5) * 0.78) } : null;
  const length = (m.outseam ?? 105) - wb - (cuff?.height ?? 0);
  const riseY = clamp((m.rise ?? 26.5) - wb, 12, length - 6);
  const hipY = riseY * 0.42;
  const thighC = 2 * (m.thigh ?? 32);
  const kneeC = 2 * (m.knee ?? Math.min(m.thigh ?? 32, (m.legOpening ?? 18.5) * 1.15));
  // Joggers: the leg is gathered into the cuff, so it ends wider than the cuff.
  const openC = 2 * (cuff ? Math.max(m.legOpening ?? 18.5, cuff.halfWidth * 1.35) : m.legOpening ?? 18.5);
  const leg = (side: 'front' | 'back'): LegShape => {
    const k = side === 'front' ? -1 : 1;
    const quarter = hipC / 4 + k;
    const ext = hipC * (side === 'front' ? 0.045 : 0.1);
    const crotchW = quarter + ext;
    const kneeY = riseY + (length - riseY) * 0.48;
    const pts: Vec2[] = [[riseY, crotchW], [riseY + 3, Math.min(crotchW, thighC / 2 + k * 1.5)]];
    if (kneeY < length - 4) pts.push([kneeY, kneeC / 2 + k]);
    pts.push([length, openC / 2 + k]);
    const width = (y: number) => (y <= riseY ? crotchW : smoothPiecewise(pts, y));
    const outer = (y: number) => width(Math.max(y, riseY)) / 2;
    const inner = (y: number) => {
      if (y >= riseY) return width(y) / 2;
      // Crotch curve: horizontal at the fork, vertical at the hip line, straight above.
      const t = clamp((riseY - y) / Math.max(riseY - hipY, 1e-6), 0, 1);
      return crotchW / 2 - ext * Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
    };
    return { length, riseY, hipY, ext, inner, outer };
  };
  return { front: leg('front'), back: leg('back'), waistbandHeight: wb, waistHalf: m.waist ?? 40, cuff };
}

/**
 * Leg pieces: which side of the piece (seen from outside) the crotch is on. Front-left and back-right
 * have the crotch on the viewer's left (−x); front-right and back-left on the right (+x).
 */
export const legInnerSign = (id: string) => (id === 'front-left' || id === 'back-right' ? -1 : 1);

function legPiece(id: string, name: string, s: LegShape): PatternPiece {
  const k = legInnerSign(id); // inner edge at x = k·inner(y)
  const L = s.length;
  const X = (inner: boolean, y: number): Vec2 => [inner ? k * s.inner(y) : -k * s.outer(y), y];
  // Built with the inner edge at −x, then mirrored if needed so the outline stays clockwise.
  const waist = sample(8, (t) => {
    const a = X(true, 0), b = X(false, 0);
    return [a[0] + (b[0] - a[0]) * t, 0];
  });
  const side = sample(24, (t) => X(false, L * t));
  const hem = sample(8, (t) => {
    const a = X(false, L), b = X(true, L);
    return [a[0] + (b[0] - a[0]) * t, L];
  });
  const inseam = sample(16, (t) => X(true, L - (L - s.riseY) * t));
  const crotch = sample(20, (t) => X(true, s.riseY * (1 - t)));
  let edges: PatternEdge[] = [
    { id: 'waist', name: 'Waistband seam', points: waist, seamAllowance: 1 },
    { id: 'side', name: 'Side seam', points: side, seamAllowance: 1.5 },
    { id: 'hem', name: 'Hem', points: hem, seamAllowance: 3 },
    { id: 'inseam', name: 'Inseam', points: inseam, seamAllowance: 1.5 },
    { id: 'crotch', name: id.startsWith('front') ? 'Front rise' : 'Back rise', points: crotch, seamAllowance: 1 },
  ];
  // Inner edge on the right (+x): the edge order above runs anticlockwise; reverse it.
  if (k > 0) edges = edges.reverse().map((e) => ({ ...e, points: [...e.points].reverse() }));
  return buildPiece(id, name, 1, edges, [], [[0, s.riseY + 2], [0, L - 4]]);
}

function band(id: string, name: string, halfW: number, h: number): PatternPiece {
  const edges: PatternEdge[] = [
    { id: 'seam', name: 'Sewn edge', points: sample(8, (t) => [-halfW + 2 * halfW * t, 0]), seamAllowance: 1 },
    { id: 'join-right', name: 'Join', points: sample(2, (t) => [halfW, h * t]), seamAllowance: 1 },
    { id: 'fold', name: 'Fold', points: sample(8, (t) => [halfW - 2 * halfW * t, h]), seamAllowance: 0 },
    { id: 'join-left', name: 'Join', points: sample(2, (t) => [-halfW, h * (1 - t)]), seamAllowance: 1 },
  ];
  return buildPiece(id, name, 1, edges, [], [[0, 0.5], [0, h - 0.5]]);
}

export function pantsPatternPieces(m: MeasurementValues, variant: PantsVariant): PatternPiece[] {
  const s = pantsShape(m, variant);
  const pieces = [
    legPiece('front-left', 'Front leg (left)', s.front),
    legPiece('front-right', 'Front leg (right)', s.front),
    legPiece('back-left', 'Back leg (left)', s.back),
    legPiece('back-right', 'Back leg (right)', s.back),
    band('waistband', 'Waistband', s.waistHalf, s.waistbandHeight),
  ];
  if (s.cuff) pieces.push(band('cuff-left', 'Cuff (left)', s.cuff.halfWidth, s.cuff.height), band('cuff-right', 'Cuff (right)', s.cuff.halfWidth, s.cuff.height));
  return pieces;
}

export function pantsSewingRelationships(): SewingRelationship[] {
  const overlock = { type: '4-thread overlock' as const, spi: 12 };
  const rel = (id: string, ap: string, ae: string, bp: string, be: string): SewingRelationship => ({ id, a: { pieceId: ap, edgeId: ae }, b: { pieceId: bp, edgeId: be }, direction: 'reversed', stitch: overlock });
  return [
    rel('side-left', 'front-left', 'side', 'back-left', 'side'),
    rel('side-right', 'front-right', 'side', 'back-right', 'side'),
    rel('inseam-left', 'front-left', 'inseam', 'back-left', 'inseam'),
    rel('inseam-right', 'front-right', 'inseam', 'back-right', 'inseam'),
    rel('front-rise', 'front-left', 'crotch', 'front-right', 'crotch'),
    rel('back-rise', 'back-left', 'crotch', 'back-right', 'crotch'),
  ];
}
