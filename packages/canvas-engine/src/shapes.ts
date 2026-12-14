/** SVG path geometry for shapes, masks, pen paths and freehand strokes (in the node's local box). */
import type { Anchor, ShapeKind, ShapeMask, Vec } from './types';

const f = (v: number) => +v.toFixed(2);

export function rectPath(w: number, h: number, r = 0): string {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (!rr) return `M0,0H${f(w)}V${f(h)}H0Z`;
  const k = rr * 0.4477; // cubic approximation of a quarter circle (1 - 0.5523)
  return [
    `M${f(rr)},0`,
    `H${f(w - rr)}`,
    `C${f(w - k)},0 ${f(w)},${f(k)} ${f(w)},${f(rr)}`,
    `V${f(h - rr)}`,
    `C${f(w)},${f(h - k)} ${f(w - k)},${f(h)} ${f(w - rr)},${f(h)}`,
    `H${f(rr)}`,
    `C${f(k)},${f(h)} 0,${f(h - k)} 0,${f(h - rr)}`,
    `V${f(rr)}`,
    `C0,${f(k)} ${f(k)},0 ${f(rr)},0Z`,
  ].join('');
}

export function ellipsePath(w: number, h: number): string {
  const rx = w / 2, ry = h / 2;
  return `M0,${f(ry)}A${f(rx)},${f(ry)} 0 1 0 ${f(w)},${f(ry)}A${f(rx)},${f(ry)} 0 1 0 0,${f(ry)}Z`;
}

/** Round the corners of a closed polygon with quadratic joins. */
function roundedPolygon(pts: Vec[], r: number): string {
  if (r <= 0) return `M${pts.map((p) => `${f(p.x)},${f(p.y)}`).join('L')}Z`;
  const n = pts.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]!, cur = pts[i]!, next = pts[(i + 1) % n]!;
    const l1 = Math.hypot(cur.x - prev.x, cur.y - prev.y), l2 = Math.hypot(next.x - cur.x, next.y - cur.y);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const a = { x: cur.x + ((prev.x - cur.x) / l1) * rr, y: cur.y + ((prev.y - cur.y) / l1) * rr };
    const b = { x: cur.x + ((next.x - cur.x) / l2) * rr, y: cur.y + ((next.y - cur.y) / l2) * rr };
    d += `${i ? 'L' : 'M'}${f(a.x)},${f(a.y)}Q${f(cur.x)},${f(cur.y)} ${f(b.x)},${f(b.y)}`;
  }
  return `${d}Z`;
}

export function polygonPoints(w: number, h: number, sides: number): Vec[] {
  const n = Math.max(3, Math.round(sides));
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return { x: w / 2 + (Math.cos(a) * w) / 2, y: h / 2 + (Math.sin(a) * h) / 2 };
  });
}

export function starPoints(w: number, h: number, points: number, inner: number): Vec[] {
  const n = Math.max(3, Math.round(points));
  return Array.from({ length: n * 2 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 ? inner : 1;
    return { x: w / 2 + (Math.cos(a) * w * r) / 2, y: h / 2 + (Math.sin(a) * h * r) / 2 };
  });
}

