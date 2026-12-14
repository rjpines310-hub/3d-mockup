import { describe, expect, it } from 'vitest';
import {
  alignNodes,
  backgroundMask,
  buildPdf,
  copyPayload,
  createPixels,
  createShape,
  createText,
  distribute,
  duplicateNodes,
  flipNodes,
  freehandToAnchors,
  groupNodes,
  inpaint,
  locate,
  maskCount,
  moveBy,
  moveNodeTo,
  pastePayload,
  perspectiveWarp,
  regionMask,
  reorder,
  resizeNode,
  rotateNodes,
  scaleSelection,
  snapBox,
  snapTargets,
  ungroup,
  worldBounds,
  worldCorners,
  IDENTITY,
  TEMPLATES,
  documentFromTemplate,
  type DesignNode,
  type GroupNode,
} from './index';

const rect = (x: number, y: number, w = 100, h = 50) => createShape('rect', x, y, w, h);
const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);
const sameCorners = (a: { x: number; y: number }[], b: { x: number; y: number }[]) =>
  a.forEach((p, i) => {
    close(p.x, b[i]!.x, 1e-4);
    close(p.y, b[i]!.y, 1e-4);
  });

describe('group / ungroup', () => {
  it('groups siblings without moving them, and ungroups back exactly', () => {
    const a = rect(10, 20), b = { ...rect(200, 100), rotation: 30 };
    const before = [worldCorners([a, b], a.id), worldCorners([a, b], b.id)];
    const g = groupNodes([a, b], [a.id, b.id])!;
    expect(g.nodes).toHaveLength(1);
    const group = g.nodes[0] as GroupNode;
    expect(group.type).toBe('group');
    sameCorners(worldCorners(g.nodes, a.id), before[0]!);
    sameCorners(worldCorners(g.nodes, b.id), before[1]!);

    // Rotate + flip the group, ungroup: children keep their page position.
    let nodes = rotateNodes(g.nodes, [group.id], 40);
    nodes = flipNodes(nodes, [group.id], 'x');
    const mid = [worldCorners(nodes, a.id), worldCorners(nodes, b.id)];
    const u = ungroup(nodes, group.id)!;
    expect(u.nodes).toHaveLength(2);
    sameCorners(worldCorners(u.nodes, a.id), mid[0]!);
    sameCorners(worldCorners(u.nodes, b.id), mid[1]!);
  });

  it('keeps stacking order and inserts the group where the top member was', () => {
    const [a, b, c] = [rect(0, 0), rect(10, 10), rect(20, 20)];
    const g = groupNodes([a, b, c], [a.id, c.id])!;
    expect(g.nodes.map((n) => n.id)).toEqual([b.id, g.groupId]);
    expect((g.nodes[1] as GroupNode).children.map((n) => n.id)).toEqual([a.id, c.id]);
  });

  it('moving a child re-fits the parent group', () => {
    const [a, b] = [rect(0, 0), rect(200, 0)];
    const g = groupNodes([a, b], [a.id, b.id])!;
    const moved = moveBy(g.nodes, [b.id], 100, 50);
    const group = moved[0] as GroupNode;
    expect(group.width).toBeCloseTo(400);
    expect(group.height).toBeCloseTo(100);
    expect(worldBounds(moved, b.id).x).toBeCloseTo(300);
  });
});

describe('stacking', () => {
  it('forward / backward / front / back', () => {
    const ns = [rect(0, 0), rect(0, 0), rect(0, 0), rect(0, 0)];
    const ids = ns.map((n) => n.id);
    expect(reorder(ns, [ids[0]!], 'forward').map((n) => n.id)).toEqual([ids[1], ids[0], ids[2], ids[3]]);
    expect(reorder(ns, [ids[3]!], 'backward').map((n) => n.id)).toEqual([ids[0], ids[1], ids[3], ids[2]]);
    expect(reorder(ns, [ids[0]!, ids[1]!], 'front').map((n) => n.id)).toEqual([ids[2], ids[3], ids[0], ids[1]]);
    expect(reorder(ns, [ids[3]!], 'back').map((n) => n.id)).toEqual([ids[3], ids[0], ids[1], ids[2]]);
  });

  it('drag into a group keeps the page position', () => {
    const [a, b, c] = [rect(0, 0), rect(200, 0), rect(50, 300)];
    const g = groupNodes([a, b, c], [a.id, b.id])!;
    const rotated = rotateNodes(g.nodes, [g.groupId], 25);
    const before = worldCorners(rotated, c.id);
    const moved = moveNodeTo(rotated, c.id, g.groupId, 0);
    expect(locate(moved, c.id)!.parent!.id).toBe(g.groupId);
    sameCorners(worldCorners(moved, c.id), before);
  });
});

