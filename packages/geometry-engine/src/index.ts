/**
 * @loomcad/geometry-engine
 * Small, dependency-free computational geometry toolkit used by the garment and pattern engines.
 * Deliberately independent from Three.js so it can run in workers, on the server and in tests.
 */

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

// ───────────────────────────── scalar helpers ─────────────────────────────

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export const degToRad = (d: number) => (d * Math.PI) / 180;
export const radToDeg = (r: number) => (r * 180) / Math.PI;

/** Piecewise-linear interpolation through sorted (x, y) control points, smoothed with smoothstep per span. */
export function smoothPiecewise(points: ReadonlyArray<Vec2>, x: number): number {
  if (points.length === 0) throw new Error('smoothPiecewise: no points');
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (x >= a[0] && x <= b[0]) {
      const t = smoothstep(a[0], b[0], x);
      return lerp(a[1], b[1], t);
    }
  }
  return last[1];
}

// ───────────────────────────── vectors ─────────────────────────────

export const v3 = {
  add: (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: Vec3) => Math.hypot(a[0], a[1], a[2]),
  dist: (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  normalize: (a: Vec3): Vec3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)],
};

export const v2 = {
  sub: (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]],
  add: (a: Vec2, b: Vec2): Vec2 => [a[0] + b[0], a[1] + b[1]],
  scale: (a: Vec2, s: number): Vec2 => [a[0] * s, a[1] * s],
  len: (a: Vec2) => Math.hypot(a[0], a[1]),
  /** Rotate by `rad` in a y-down coordinate system (clockwise on screen for positive angles). */
  rotate: (a: Vec2, rad: number): Vec2 => {
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [a[0] * c - a[1] * s, a[0] * s + a[1] * c];
  },
};

// ───────────────────────────── superellipse cross-sections ─────────────────────────────

/**
 * A garment/body cross-section modelled as a superellipse |x/a|^n + |z/b|^n = 1.
 * Parameterised by θ ∈ [-π, π] where θ = 0 is centre-front (x = 0, z = +b),
 * θ = +π/2 is the +x side, θ = ±π is centre-back.
 *
 * Arc length is pre-tabulated for the unit shape (a = 1, b = aspect) so that a horizontal
 * pattern distance can be mapped onto the section *isometrically* (no stretch).
 */
export class SuperellipseSection {
  private readonly thetas: Float64Array;
  private readonly arcs: Float64Array;
  /** Arc length from centre-front to the side (θ = π/2) for a = 1. */
  readonly quarterArc: number;

  constructor(
    readonly aspect: number,
    readonly exponent: number,
    private readonly samples = 512,
  ) {
    this.thetas = new Float64Array(samples + 1);
    this.arcs = new Float64Array(samples + 1);
    let prev = this.unitPoint(0);
    let acc = 0;
    for (let i = 0; i <= samples; i++) {
      const th = (i / samples) * (Math.PI / 2);
      const p = this.unitPoint(th);
      acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      this.thetas[i] = th;
      this.arcs[i] = acc;
      prev = p;
    }
    this.quarterArc = acc;
  }

  /** Point (x, z) on the unit section (a = 1, b = aspect). */
  unitPoint(theta: number): Vec2 {
    const e = 2 / this.exponent;
    const s = Math.sin(theta);
    const c = Math.cos(theta);
    return [Math.sign(s) * Math.pow(Math.abs(s), e), this.aspect * Math.sign(c) * Math.pow(Math.abs(c), e)];
  }

  /** Semi-axis `a` such that the half perimeter (front half) equals `halfPerimeter`. */
  semiAxisForHalfPerimeter(halfPerimeter: number): number {
    return halfPerimeter / (2 * this.quarterArc);
  }

