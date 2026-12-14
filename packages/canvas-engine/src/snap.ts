/** Snapping for moves and resizes: page edges/centre, other objects, guides and the grid. */
import type { Rect } from './types';

export interface SnapTargets {
  /** Candidate x / y lines in page coordinates. */
  xs: number[];
  ys: number[];
  grid?: number | null;
}

export interface SnapGuide {
  axis: 'x' | 'y';
  pos: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

/** Build targets from page bounds, other object boxes and guides. */
export function snapTargets(page: { width: number; height: number }, others: Rect[], guides: { v: number[]; h: number[] }, grid?: number | null): SnapTargets & { boxes: Rect[] } {
  const xs = [0, page.width / 2, page.width, ...guides.v];
  const ys = [0, page.height / 2, page.height, ...guides.h];
  for (const r of others) {
    xs.push(r.x, r.x + r.width / 2, r.x + r.width);
    ys.push(r.y, r.y + r.height / 2, r.y + r.height);
  }
  return { xs, ys, grid, boxes: [{ x: 0, y: 0, width: page.width, height: page.height }, ...others] };
}

function best(values: number[], targets: number[], threshold: number): { delta: number; at: number } | null {
  let out: { delta: number; at: number } | null = null;
  for (const v of values) {
    for (const t of targets) {
      const d = t - v;
      if (Math.abs(d) <= threshold && (!out || Math.abs(d) < Math.abs(out.delta))) out = { delta: d, at: t };
    }
  }
  return out;
}

/** Snap a moving box. Object/guide lines win over the grid. */
export function snapBox(box: Rect, t: SnapTargets & { boxes?: Rect[] }, threshold: number): SnapResult {
  const vx = [box.x, box.x + box.width / 2, box.x + box.width];
  const vy = [box.y, box.y + box.height / 2, box.y + box.height];
  let sx = best(vx, t.xs, threshold);
  let sy = best(vy, t.ys, threshold);
  if (!sx && t.grid) {
    const g = t.grid;
    sx = best([box.x], [Math.round(box.x / g) * g], threshold) ?? { delta: Math.round(box.x / g) * g - box.x, at: Number.NaN };
  }
  if (!sy && t.grid) {
    const g = t.grid;
    sy = best([box.y], [Math.round(box.y / g) * g], threshold) ?? { delta: Math.round(box.y / g) * g - box.y, at: Number.NaN };
  }
  const dx = sx?.delta ?? 0, dy = sy?.delta ?? 0;
  const guides: SnapGuide[] = [];
  const moved = { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height };
  if (sx && Number.isFinite(sx.at)) guides.push(guideFor('x', sx.at, moved, t.boxes ?? []));
  if (sy && Number.isFinite(sy.at)) guides.push(guideFor('y', sy.at, moved, t.boxes ?? []));
  return { dx, dy, guides };
}

/** Snap a single coordinate (a moving edge during resize). */
export function snapValue(v: number, targets: number[], threshold: number, grid?: number | null): { value: number; at: number | null } {
  const s = best([v], targets, threshold);
  if (s) return { value: v + s.delta, at: s.at };
  if (grid) return { value: Math.round(v / grid) * grid, at: null };
  return { value: v, at: null };
}

function guideFor(axis: 'x' | 'y', pos: number, box: Rect, boxes: Rect[]): SnapGuide {
  // Extend the guide across the moving box and every box touching this line.
  let from = axis === 'x' ? box.y : box.x;
  let to = axis === 'x' ? box.y + box.height : box.x + box.width;
  for (const r of boxes) {
    const lines = axis === 'x' ? [r.x, r.x + r.width / 2, r.x + r.width] : [r.y, r.y + r.height / 2, r.y + r.height];
    if (lines.some((l) => Math.abs(l - pos) < 0.5)) {
      from = Math.min(from, axis === 'x' ? r.y : r.x);
      to = Math.max(to, axis === 'x' ? r.y + r.height : r.x + r.width);
    }
  }
  return { axis, pos, from, to };
}
