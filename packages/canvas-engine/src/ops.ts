/** Structural editing operations on a page's node tree. All functions are pure. */
import type { DesignNode, GroupNode, Rect, Vec } from './types';
import { applyLinear, apply, boundsOf, det, invert, localMatrix, mul, nodeCorners, normDeg, rotate, scale, translate, type Mat } from './math';
import { ancestorsMatrix, insertNodes, locate, normalizeAncestors, normalizeGroup, removeNodes, topLevelSelection, updateNode, worldBounds } from './tree';
import { cloneWithNewIds, createGroup, newId } from './factory';

// ───────────────────────────── geometry baking ─────────────────────────────

/** Scale a node's content uniformly about its own top-left (sizes, fonts, strokes, children). */
export function scaleContent(n: DesignNode, k: number): DesignNode {
  if (Math.abs(k - 1) < 1e-9) return n;
  const width = n.width * k, height = n.height * k;
  switch (n.type) {
    case 'group':
      return { ...n, width, height, children: n.children.map((c) => scaleContent({ ...c, x: c.x * k, y: c.y * k }, k)) };
    case 'text':
      return {
        ...n,
        width,
        height,
        fontSize: n.fontSize * k,
        letterSpacing: n.letterSpacing * k,
        stroke: n.stroke ? { ...n.stroke, width: n.stroke.width * k } : n.stroke,
        background: n.background ? { ...n.background, padding: n.background.padding * k, radius: n.background.radius * k } : n.background,
      };
    case 'shape':
      return { ...n, width, height, cornerRadius: n.cornerRadius * k, stroke: n.stroke ? { ...n.stroke, width: n.stroke.width * k } : null };
    case 'path':
      return { ...n, width, height, stroke: n.stroke ? { ...n.stroke, width: n.stroke.width * k } : null };
    case 'image':
      return { ...n, width, height, cornerRadius: (n.cornerRadius ?? 0) * k };
  }
}

/**
 * Re-express a node after its parent frame is transformed by `m` (rotation, reflection, translation and
 * uniform scale only). The node looks exactly the same on the page afterwards.
 */
export function applyMatrix(n: DesignNode, m: Mat): DesignNode {
  if (Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(m[3] - 1) < 1e-9) return { ...n, x: n.x + m[4], y: n.y + m[5] };
  const a = mul(m, localMatrix(n));
  const k = Math.sqrt(Math.abs(det(a)));
  const mirrored = det(a) < 0;
  const rotation = mirrored ? (Math.atan2(-a[1], -a[0]) * 180) / Math.PI : (Math.atan2(a[1], a[0]) * 180) / Math.PI;
  const scaled = scaleContent(n, k);
  const c = apply(a, { x: n.width / 2, y: n.height / 2 });
  return { ...scaled, rotation: normDeg(rotation), flipX: mirrored, flipY: false, x: c.x - scaled.width / 2, y: c.y - scaled.height / 2 };
}

/** Apply a page-space transform to each node (expressed in its own parent frame). */
export function transformNodesWorld(nodes: DesignNode[], ids: string[], world: Mat): DesignNode[] {
  let out = nodes;
  for (const id of topLevelSelection(nodes, ids)) {
    const loc = locate(out, id);
    if (!loc) continue;
    const p = ancestorsMatrix(loc.ancestors);
    const inParent = mul(mul(invert(p), world), p);
    out = updateNode(out, id, (n) => applyMatrix(n, inParent));
    out = normalizeAncestors(out, id);
  }
  return out;
}

export function moveBy(nodes: DesignNode[], ids: string[], dx: number, dy: number): DesignNode[] {
  let out = nodes;
  for (const id of topLevelSelection(nodes, ids)) {
    const loc = locate(out, id);
    if (!loc) continue;
    const d = applyLinear(invert(ancestorsMatrix(loc.ancestors)), { x: dx, y: dy });
    out = updateNode(out, id, (n) => ({ ...n, x: n.x + d.x, y: n.y + d.y }));
    out = normalizeAncestors(out, id);
  }
  return out;
}

const about = (c: Vec, m: Mat): Mat => mul(mul(translate(c.x, c.y), m), translate(-c.x, -c.y));
const centre = (r: Rect): Vec => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