  /**
   * Map a signed arc distance from centre-front (cm) to a point on a section with semi-axis `a`.
   * |arc| may not exceed a * quarterArc (the side seam).
   */
  pointAtArc(a: number, arc: number): { x: number; z: number; nx: number; nz: number } {
    const unitArc = clamp(Math.abs(arc) / a, 0, this.quarterArc);
    // binary search the tabulated arc lengths
    let lo = 0;
    let hi = this.samples;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.arcs[mid]! < unitArc) lo = mid;
      else hi = mid;
    }
    const a0 = this.arcs[lo]!;
    const a1 = this.arcs[hi]!;
    const t = a1 > a0 ? (unitArc - a0) / (a1 - a0) : 0;
    const theta = lerp(this.thetas[lo]!, this.thetas[hi]!, t) * Math.sign(arc || 1);
    const p = this.unitPoint(theta);
    // Outward normal from implicit gradient.
    const n = this.exponent;
    const gx = Math.sign(p[0]) * Math.pow(Math.abs(p[0]) + 1e-9, n - 1);
    const gz = (Math.sign(p[1]) * Math.pow(Math.abs(p[1] / this.aspect) + 1e-9, n - 1)) / this.aspect;
    const gl = Math.hypot(gx, gz) || 1;
    return { x: p[0] * a, z: p[1] * a, nx: gx / gl, nz: gz / gl };
  }
}

// ───────────────────────────── polylines ─────────────────────────────

export function polylineLength(points: ReadonlyArray<Vec3>, closed = false): number {
  let l = 0;
  for (let i = 1; i < points.length; i++) l += v3.dist(points[i - 1]!, points[i]!);
  if (closed && points.length > 1) l += v3.dist(points[points.length - 1]!, points[0]!);
  return l;
}

/** Resample an open polyline into `count` points evenly spaced by arc length (endpoints kept). */
export function resamplePolyline(points: ReadonlyArray<Vec3>, count: number): Vec3[] {
  if (points.length < 2 || count < 2) return points.slice(0, count) as Vec3[];
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1]! + v3.dist(points[i - 1]!, points[i]!));
  const total = cum[cum.length - 1]!;
  const out: Vec3[] = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const target = (k / (count - 1)) * total;
    while (seg < cum.length - 2 && cum[seg + 1]! < target) seg++;
    const s0 = cum[seg]!;
    const s1 = cum[seg + 1]!;
    const t = s1 > s0 ? (target - s0) / (s1 - s0) : 0;
    out.push(v3.lerp(points[seg]!, points[seg + 1]!, clamp(t, 0, 1)));
  }
  return out;
}

// ───────────────────────────── meshes ─────────────────────────────

export interface IndexedMesh {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

/**
 * Build a structured grid mesh (cols × rows vertices) from a vertex callback.
 * Triangles are wound counter-clockwise when column index increases to the right and
 * row index increases downward as seen from the front face.
 */
export function buildGrid(
  cols: number,
  rows: number,
  vertex: (i: number, j: number) => { p: Vec3; uv: Vec2 },
): { positions: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const k = j * cols + i;
      const { p, uv } = vertex(i, j);
      positions[k * 3] = p[0];
      positions[k * 3 + 1] = p[1];
      positions[k * 3 + 2] = p[2];
      uvs[k * 2] = uv[0];
      uvs[k * 2 + 1] = uv[1];
    }
  }
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let t = 0;
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i;
      const b = (j + 1) * cols + i;
      const c = j * cols + i + 1;
      const d = (j + 1) * cols + i + 1;
      indices[t++] = a;
      indices[t++] = b;
      indices[t++] = c;
      indices[t++] = c;
      indices[t++] = b;
      indices[t++] = d;
    }
  }
  return { positions, uvs, indices };
}

/**
 * Area-weighted vertex normals. Vertices whose positions coincide (within `weldEpsilon`)
 * share an averaged normal, which hides shading creases at seams between panels.
 */
