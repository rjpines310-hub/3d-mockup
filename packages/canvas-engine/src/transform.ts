/** Interactive transform maths: resize handles, rotation, multi-selection scaling. */
import type { DesignNode, Rect, Vec } from './types';
import { apply, applyLinear, det, invert, localMatrix, mul, normDeg, type Mat } from './math';
import { ancestorsMatrix, locate, normalizeAncestors, topLevelSelection, updateNode } from './tree';
import { scaleContent } from './ops';

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Normalised handle position in the box (0..1). */
export function handleUnit(h: Handle): Vec {
  return {
    x: h.includes('w') ? 0 : h.includes('e') ? 1 : 0.5,
    y: h.includes('n') ? 0 : h.includes('s') ? 1 : 0.5,
  };
}

export interface ResizeOptions {
  keepAspect: boolean;
  fromCenter: boolean;
  minSize?: number;
}

/**
 * Resize a single node by dragging `handle` to `pointer` (page coordinates). `start` is the node as it was
 * when the gesture began and `parent` its parent → page matrix. Returns the new node in its parent frame.
 */
export function resizeNode(start: DesignNode, parent: Mat, handle: Handle, pointer: Vec, opts: ResizeOptions): DesignNode {
  const min = opts.minSize ?? 1;
  const L = localMatrix(start);
  const toLocal = invert(mul(parent, L));
  const p = apply(toLocal, pointer);
  const u = handleUnit(handle);
  const w = start.width, h = start.height;
  const ax = opts.fromCenter ? w / 2 : (1 - u.x) * w;
  const ay = opts.fromCenter ? h / 2 : (1 - u.y) * h;
  const mult = opts.fromCenter ? 2 : 1;
  const sxDir = u.x === 0.5 ? 0 : u.x === 1 ? 1 : -1;
  const syDir = u.y === 0.5 ? 0 : u.y === 1 ? 1 : -1;
  let nw = sxDir ? Math.max(min, (p.x - ax) * sxDir * mult) : w;
  let nh = syDir ? Math.max(min, (p.y - ay) * syDir * mult) : h;
  if (opts.keepAspect) {
    const k = sxDir && syDir ? Math.max(nw / w, nh / h) : sxDir ? nw / w : nh / h;
    nw = Math.max(min, w * k);
    nh = Math.max(min, h * k);
  }
  // New box in the old local frame.
  const x0 = opts.fromCenter ? w / 2 - nw / 2 : sxDir === -1 ? ax - nw : sxDir === 1 ? ax : (w - nw) / 2;
  const y0 = opts.fromCenter ? h / 2 - nh / 2 : syDir === -1 ? ay - nh : syDir === 1 ? ay : (h - nh) / 2;
  const c = apply(L, { x: x0 + nw / 2, y: y0 + nh / 2 });
  return withSize(start, nw, nh, c, sxDir !== 0 && syDir !== 0);
}

/**
 * Apply a new size to a node centred at `c` (parent frame). Groups always scale uniformly; text scales its
 * font with corner handles and re-wraps with side handles.
 */
function withSize(n: DesignNode, nw: number, nh: number, c: Vec, corner: boolean): DesignNode {
  if (n.type === 'group') {
    const k = Math.max(nw / n.width, nh / n.height);
    const s = scaleContent(n, k);
    return { ...s, x: c.x - s.width / 2, y: c.y - s.height / 2 };
  }
  if (n.type === 'text' && corner) {
    const k = nw / n.width;
    const s = scaleContent(n, k);
    return { ...s, x: c.x - s.width / 2, y: c.y - s.height / 2 };
  }
  return { ...n, width: nw, height: nh, x: c.x - nw / 2, y: c.y - nh / 2 };
}

/** Rotation for a single-node drag: angle from the centre to the pointer, relative to the gesture start. */
export function rotationAngle(centre: Vec, from: Vec, to: Vec): number {
  const a0 = Math.atan2(from.y - centre.y, from.x - centre.x);
  const a1 = Math.atan2(to.y - centre.y, to.x - centre.x);
  return ((a1 - a0) * 180) / Math.PI;
}

