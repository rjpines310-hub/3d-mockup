/**
 * Parametric jersey bottoms (shorts, sweatpants, joggers) built from the pants pattern.
 *
 * Each leg piece is a grid in its own pattern coordinates (u: crotch/inseam edge → side seam, y: waist
 * seam → hem). Above the crotch the pieces wrap a quarter of the hip section each; below it the front
 * and back of a leg wrap that leg's tube; around the crotch the two mappings blend, so the front and
 * back rises run down between the legs into the inseams. Seams meet at identical positions, so the cloth
 * simulation welds them like the T-shirt's.
 */
import { buildGrid, computeNormals, smoothstep, clamp, lerp, v3, type Vec3 } from '@loomcad/geometry-engine';
import { legInnerSign, pantsPatternPieces, pantsShape, type LegShape, type PantsVariant } from '@loomcad/pattern-engine';
import type { DesignZone, MeasurementValues } from '@loomcad/shared-types';
import type { GarmentBuild, GarmentMeshPart } from './types';
import type { TshirtBuildOptions } from './tshirt';
import { atlasFromPieces, orientOutward, panelsFromPieces } from './tshirt';

/** Ramanujan perimeter of an ellipse with radii (1, k). */
const unitPerimeter = (k: number) => Math.PI * (3 * (1 + k) - Math.sqrt((3 + k) * (1 + 3 * k)));

/** Point at arc fraction f along an ellipse arc from angle t0 to t1 (radii a, b), by arc length. */
function arcPoint(a: number, b: number, t0: number, t1: number, f: number): [number, number] {
  const N = 48;
  const pts: [number, number][] = [];
  const len = [0];
  for (let i = 0; i <= N; i++) {
    const t = t0 + ((t1 - t0) * i) / N;
    pts.push([a * Math.cos(t), b * Math.sin(t)]);
    if (i) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  }
  const target = clamp(f, 0, 1) * len[N]!;
  let i = 1;
  while (i < N && len[i]! < target) i++;
  const s = (target - len[i - 1]!) / Math.max(len[i]! - len[i - 1]!, 1e-9);
  return [lerp(pts[i - 1]![0], pts[i]![0], s), lerp(pts[i - 1]![1], pts[i]![1], s)];
}

const PIECES = ['front-left', 'front-right', 'back-left', 'back-right'] as const;