/** Parse and scale a custom path authored in a 0..100 box (absolute M/L/H/V/C/Q/Z). */
export function scaleCustomPath(d: string, w: number, h: number): string {
  const tokens = d.match(/[MLHVCQZmlhvcqz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let out = '';
  let cmd = '';
  let argIdx = 0;
  for (const t of tokens) {
    if (/[a-zA-Z]/.test(t)) {
      cmd = t.toUpperCase();
      out += cmd;
      argIdx = 0;
      continue;
    }
    const v = parseFloat(t);
    const isY = cmd === 'V' ? true : cmd === 'H' ? false : argIdx % 2 === 1;
    out += `${argIdx ? ' ' : ''}${f(isY ? (v / 100) * h : (v / 100) * w)}`;
    argIdx++;
  }
  return out;
}

export interface ShapeGeometry {
  shape: ShapeKind;
  cornerRadius?: number;
  sides?: number;
  innerRatio?: number;
  customPath?: string;
}

export function shapePath(g: ShapeGeometry, w: number, h: number): string {
  switch (g.shape) {
    case 'rect':
      return rectPath(w, h, g.cornerRadius ?? 0);
    case 'ellipse':
      return ellipsePath(w, h);
    case 'triangle':
      return roundedPolygon([{ x: w / 2, y: 0 }, { x: w, y: h }, { x: 0, y: h }], g.cornerRadius ?? 0);
    case 'polygon':
      return roundedPolygon(polygonPoints(w, h, g.sides ?? 6), g.cornerRadius ?? 0);
    case 'star':
      return roundedPolygon(starPoints(w, h, g.sides ?? 5, g.innerRatio ?? 0.45), g.cornerRadius ?? 0);
    case 'line':
      return `M0,${f(h / 2)}H${f(w)}`;
    case 'arrow': {
      const head = Math.min(w * 0.35, Math.max(h * 0.9, 14));
      return `M0,${f(h / 2)}H${f(w)}M${f(w - head)},${f(h / 2 - head * 0.6)}L${f(w)},${f(h / 2)}L${f(w - head)},${f(h / 2 + head * 0.6)}`;
    }
    case 'custom':
      return scaleCustomPath(g.customPath ?? '', w, h);
  }
}

export const maskPath = (m: ShapeMask, w: number, h: number) => shapePath(m, w, h);

/** Pen / freehand anchors (normalised) → SVG path in a w × h box. */
export function anchorsPath(anchors: Anchor[], closed: boolean, w: number, h: number): string {
  if (!anchors.length) return '';
  const P = (x: number, y: number) => `${f(x * w)},${f(y * h)}`;
  let d = `M${P(anchors[0]!.x, anchors[0]!.y)}`;
  const seg = (a: Anchor, b: Anchor) => {
    const ox = a.outX ?? a.x, oy = a.outY ?? a.y, ix = b.inX ?? b.x, iy = b.inY ?? b.y;
    if (ox === a.x && oy === a.y && ix === b.x && iy === b.y) return `L${P(b.x, b.y)}`;
    return `C${P(ox, oy)} ${P(ix, iy)} ${P(b.x, b.y)}`;
  };
  for (let i = 1; i < anchors.length; i++) d += seg(anchors[i - 1]!, anchors[i]!);
  if (closed && anchors.length > 2) d += `${seg(anchors[anchors.length - 1]!, anchors[0]!)}Z`;
  return d;
}

/** Ramer–Douglas–Peucker simplification. */
export function simplify(points: Vec[], tolerance: number): Vec[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const a = points[s]!, b = points[e]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let maxD = -1, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const p = points[i]!;
      const d = Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tolerance && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Turn raw pointer samples (page px) into a smooth path node: simplified, Catmull-Rom handles, normalised
 * to the bounding box. Returns the box and normalised anchors.
 */
export function freehandToAnchors(points: Vec[], tolerance = 1.5): { x: number; y: number; width: number; height: number; anchors: Anchor[] } {
  const pts = simplify(points, tolerance);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const w = Math.max(1, maxX - minX), h = Math.max(1, maxY - minY);
  const N = (p: Vec) => ({ x: (p.x - minX) / w, y: (p.y - minY) / h });
  const anchors: Anchor[] = pts.map((p, i) => {
    const prev = pts[i - 1] ?? p, next = pts[i + 1] ?? p;
    const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
    const a = N(p), inn = N({ x: p.x - tx, y: p.y - ty }), out = N({ x: p.x + tx, y: p.y + ty });
    return { x: a.x, y: a.y, inX: inn.x, inY: inn.y, outX: out.x, outY: out.y };
  });
  return { x: minX, y: minY, width: w, height: h, anchors };
}

/** Custom shapes (0..100 box) for the Elements library. */
export const CUSTOM_SHAPES: { id: string; label: string; path: string }[] = [
  { id: 'heart', label: 'Heart', path: 'M50 92 C20 70 0 52 0 30 C0 12 14 0 29 0 C39 0 46 5 50 13 C54 5 61 0 71 0 C86 0 100 12 100 30 C100 52 80 70 50 92 Z' },
  { id: 'bubble', label: 'Speech bubble', path: 'M10 0 L90 0 C96 0 100 4 100 10 L100 62 C100 68 96 72 90 72 L40 72 L18 96 L22 72 L10 72 C4 72 0 68 0 62 L0 10 C0 4 4 0 10 0 Z' },
  { id: 'bolt', label: 'Lightning', path: 'M58 0 L14 56 L44 56 L34 100 L86 38 L54 38 L68 0 Z' },
  { id: 'shield', label: 'Shield', path: 'M50 0 L100 16 L100 46 C100 74 78 92 50 100 C22 92 0 74 0 46 L0 16 Z' },
  { id: 'cross', label: 'Cross', path: 'M35 0 L65 0 L65 35 L100 35 L100 65 L65 65 L65 100 L35 100 L35 65 L0 65 L0 35 L35 35 Z' },
  { id: 'chevron', label: 'Chevron', path: 'M0 0 L60 0 L100 50 L60 100 L0 100 L40 50 Z' },
  { id: 'diamond', label: 'Diamond', path: 'M50 0 L100 50 L50 100 L0 50 Z' },
  { id: 'badge', label: 'Badge', path: 'M50 0 L62 12 L79 9 L82 26 L97 35 L89 50 L97 65 L82 74 L79 91 L62 88 L50 100 L38 88 L21 91 L18 74 L3 65 L11 50 L3 35 L18 26 L21 9 L38 12 Z' },
  { id: 'arrow-block', label: 'Block arrow', path: 'M0 30 L60 30 L60 5 L100 50 L60 95 L60 70 L0 70 Z' },
  { id: 'ribbon', label: 'Ribbon', path: 'M0 20 L100 20 L88 50 L100 80 L0 80 L12 50 Z' },
  { id: 'drop', label: 'Drop', path: 'M50 0 C50 0 90 46 90 66 C90 88 72 100 50 100 C28 100 10 88 10 66 C10 46 50 0 50 0 Z' },
  { id: 'cloud', label: 'Cloud', path: 'M25 90 C10 90 0 80 0 66 C0 53 10 44 22 44 C22 26 36 14 52 14 C66 14 77 23 80 36 C92 37 100 47 100 60 C100 76 89 90 74 90 Z' },
];