export function flipNodes(nodes: DesignNode[], ids: string[], axis: 'x' | 'y'): DesignNode[] {
  const top = topLevelSelection(nodes, ids);
  if (!top.length) return nodes;
  const mirror = axis === 'x' ? scale(-1, 1) : scale(1, -1);
  if (top.length === 1) {
    // Single node: mirror in place, keep the box exactly where it is.
    const b = worldCentre(nodes, top[0]!);
    return transformNodesWorld(nodes, top, about(b, mirror));
  }
  const b = boundsOf(top.flatMap((id) => cornersOf(nodes, id)));
  return transformNodesWorld(nodes, top, about(centre(b), mirror));
}

export function rotateNodes(nodes: DesignNode[], ids: string[], deg: number, pivot?: Vec): DesignNode[] {
  const top = topLevelSelection(nodes, ids);
  if (!top.length) return nodes;
  if (top.length === 1 && !pivot) return transformNodesWorld(nodes, top, about(worldCentre(nodes, top[0]!), rotate(deg)));
  const p = pivot ?? centre(boundsOf(top.flatMap((id) => cornersOf(nodes, id))));
  return transformNodesWorld(nodes, top, about(p, rotate(deg)));
}

function cornersOf(nodes: DesignNode[], id: string) {
  const loc = locate(nodes, id);
  return loc ? nodeCorners(loc.node, ancestorsMatrix(loc.ancestors)) : [];
}
function worldCentre(nodes: DesignNode[], id: string): Vec {
  const loc = locate(nodes, id)!;
  const m = mul(ancestorsMatrix(loc.ancestors), localMatrix(loc.node));
  return apply(m, { x: loc.node.width / 2, y: loc.node.height / 2 });
}

// ───────────────────────────── grouping ─────────────────────────────

/** Can these nodes be grouped? (same parent, at least two) */
export function canGroup(nodes: DesignNode[], ids: string[]): boolean {
  const top = topLevelSelection(nodes, ids);
  if (top.length < 2) return false;
  const parents = new Set(top.map((id) => locate(nodes, id)?.parent?.id ?? null));
  return parents.size === 1;
}

export function groupNodes(nodes: DesignNode[], ids: string[]): { nodes: DesignNode[]; groupId: string } | null {
  if (!canGroup(nodes, ids)) return null;
  const top = topLevelSelection(nodes, ids);
  const locs = top.map((id) => locate(nodes, id)!).sort((a, b) => a.index - b.index);
  const parentId = locs[0]!.parent?.id ?? null;
  const b = boundsOf(locs.flatMap((l) => nodeCorners(l.node)));
  const children = locs.map((l) => ({ ...l.node, x: l.node.x - b.x, y: l.node.y - b.y }));
  const group = createGroup(children, b.x, b.y, Math.max(b.width, 0.01), Math.max(b.height, 0.01));
  // Insert where the top-most selected node was (after removing the members).
  const siblingsBefore = locs[locs.length - 1]!.index - (locs.length - 1);
  let out = removeNodes(nodes, new Set(top));
  out = insertNodes(out, parentId, siblingsBefore, [group]);
  return { nodes: out, groupId: group.id };
}

export function ungroup(nodes: DesignNode[], groupId: string): { nodes: DesignNode[]; childIds: string[] } | null {
  const loc = locate(nodes, groupId);
  if (!loc || loc.node.type !== 'group') return null;
  const g = loc.node as GroupNode;
  const m = localMatrix(g);
  const children = g.children.map((c) => {
    const baked = applyMatrix(c, m);
    return { ...baked, opacity: baked.opacity * g.opacity, visible: baked.visible && g.visible };
  });
  let out = removeNodes(nodes, new Set([groupId]));
  out = insertNodes(out, loc.parent?.id ?? null, loc.index, children);
  return { nodes: out, childIds: children.map((c) => c.id) };
}

// ───────────────────────────── stacking ─────────────────────────────

export type ReorderDir = 'forward' | 'backward' | 'front' | 'back';