export function snapAngle(deg: number, step = 15): number {
  return normDeg(Math.round(deg / step) * step);
}

/** Set a node's rotation given a page-space rotation delta (accounts for mirrored parents). */
export function rotateInParent(start: DesignNode, parent: Mat, worldDelta: number): DesignNode {
  const sign = det(parent) < 0 ? -1 : 1;
  return { ...start, rotation: normDeg(start.rotation + sign * worldDelta) };
}

/**
 * Scale several nodes (as they were at gesture start) from `from` box to `to` box in page space.
 * Unrotated (or 90°) nodes stretch freely; others scale uniformly to stay undistorted.
 */
export function scaleSelection(startNodes: DesignNode[], ids: string[], from: Rect, to: Rect): DesignNode[] {
  const sx = from.width ? to.width / from.width : 1;
  const sy = from.height ? to.height / from.height : 1;
  let out = startNodes;
  for (const id of topLevelSelection(startNodes, ids)) {
    const loc = locate(out, id);
    if (!loc) continue;
    const P = ancestorsMatrix(loc.ancestors);
    const n = loc.node;
    const cw = apply(mul(P, localMatrix(n)), { x: n.width / 2, y: n.height / 2 });
    const nc = { x: to.x + (cw.x - from.x) * sx, y: to.y + (cw.y - from.y) * sy };
    const c = apply(invert(P), nc);
    const r = (((n.rotation % 180) + 180) % 180);
    const axis = r < 0.01 || r > 179.99 ? 0 : Math.abs(r - 90) < 0.01 ? 90 : -1;
    let next: DesignNode;
    if (n.type === 'group' || axis === -1 || n.type === 'text') {
      const k = Math.sqrt(Math.abs(sx * sy));
      const s = scaleContent(n, k);
      next = { ...s, x: c.x - s.width / 2, y: c.y - s.height / 2 };
    } else {
      const nw = n.width * (axis === 0 ? sx : sy);
      const nh = n.height * (axis === 0 ? sy : sx);
      next = { ...n, width: Math.max(1, nw), height: Math.max(1, nh), x: c.x - nw / 2, y: c.y - nh / 2 };
    }
    out = updateNode(out, id, () => next);
    out = normalizeAncestors(out, id);
  }
  return out;
}

/** Resize a page-space box from a handle (multi-selection frame). */
export function resizeBox(box: Rect, handle: Handle, pointer: Vec, opts: ResizeOptions): Rect {
  const u = handleUnit(handle);
  const sxDir = u.x === 0.5 ? 0 : u.x === 1 ? 1 : -1;
  const syDir = u.y === 0.5 ? 0 : u.y === 1 ? 1 : -1;
  const ax = opts.fromCenter ? box.x + box.width / 2 : box.x + (1 - u.x) * box.width;
  const ay = opts.fromCenter ? box.y + box.height / 2 : box.y + (1 - u.y) * box.height;
  const mult = opts.fromCenter ? 2 : 1;
  let w = sxDir ? Math.max(1, (pointer.x - ax) * sxDir * mult) : box.width;
  let h = syDir ? Math.max(1, (pointer.y - ay) * syDir * mult) : box.height;
  if (opts.keepAspect) {
    const k = sxDir && syDir ? Math.max(w / box.width, h / box.height) : sxDir ? w / box.width : h / box.height;
    w = box.width * k;
    h = box.height * k;
  }
  const x = opts.fromCenter ? ax - w / 2 : sxDir === -1 ? ax - w : sxDir === 1 ? ax : box.x + (box.width - w) / 2;
  const y = opts.fromCenter ? ay - h / 2 : syDir === -1 ? ay - h : syDir === 1 ? ay : box.y + (box.height - h) / 2;
  return { x, y, width: w, height: h };
}

export { applyLinear };
