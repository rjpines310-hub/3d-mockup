import type { DesignNode, Rect, Vec } from './types';

/** 2D affine matrix in SVG order: [a, b, c, d, e, f] maps (x, y) → (a·x + c·y + e, b·x + d·y + f). */
export type Mat = readonly [number, number, number, number, number, number];

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
const DEG = Math.PI / 180;

export function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return IDENTITY;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export function apply(m: Mat, p: Vec): Vec {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** Apply only the linear part (for direction vectors / deltas). */
export function applyLinear(m: Mat, p: Vec): Vec {
  return { x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y };
}

export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const scale = (sx: number, sy: number = sx): Mat => [sx, 0, 0, sy, 0, 0];
export function rotate(deg: number): Mat {
  const c = Math.cos(deg * DEG), s = Math.sin(deg * DEG);
  return [c, s, -s, c, 0, 0];
}
export const det = (m: Mat) => m[0] * m[3] - m[1] * m[2];

type Boxed = Pick<DesignNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'flipX' | 'flipY'>;

/** Node content frame → parent frame. */
export function localMatrix(n: Boxed): Mat {
  const cx = n.x + n.width / 2;
  const cy = n.y + n.height / 2;
  return mul(mul(mul(translate(cx, cy), rotate(n.rotation)), scale(n.flipX ? -1 : 1, n.flipY ? -1 : 1)), translate(-n.width / 2, -n.height / 2));
}

/** SVG `transform` attribute for a node. */
export function svgTransform(n: Boxed): string {
  const m = localMatrix(n);
  return `matrix(${m.map((v) => +v.toFixed(6)).join(' ')})`;
}

export function corners(r: Rect): Vec[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.width, y: r.y },
    { x: r.x + r.width, y: r.y + r.height },
    { x: r.x, y: r.y + r.height },
  ];
}

export function boundsOf(points: Vec[]): Rect {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionRects(rs: Rect[]): Rect {
  return boundsOf(rs.flatMap(corners));
}

/** Corners of a node's box in the frame described by `parent` (node → parent → … → target). */
export function nodeCorners(n: Boxed, parent: Mat = IDENTITY): Vec[] {
  const m = mul(parent, localMatrix(n));
  return corners({ x: 0, y: 0, width: n.width, height: n.height }).map((p) => apply(m, p));
}

export function rectsIntersect(a: Rect, b: Rect) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function rectContains(outer: Rect, inner: Rect) {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

export function pointInPolygon(p: Vec, poly: Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export const normDeg = (d: number) => {
  let r = d % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return Math.abs(r) < 1e-9 ? 0 : r;
};

export const round = (v: number, p = 2) => {
  const k = 10 ** p;
  return Math.round(v * k) / k;
};

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