/** Reorder within each node's own sibling list, preserving the relative order of the moved nodes. */
export function reorder(nodes: DesignNode[], ids: string[], dir: ReorderDir): DesignNode[] {
  const top = topLevelSelection(nodes, ids);
  const byParent = new Map<string | null, string[]>();
  for (const id of top) {
    const p = locate(nodes, id)?.parent?.id ?? null;
    byParent.set(p, [...(byParent.get(p) ?? []), id]);
  }
  let out = nodes;
  for (const [parentId, members] of byParent) {
    const list = parentId ? (locate(out, parentId)!.node as GroupNode).children : out;
    const next = reorderList(list, new Set(members), dir);
    out = parentId ? updateNode(out, parentId, (g) => ({ ...(g as GroupNode), children: next })) : next;
  }
  return out;
}

export function reorderList<T extends { id: string }>(list: T[], sel: Set<string>, dir: ReorderDir): T[] {
  const moved = list.filter((n) => sel.has(n.id));
  const rest = list.filter((n) => !sel.has(n.id));
  if (dir === 'front') return [...rest, ...moved];
  if (dir === 'back') return [...moved, ...rest];
  const out = list.slice();
  if (dir === 'forward') {
    for (let i = out.length - 2; i >= 0; i--) {
      if (sel.has(out[i]!.id) && !sel.has(out[i + 1]!.id)) [out[i], out[i + 1]] = [out[i + 1]!, out[i]!];
    }
  } else {
    for (let i = 1; i < out.length; i++) {
      if (sel.has(out[i]!.id) && !sel.has(out[i - 1]!.id)) [out[i], out[i - 1]] = [out[i - 1]!, out[i]!];
    }
  }
  return out;
}

/** Move a node to a new parent / index (layers panel drag-and-drop). Keeps its page position. */
export function moveNodeTo(nodes: DesignNode[], id: string, parentId: string | null, index: number): DesignNode[] {
  const loc = locate(nodes, id);
  if (!loc) return nodes;
  if (parentId) {
    const target = locate(nodes, parentId);
    if (!target || target.node.type !== 'group' || parentId === id || target.ancestors.some((a) => a.id === id)) return nodes;
  }
  const fromM = mul(ancestorsMatrix(loc.ancestors), localMatrix(loc.node));
  let idx = index;
  if ((loc.parent?.id ?? null) === parentId && loc.index < index) idx -= 1;
  let out = removeNodes(nodes, new Set([id]));
  const targetLoc = parentId ? locate(out, parentId) : null;
  if (parentId && !targetLoc) return nodes;
  const toM: Mat = targetLoc ? mul(ancestorsMatrix(targetLoc.ancestors), localMatrix(targetLoc.node)) : [1, 0, 0, 1, 0, 0];
  // Express the node in its new parent frame (same place on the page).
  const node = applyMatrix(loc.node, mul(mul(invert(toM), fromM), invert(localMatrix(loc.node))));
  out = insertNodes(out, parentId, Math.max(0, idx), [node]);
  if (parentId) {
    out = updateNode(out, parentId, (g) => (g.type === 'group' ? normalizeGroup(g) : g));
    out = normalizeAncestors(out, parentId);
  }
  return out;
}

// ───────────────────────────── align / distribute ─────────────────────────────

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

/** Align to `target` (the page, for a single node) or to the selection bounds. */
export function alignNodes(nodes: DesignNode[], ids: string[], mode: AlignMode, target?: Rect): DesignNode[] {
  const top = topLevelSelection(nodes, ids);
  if (!top.length) return nodes;
  const boxes = top.map((id) => ({ id, b: worldBounds(nodes, id) }));
  const t = target ?? boundsOf(boxes.flatMap(({ b }) => [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y + b.height }]));
  let out = nodes;
  for (const { id, b } of boxes) {
    let dx = 0, dy = 0;
    if (mode === 'left') dx = t.x - b.x;
    if (mode === 'right') dx = t.x + t.width - (b.x + b.width);
    if (mode === 'hcenter') dx = t.x + t.width / 2 - (b.x + b.width / 2);
    if (mode === 'top') dy = t.y - b.y;
    if (mode === 'bottom') dy = t.y + t.height - (b.y + b.height);
    if (mode === 'vcenter') dy = t.y + t.height / 2 - (b.y + b.height / 2);
    if (dx || dy) out = moveBy(out, [id], dx, dy);
  }
  return out;
}