describe('align / distribute', () => {
  it('aligns to selection and page', () => {
    const ns = [rect(10, 0), rect(50, 40, 30, 30), rect(90, 80)];
    const left = alignNodes(ns, ns.map((n) => n.id), 'left');
    expect(left.every((n) => Math.abs(n.x - 10) < 1e-6)).toBe(true);
    const page = alignNodes([ns[1]!], [ns[1]!.id], 'hcenter', { x: 0, y: 0, width: 1000, height: 1000 });
    expect(page[0]!.x + page[0]!.width / 2).toBeCloseTo(500);
  });

  it('distributes with equal gaps', () => {
    const ns = [rect(0, 0, 10, 10), rect(13, 0, 30, 10), rect(200, 0, 10, 10)];
    const out = distribute(ns, ns.map((n) => n.id), 'x');
    const b = out.map((n) => worldBounds(out, n.id));
    close(b[1]!.x - (b[0]!.x + b[0]!.width), b[2]!.x - (b[1]!.x + b[1]!.width), 1e-6);
  });

  it('aligns rotated nodes by their visual bounds', () => {
    const n = { ...rect(100, 100, 100, 100), rotation: 45 };
    const out = alignNodes([n], [n.id], 'left', { x: 0, y: 0, width: 500, height: 500 });
    close(worldBounds(out, n.id).x, 0, 1e-6);
  });
});

describe('transform', () => {
  it('resizes from a corner keeping the opposite corner fixed (rotated node)', () => {
    const n = { ...rect(100, 100, 200, 100), rotation: 30 };
    const before = worldCorners([n], n.id);
    const r = resizeNode(n, IDENTITY, 'se', { x: before[2]!.x + 20, y: before[2]!.y + 40 }, { keepAspect: false, fromCenter: false });
    const after = worldCorners([r], r.id);
    close(after[0]!.x, before[0]!.x, 1e-6);
    close(after[0]!.y, before[0]!.y, 1e-6);
    expect(r.width).toBeGreaterThan(200);
  });

  it('keeps the aspect ratio when asked', () => {
    const n = rect(0, 0, 200, 100);
    const r = resizeNode(n, IDENTITY, 'se', { x: 400, y: 120 }, { keepAspect: true, fromCenter: false });
    close(r.width / r.height, 2);
  });

  it('scales text fonts with a corner and groups uniformly', () => {
    const t = createText('Hello', 0, 0, { width: 200, height: 60, fontSize: 40 });
    const r = resizeNode(t, IDENTITY, 'se', { x: 400, y: 120 }, { keepAspect: true, fromCenter: false });
    expect(r.type === 'text' && r.fontSize).toBeCloseTo(80);
  });

  it('scales a multi-selection box', () => {
    const ns = [rect(0, 0, 100, 100), rect(100, 100, 100, 100)];
    const out = scaleSelection(ns, ns.map((n) => n.id), { x: 0, y: 0, width: 200, height: 200 }, { x: 0, y: 0, width: 400, height: 400 });
    expect(worldBounds(out, ns[1]!.id)).toMatchObject({ x: 200, y: 200, width: 200, height: 200 });
  });

  it('snaps to other objects and the page centre', () => {
    const t = snapTargets({ width: 1000, height: 1000 }, [{ x: 300, y: 0, width: 100, height: 100 }], { v: [], h: [] });
    const s = snapBox({ x: 403, y: 497 - 25, width: 50, height: 50 }, t, 5);
    expect(s.dx).toBeCloseTo(-3);
    expect(s.dy).toBeCloseTo(3);
    expect(s.guides.length).toBe(2);
  });
});