export function buildPants(m: MeasurementValues, variant: PantsVariant, opts: TshirtBuildOptions = {}): GarmentBuild {
  const res = opts.resolution ?? 1;
  const hanger = opts.form === 'hanger';
  const shape = pantsShape(m, variant);
  const pieces = pantsPatternPieces(m, variant);
  const atlas = atlasFromPieces(pieces);
  const island = (id: string) => atlas.islands.find((i) => i.panelId === id)!;
  const toUv = (id: string, x: number, y: number): [number, number] => {
    const isl = island(id);
    return [(isl.left + isl.originX + x) / atlas.sizeCm, 1 - (isl.top + y) / atlas.sizeCm];
  };
  const { front, back } = shape;
  const L = front.length;
  const riseY = front.riseY;
  /** World height of pattern y (waist seam at the top). */
  const Y = (y: number) => L + 4 - y;
  // Hip section depth/width, leg section depth/width: worn (ghost) is round, on a hanger nearly flat.
  // Hung: fuller legs and seat (open tubes, depth ∝ girth so it follows the size), not pressed flat.
  const hipK = hanger ? 0.3 : 0.7;
  const legK = hanger ? 0.68 : 0.88;
  const width = (s: LegShape, y: number) => s.inner(y) + s.outer(y);
  const torsoAxes = (y: number) => {
    const P = 2 * (width(front, y) + width(back, y));
    const a = P / unitPerimeter(hipK);
    return { a, b: a * hipK };
  };
  const legAxes = (y: number) => {
    const P = width(front, Math.max(y, riseY)) + width(back, Math.max(y, riseY));
    const a = P / unitPerimeter(legK);
    return { a, b: a * legK };
  };
  const crotchA = legAxes(riseY).a;
  // Legs touch at the crotch and spread a little toward the hem.
  const legX = (y: number) => crotchA + Math.max(0, y - riseY) * (hanger ? 0.015 : 0.045);
  const legZ = (y: number) => (hanger ? 0 : -1.2 * smoothstep(riseY, L, y));
  const foldK = (opts.foldAmount ?? 1) * clamp(opts.shape?.drapeIntensity ?? 1, 0, 3);

  /** 3D point for leg-piece pattern coordinates (u ∈ [0,1] inner → side, y down from the waist seam). */
  const point = (piece: (typeof PIECES)[number], u: number, y: number): Vec3 => {
    const isFront = piece.startsWith('front');
    const sx = piece.endsWith('left') ? 1 : -1;
    const fz = isFront ? 1 : -1;
    // Torso: a quarter of the hip ellipse, CF/CB (u = 0) to the side seam (u = 1).
    const t = torsoAxes(Math.min(y, riseY));
    const [tx, tz] = arcPoint(t.a, t.b, Math.PI / 2, 0, u);
    // Leg: half the leg ellipse, inner point (u = 0) to the outer side (u = 1).
    const l = legAxes(y);
    const [lx, lz] = arcPoint(l.a, l.b, Math.PI, 0, u);
    const w = smoothstep(riseY - 10, riseY + 1.5, y);
    const X = lerp(tx, legX(y) + lx, w);
    const Z = lerp(tz * fz, legZ(y) + lz * fz, w);
    // Soft vertical hanging folds down the legs (continuous across the side seam: function of angle).
    const ang = Math.atan2(Z - legZ(y) * w, X - legX(y) * w);
    const fold = foldK * 0.35 * smoothstep(riseY, L, y) * Math.sin(5 * ang + 0.05 * y);
    const n: Vec3 = [Math.cos(ang), 0, Math.sin(ang)];
    return [sx * (X + n[0] * fold * w), Y(y), Z + n[2] * fold * w];
  };

  const parts: GarmentMeshPart[] = [];
  const COLS = Math.round(18 * res);
  const ROWS = Math.max(16, Math.round((L / 1.6) * res));
  // Rows denser around the crotch, where the shape changes fastest.
  const rowY = (j: number) => {
    const t = j / (ROWS - 1);
    return L * (t + 0.08 * Math.sin(Math.PI * t) * Math.sin(2 * Math.PI * t));
  };
  const grids: Record<string, Float32Array> = {};
  for (const id of PIECES) {
    const s = id.startsWith('front') ? front : back;
    const k = legInnerSign(id);
    const g = buildGrid(COLS, ROWS, (i, j) => {
      const u = i / (COLS - 1);
      const y = rowY(j);
      const x = lerp(k * s.inner(y), -k * s.outer(y), u);
      return { p: point(id, u, y), uv: toUv(id, x, y) };
    });
    orientOutward(g, [0, Y(riseY), 0]);
    parts.push({ id, kind: 'panel', panelId: id, ...g, normals: new Float32Array(0) });
    grids[id] = g.positions;
  }
  const at = (id: string, i: number, j: number): Vec3 => {
    const P = grids[id]!;
    const o = (j * COLS + i) * 3;
    return [P[o]!, P[o + 1]!, P[o + 2]!];
  };

  /** Band continuing a ring of edge vertices (same positions → welded), drawn in to `circ`. */
  const band = (id: string, ring: Vec3[], h: number, dirY: number, circ: number) => {
    const arc = [0];
    for (let k = 1; k < ring.length; k++) arc.push(arc[k - 1]! + v3.dist(ring[k]!, ring[k - 1]!));
    const total = arc[arc.length - 1]!;
    const c = v3.scale(ring.slice(0, -1).reduce((a, p) => v3.add(a, p), [0, 0, 0] as Vec3), 1 / (ring.length - 1));
    // A clip hanger stretches the waistband out nearly flat; worn, the elastic draws it in.
    const shrink = clamp(circ / Math.max(total, 1e-6), hanger && id === 'waistband' ? 0.93 : 0.6, 1);
    const halfW = circ / 2;
    const R = 5;
    const g = buildGrid(ring.length, R, (k, r) => {
      const t = r / (R - 1);
      const q = ring[k]!;
      const f = lerp(1, shrink, smoothstep(0, 0.4, t));
      const p: Vec3 = r === 0 ? q : [c[0] + (q[0] - c[0]) * f, q[1] + dirY * h * t, c[2] + (q[2] - c[2]) * f];
      return { p, uv: toUv(id, -halfW + (2 * halfW * arc[k]!) / total, h * t) };
    });
    orientOutward(g, c);
    parts.push({ id, kind: 'panel', panelId: id, ...g, normals: new Float32Array(0) });
  };

  // ── waistband: from the four top edges, starting at centre back ──
  {
    const ring: Vec3[] = [];
    const push = (id: string, from: number, to: number, skipFirst: boolean) => {
      const step = from < to ? 1 : -1;
      for (let i = from; i !== to + step; i += step) {
        if (skipFirst && i === from) continue;
        ring.push(at(id, i, 0));
      }
    };
    push('back-left', 0, COLS - 1, false);
    push('front-left', COLS - 1, 0, true);
    push('front-right', 0, COLS - 1, true);
    push('back-right', COLS - 1, 0, true);
    ring[ring.length - 1] = ring[0]!;
    band('waistband', ring, shape.waistbandHeight, 1, 4 * shape.waistHalf / 2);
  }

  // ── joggers: rib cuffs below each leg ──
  if (shape.cuff) {
    for (const side of ['left', 'right'] as const) {
      const ring: Vec3[] = [];
      for (let i = 0; i < COLS; i++) ring.push(at(`front-${side}`, i, ROWS - 1));
      for (let i = COLS - 2; i >= 0; i--) ring.push(at(`back-${side}`, i, ROWS - 1));
      band(`cuff-${side}`, ring, shape.cuff.height, -1, 2 * shape.cuff.halfWidth);
    }
  }

  const panelParts = parts.filter((p) => p.kind === 'panel');
  computeNormals(panelParts).forEach((n, i) => (panelParts[i]!.normals = n));

  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of parts)
    for (let k = 0; k < p.positions.length; k += 3) {
      minX = Math.min(minX, p.positions[k]!); maxX = Math.max(maxX, p.positions[k]!);
      minY = Math.min(minY, p.positions[k + 1]!); maxY = Math.max(maxY, p.positions[k + 1]!);
      minZ = Math.min(minZ, p.positions[k + 2]!); maxZ = Math.max(maxZ, p.positions[k + 2]!);
    }

  const templateId = variant;
  return {
    templateId,
    parts,
    atlas,
    panels: panelsFromPieces(pieces),
    zones: pantsZones(front, back, L),
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
    waist: { topY: maxY, seamY: Y(0), hipHalf: torsoAxes(front.hipY).a, legX: crotchA, crotchY: Y(riseY) },
  };
}

function pantsZones(front: LegShape, back: LegShape, L: number): DesignZone[] {
  const z: DesignZone[] = [];
  for (const side of ['left', 'right'] as const) {
    const k = legInnerSign(`front-${side}`);
    const fx = -k * front.outer(front.riseY + 6) * 0.35;
    z.push({ id: `front-${side}`, name: `Front ${side} leg`, panelId: `front-${side}`, bounds: { x0: -front.outer(front.riseY) + 2, x1: front.outer(front.riseY) - 2, y0: 3, y1: L - 3 }, defaultWidth: 8, anchor: { x: fx, y: Math.min(front.riseY + 8, L * 0.55) } });
    const kb = legInnerSign(`back-${side}`);
    z.push({ id: `back-${side}`, name: `Back ${side}`, panelId: `back-${side}`, bounds: { x0: -back.outer(back.riseY) + 2, x1: back.outer(back.riseY) - 2, y0: 3, y1: L - 3 }, defaultWidth: 8, anchor: { x: -kb * back.outer(back.hipY) * 0.3, y: back.hipY + 4 } });
  }
  return z;
}