/** Equal gaps between the selected boxes along an axis (first and last stay put). */
export function distribute(nodes: DesignNode[], ids: string[], axis: 'x' | 'y'): DesignNode[] {
  const top = topLevelSelection(nodes, ids);
  if (top.length < 3) return nodes;
  const boxes = top.map((id) => ({ id, b: worldBounds(nodes, id) }));
  const pos = (r: Rect) => (axis === 'x' ? r.x : r.y);
  const size = (r: Rect) => (axis === 'x' ? r.width : r.height);
  boxes.sort((a, b) => pos(a.b) + size(a.b) / 2 - (pos(b.b) + size(b.b) / 2));
  const first = boxes[0]!.b, last = boxes[boxes.length - 1]!.b;
  const span = pos(last) + size(last) - pos(first);
  const total = boxes.reduce((s, x) => s + size(x.b), 0);
  const gap = (span - total) / (boxes.length - 1);
  let cursor = pos(first) + size(first) + gap;
  let out = nodes;
  for (let i = 1; i < boxes.length - 1; i++) {
    const { id, b } = boxes[i]!;
    const d = cursor - pos(b);
    out = moveBy(out, [id], axis === 'x' ? d : 0, axis === 'y' ? d : 0);
    cursor += size(b) + gap;
  }
  return out;
}

// ───────────────────────────── duplicate / clipboard ─────────────────────────────

/** Duplicate each selected node right above itself, offset by (dx, dy) on the page. */
export function duplicateNodes(nodes: DesignNode[], ids: string[], dx = 20, dy = 20): { nodes: DesignNode[]; ids: string[] } {
  let out = nodes;
  const created: string[] = [];
  for (const id of topLevelSelection(nodes, ids)) {
    const loc = locate(out, id);
    if (!loc) continue;
    const copy = cloneWithNewIds(loc.node);
    out = insertNodes(out, loc.parent?.id ?? null, loc.index + 1, [copy]);
    out = moveBy(out, [copy.id], dx, dy);
    created.push(copy.id);
  }
  return { nodes: out, ids: created };
}

export interface ClipboardPayload {
  kind: 'loomcad-design-nodes';
  version: 1;
  /** Nodes baked into page coordinates (rotation/flip/scale of former parents applied). */
  nodes: DesignNode[];
  /** Asset ids referenced, so the receiver can check availability. */
  assetIds: string[];
}

export function copyPayload(nodes: DesignNode[], ids: string[]): ClipboardPayload {
  const out: DesignNode[] = [];
  for (const id of topLevelSelection(nodes, ids)) {
    const loc = locate(nodes, id);
    if (!loc) continue;
    out.push(loc.ancestors.length ? applyMatrix(loc.node, ancestorsMatrix(loc.ancestors)) : loc.node);
  }
  const assetIds = new Set<string>();
  const collect = (n: DesignNode) => {
    if (n.type === 'image') {
      assetIds.add(n.assetId);
      if (n.originalAssetId) assetIds.add(n.originalAssetId);
    }
    if (n.layerMask) assetIds.add(n.layerMask.assetId);
    if (n.type === 'group') n.children.forEach(collect);
  };
  out.forEach(collect);
  return { kind: 'loomcad-design-nodes', version: 1, nodes: out, assetIds: [...assetIds] };
}

export function pastePayload(nodes: DesignNode[], payload: ClipboardPayload, dx: number, dy: number): { nodes: DesignNode[]; ids: string[] } {
  const items = payload.nodes.map((n) => {
    const c = cloneWithNewIds(n);
    return { ...c, x: c.x + dx, y: c.y + dy };
  });
  return { nodes: [...nodes, ...items], ids: items.map((n) => n.id) };
}

export function isClipboardPayload(v: unknown): v is ClipboardPayload {
  return !!v && typeof v === 'object' && (v as ClipboardPayload).kind === 'loomcad-design-nodes' && Array.isArray((v as ClipboardPayload).nodes);
}

export { newId };