export function computeNormals(
  meshes: ReadonlyArray<{ positions: Float32Array; indices: Uint32Array }>,
  weldEpsilon = 1e-3,
): Float32Array[] {
  const out = meshes.map((m) => new Float32Array(m.positions.length));
  for (let mi = 0; mi < meshes.length; mi++) {
    const { positions: p, indices: idx } = meshes[mi]!;
    const n = out[mi]!;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t]! * 3;
      const b = idx[t + 1]! * 3;
      const c = idx[t + 2]! * 3;
      const e1x = p[b]! - p[a]!, e1y = p[b + 1]! - p[a + 1]!, e1z = p[b + 2]! - p[a + 2]!;
      const e2x = p[c]! - p[a]!, e2y = p[c + 1]! - p[a + 1]!, e2z = p[c + 2]! - p[a + 2]!;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      for (const v of [a, b, c]) {
        n[v] = n[v]! + nx;
        n[v + 1] = n[v + 1]! + ny;
        n[v + 2] = n[v + 2]! + nz;
      }
    }
  }
  // weld
  const inv = 1 / weldEpsilon;
  const buckets = new Map<string, Array<[number, number]>>();
  meshes.forEach((m, mi) => {
    for (let v = 0; v < m.positions.length; v += 3) {
      const key = `${Math.round(m.positions[v]! * inv)},${Math.round(m.positions[v + 1]! * inv)},${Math.round(m.positions[v + 2]! * inv)}`;
      let list = buckets.get(key);
      if (!list) buckets.set(key, (list = []));
      list.push([mi, v]);
    }
  });
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    let sx = 0, sy = 0, sz = 0;
    for (const [mi, v] of list) {
      const n = out[mi]!;
      sx += n[v]!;
      sy += n[v + 1]!;
      sz += n[v + 2]!;
    }
    for (const [mi, v] of list) {
      const n = out[mi]!;
      n[v] = sx;
      n[v + 1] = sy;
      n[v + 2] = sz;
    }
  }
  for (const n of out) {
    for (let v = 0; v < n.length; v += 3) {
      const l = Math.hypot(n[v]!, n[v + 1]!, n[v + 2]!) || 1;
      n[v] = n[v]! / l;
      n[v + 1] = n[v + 1]! / l;
      n[v + 2] = n[v + 2]! / l;
    }
  }
  return out;
}

/**
 * Sweep a closed elliptical profile along a closed loop of points (for rib bands, hems, cuffs).
 * `exponent` > 2 squares the profile off (superellipse): a folded band keeps its thickness up to its
 * edge, so the garment wall entering it stays hidden.
 */
export interface TubeProfile {
  radiusA: number;
  radiusB: number;
  segments: number;
  exponent?: number;
}

/** Everything needed to rebuild a swept tube around a moved loop (see sweepTubePositions). */
export interface TubeSweep {
  loop: Vec3[];
  /** Per loop point: cross-section axes and offset of the profile centre from the loop point. */
  frames: { a: Vec3; b: Vec3; offset: Vec3 }[];
  profile: TubeProfile;
}

export function sweepTube(
  loop: ReadonlyArray<Vec3>,
  profile: TubeProfile,
  frame: (i: number, tangent: Vec3) => { a: Vec3; b: Vec3; offset?: Vec3 },
  uvRegion: { u0: number; v0: number; u1: number; v1: number },
): { positions: Float32Array; uvs: Float32Array; indices: Uint32Array; sweep: TubeSweep } {
  const n = loop.length;
  const seg = profile.segments;
  const cols = n + 1; // duplicate first ring for UV seam
  const rows = seg + 1;
  const frames = loop.map((_, i) => {
    const prev = loop[(i - 1 + n) % n]!;
    const next = loop[(i + 1) % n]!;
    const f = frame(i, v3.normalize(v3.sub(next, prev)));
    return { a: f.a, b: f.b, offset: f.offset ?? ([0, 0, 0] as Vec3) };
  });
  const sweep: TubeSweep = { loop: loop.map((p) => [p[0], p[1], p[2]] as Vec3), frames, profile };
  const grid = buildGrid(cols, rows, (i, j) => ({
    p: [0, 0, 0],
    uv: [lerp(uvRegion.u0, uvRegion.u1, i / n), lerp(uvRegion.v0, uvRegion.v1, j / seg)],
  }));
  sweepTubePositions(sweep.loop, frames, profile, grid.positions);
  return { ...grid, sweep };
}