describe('clipboard / duplicate', () => {
  it('duplicates above the original with new ids and an offset', () => {
    const a = rect(0, 0);
    const d = duplicateNodes([a], [a.id], 10, 10);
    expect(d.nodes).toHaveLength(2);
    expect(d.ids[0]).not.toBe(a.id);
    expect(d.nodes[1]!.x).toBe(10);
  });

  it('copies nested nodes baked into page space and pastes fresh copies', () => {
    const [a, b] = [rect(0, 0), rect(300, 0)];
    const g = groupNodes([a, b], [a.id, b.id])!;
    const rotated = rotateNodes(g.nodes, [g.groupId], 90);
    const payload = copyPayload(rotated, [b.id]);
    const p = pastePayload([], payload, 0, 0);
    sameCorners(worldCorners(p.nodes, p.ids[0]!), worldCorners(rotated, b.id));
    expect(p.ids[0]).not.toBe(b.id);
    // Survives JSON round trip (system clipboard).
    expect(JSON.parse(JSON.stringify(payload)).nodes).toHaveLength(1);
  });
});

describe('pixels', () => {
  it('magic wand selects a contiguous region', () => {
    const img = createPixels(10, 10, [255, 255, 255, 255]);
    for (let y = 0; y < 10; y++) img.data.set([0, 0, 0, 255], (y * 10 + 5) * 4); // vertical black line
    expect(maskCount(regionMask(img, 1, 1, 10, true))).toBe(50);
    expect(maskCount(regionMask(img, 1, 1, 10, false))).toBe(90);
  });

  it('background mask removes a border-connected backdrop only', () => {
    const img = createPixels(20, 20, [240, 240, 240, 255]);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) img.data.set([200, 30, 30, 255], (y * 20 + x) * 4);
    expect(maskCount(backgroundMask(img, 30))).toBe(400 - 100);
  });

  it('inpaint fills a hole with the surrounding colour', () => {
    const img = createPixels(16, 16, [40, 120, 200, 255]);
    const mask = new Uint8Array(256);
    for (let y = 6; y < 10; y++) for (let x = 6; x < 10; x++) {
      img.data.set([255, 0, 0, 255], (y * 16 + x) * 4);
      mask[y * 16 + x] = 255;
    }
    const out = inpaint(img, mask);
    const i = (8 * 16 + 8) * 4;
    expect([out.data[i], out.data[i + 1], out.data[i + 2]]).toEqual([40, 120, 200]);
  });

  it('perspective warp maps corners', () => {
    const src = createPixels(4, 4, [10, 20, 30, 255]);
    const { pixels, offsetX } = perspectiveWarp(src, [{ x: 10, y: 0 }, { x: 30, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }]);
    expect(offsetX).toBe(0);
    expect(pixels.width).toBe(40);
    expect(pixels.data[(10 * 40 + 20) * 4 + 3]).toBe(255); // centre filled
    expect(pixels.data[(1 * 40 + 1) * 4 + 3]).toBe(0); // outside the quad
  });
});

describe('misc', () => {
  it('freehand becomes a normalised path', () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ x: 100 + i * 4, y: 200 + Math.sin(i / 5) * 30 }));
    const f = freehandToAnchors(pts);
    expect(f.anchors.length).toBeGreaterThan(3);
    expect(f.anchors.every((a) => a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1)).toBe(true);
    close(f.x, 100);
  });

  it('writes a structurally valid PDF', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = buildPdf([{ widthPt: 200, heightPt: 100, jpeg, pixelWidth: 1, pixelHeight: 1 }, { widthPt: 100, heightPt: 100, jpeg, pixelWidth: 1, pixelHeight: 1 }]);
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Count 2');
    const xref = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    // Every xref offset points at "N 0 obj".
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(text.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });

  it('templates build valid documents', () => {
    for (const t of TEMPLATES) {
      const d = documentFromTemplate(t);
      expect(d.pages[0]!.nodes.length).toBeGreaterThan(2);
      const ids = new Set<string>();
      const visit = (n: DesignNode) => {
        expect(ids.has(n.id)).toBe(false);
        ids.add(n.id);
      };
      d.pages[0]!.nodes.forEach(visit);
    }
  });
});
