/** Immutable helpers over the node tree of a page. */
import type { DesignNode, GroupNode, Rect, Vec } from './types';
import { IDENTITY, boundsOf, localMatrix, mul, nodeCorners, type Mat } from './math';

export interface NodeLocation {
  node: DesignNode;
  /** Enclosing group, or null at page level. */
  parent: GroupNode | null;
  index: number;
  /** Ancestors from the page level down to the parent. */
  ancestors: GroupNode[];
}

export function walk(nodes: DesignNode[], fn: (n: DesignNode, ancestors: GroupNode[]) => void | boolean, ancestors: GroupNode[] = []) {
  for (const n of nodes) {
    if (fn(n, ancestors) === false) continue;
    if (n.type === 'group') walk(n.children, fn, [...ancestors, n]);
  }
}

export function locate(nodes: DesignNode[], id: string, ancestors: GroupNode[] = []): NodeLocation | null {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (n.id === id) return { node: n, parent: ancestors[ancestors.length - 1] ?? null, index: i, ancestors };
    if (n.type === 'group') {
      const r = locate(n.children, id, [...ancestors, n]);
      if (r) return r;
    }
  }
  return null;
}

export const findNode = (nodes: DesignNode[], id: string) => locate(nodes, id)?.node ?? null;

export function flatten(nodes: DesignNode[]): DesignNode[] {
  const out: DesignNode[] = [];
  walk(nodes, (n) => void out.push(n));
  return out;
}

/** Map a node anywhere in the tree (structure is shared for untouched branches). */
export function updateNode(nodes: DesignNode[], id: string, fn: (n: DesignNode) => DesignNode): DesignNode[] {
  let changed = false;
  const out = nodes.map((n) => {
    if (n.id === id) {
      changed = true;
      return fn(n);
    }
    if (n.type === 'group') {
      const children = updateNode(n.children, id, fn);
      if (children !== n.children) {
        changed = true;
        return { ...n, children };
      }
    }
    return n;
  });
  return changed ? out : nodes;
}

export function updateNodes(nodes: DesignNode[], ids: Iterable<string>, fn: (n: DesignNode) => DesignNode): DesignNode[] {
  let out = nodes;
  for (const id of ids) out = updateNode(out, id, fn);
  return out;
}

export function removeNodes(nodes: DesignNode[], ids: Set<string>): DesignNode[] {
  let changed = false;
  const out: DesignNode[] = [];
  for (const n of nodes) {
    if (ids.has(n.id)) {
      changed = true;
      continue;
    }
    if (n.type === 'group') {
      const children = removeNodes(n.children, ids);
      if (children !== n.children) {
        changed = true;
        // A group emptied by the removal disappears too.
        if (children.length) out.push(normalizeGroup({ ...n, children }));
        continue;
      }
    }
    out.push(n);
  }
  return changed ? out : nodes;
}

/** Insert nodes into `parentId` (null = page) at `index` (default: on top). */
export function insertNodes(nodes: DesignNode[], parentId: string | null, index: number | undefined, items: DesignNode[]): DesignNode[] {
  if (!parentId) {
    const out = nodes.slice();
    out.splice(index ?? out.length, 0, ...items);
    return out;
  }
  return updateNode(nodes, parentId, (g) => {
    if (g.type !== 'group') return g;
    const children = g.children.slice();
    children.splice(index ?? children.length, 0, ...items);
    return { ...g, children };
  });
}

/** Parent-frame → page matrix for a node location. */
export function ancestorsMatrix(ancestors: GroupNode[]): Mat {
  let m: Mat = IDENTITY;
  for (const a of ancestors) m = mul(m, localMatrix(a));
  return m;
}

export function parentMatrix(nodes: DesignNode[], id: string): Mat {
  const loc = locate(nodes, id);
  return loc ? ancestorsMatrix(loc.ancestors) : IDENTITY;
}

/** Node content → page matrix. */
export function worldMatrix(nodes: DesignNode[], id: string): Mat {
  const loc = locate(nodes, id);
  if (!loc) return IDENTITY;
  return mul(ancestorsMatrix(loc.ancestors), localMatrix(loc.node));
}

export function worldCorners(nodes: DesignNode[], id: string): Vec[] {
  const loc = locate(nodes, id);
  if (!loc) return [];
  return nodeCorners(loc.node, ancestorsMatrix(loc.ancestors));
}

/** Axis-aligned bounds in page coordinates. */
export function worldBounds(nodes: DesignNode[], id: string): Rect {
  return boundsOf(worldCorners(nodes, id));
}

export function selectionBounds(nodes: DesignNode[], ids: string[]): Rect | null {
  const pts = ids.flatMap((id) => worldCorners(nodes, id));
  return pts.length ? boundsOf(pts) : null;
}

/**
 * Re-fit a group's frame to its children (after a child moved / resized), keeping every child where it is
 * on the page. The frame stays rotated with the group.
 */
export function normalizeGroup(g: GroupNode): GroupNode {
  if (!g.children.length) return g;
  const b = boundsOf(g.children.flatMap((c) => nodeCorners(c)));
  if (Math.abs(b.x) < 1e-6 && Math.abs(b.y) < 1e-6 && Math.abs(b.width - g.width) < 1e-6 && Math.abs(b.height - g.height) < 1e-6) return g;
  const children = g.children.map((c) => ({ ...c, x: c.x - b.x, y: c.y - b.y }));
  // Where the new frame's centre lands in the parent: the old frame maps local (b.x + w/2, b.y + h/2).
  const m = localMatrix(g);
  const lc = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const pc = { x: m[0] * lc.x + m[2] * lc.y + m[4], y: m[1] * lc.x + m[3] * lc.y + m[5] };
  return { ...g, children, width: Math.max(b.width, 0.01), height: Math.max(b.height, 0.01), x: pc.x - b.width / 2, y: pc.y - b.height / 2 };
}

/** Normalise every group on the path to `id` (deepest first). */
export function normalizeAncestors(nodes: DesignNode[], id: string): DesignNode[] {
  const loc = locate(nodes, id);
  if (!loc) return nodes;
  let out = nodes;
  for (let i = loc.ancestors.length - 1; i >= 0; i--) {
    out = updateNode(out, loc.ancestors[i]!.id, (g) => (g.type === 'group' ? normalizeGroup(g) : g));
  }
  return out;
}

/** Reduce a selection to its top-most members (drop nodes whose ancestor is also selected). */
export function topLevelSelection(nodes: DesignNode[], ids: string[]): string[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    const loc = locate(nodes, id);
    return !!loc && !loc.ancestors.some((a) => set.has(a.id));
  });
}

/** True if this node or any ancestor is locked / hidden. */
export function isEffectivelyLocked(nodes: DesignNode[], id: string): boolean {
  const loc = locate(nodes, id);
  return !loc || loc.node.locked || loc.ancestors.some((a) => a.locked);
}
export function isEffectivelyVisible(nodes: DesignNode[], id: string): boolean {
  const loc = locate(nodes, id);
  return !!loc && loc.node.visible && loc.ancestors.every((a) => a.visible);
}