/** Write the swept-tube vertex positions (same layout as sweepTube) for a loop and its frames. */
export function sweepTubePositions(loop: ReadonlyArray<Vec3>, frames: ReadonlyArray<{ a: Vec3; b: Vec3; offset: Vec3 }>, profile: TubeProfile, out: Float32Array, at = 0) {
  const n = loop.length;
  const seg = profile.segments;
  const cols = n + 1;
  const e = 2 / (profile.exponent ?? 2);
  for (let j = 0; j <= seg; j++) {
    const ang = (j / seg) * Math.PI * 2;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const cx = Math.sign(ca) * Math.pow(Math.abs(ca), e) * profile.radiusA;
    const sx = Math.sign(sa) * Math.pow(Math.abs(sa), e) * profile.radiusB;
    for (let i = 0; i < cols; i++) {
      const p = loop[i % n]!, f = frames[i % n]!;
      const k = at + (j * cols + i) * 3;
      out[k] = p[0] + f.offset[0] + f.a[0] * cx + f.b[0] * sx;
      out[k + 1] = p[1] + f.offset[1] + f.a[1] * cx + f.b[1] * sx;
      out[k + 2] = p[2] + f.offset[2] + f.a[2] * cx + f.b[2] * sx;
    }
  }
}

// ───────────────────────────── noise ─────────────────────────────

/** Deterministic 1D value noise in [-1, 1]. */
export function valueNoise1D(x: number, seed = 0): number {
  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return lerp(hash(i), hash(i + 1), u);
}

// ───────────────────────────── 2D polygons ─────────────────────────────

export function polygonArea(points: ReadonlyArray<Vec2>): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function polygonPerimeter(points: ReadonlyArray<Vec2>, closed = true): number {
  let l = 0;
  const n = points.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = points[i]!;
    const q = points[(i + 1) % n]!;
    l += Math.hypot(q[0] - p[0], q[1] - p[1]);
  }
  return l;
}

/**
 * Offset a simple closed polygon outward by `distance` (miter joins, clamped).
 * Used for seam allowance generation. Works for either winding.
 */
export function offsetPolygon(points: ReadonlyArray<Vec2>, distance: number, miterLimit = 3): Vec2[] {
  const n = points.length;
  const sign = polygonArea(points) > 0 ? 1 : -1; // CCW in y-up => outward normal is to the right of travel
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n]!;
    const cur = points[i]!;
    const next = points[(i + 1) % n]!;
    const d0 = normalize2(v2.sub(cur, prev));
    const d1 = normalize2(v2.sub(next, cur));
    const n0: Vec2 = [d0[1] * sign, -d0[0] * sign];
    const n1: Vec2 = [d1[1] * sign, -d1[0] * sign];
    let m = normalize2(v2.add(n0, n1));
    if (!Number.isFinite(m[0]) || (m[0] === 0 && m[1] === 0)) m = n1;
    const cosHalf = m[0] * n1[0] + m[1] * n1[1];
    const len = Math.min(distance / Math.max(cosHalf, 1e-6), distance * miterLimit);
    out.push([cur[0] + m[0] * len, cur[1] + m[1] * len]);
  }
  return out;
}

function normalize2(a: Vec2): Vec2 {
  const l = Math.hypot(a[0], a[1]);
  return l > 0 ? [a[0] / l, a[1] / l] : [0, 0];
}

/** Point-in-polygon (even-odd rule). */
export function pointInPolygon(pt: Vec2, poly: ReadonlyArray<Vec2>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a[1] > pt[1] !== b[1] > pt[1] && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
