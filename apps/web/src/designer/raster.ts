/**
 * Raster editing for image / paint layers. Pixel tools never touch the original upload: each committed
 * edit writes a new bitmap asset and the node keeps `originalAssetId`, so "Revert to original" always works
 * and every edit is one undo step.
 */
import {
  apply,
  backgroundMask,
  blurMask,
  clearMask,
  cloneDab,
  createImage,
  dodgeBurnDab,
  fillMask,
  findNode,
  healDab,
  inpaint,
  invert,
  invertMask,
  liquifyDab,
  maskCount,
  newId,
  perspectiveWarp,
  polygonMask,
  regionMask,
  smudgeDab,
  worldBounds,
  worldMatrix,
  type AssetMeta,
  type DesignNode,
  type ImageNode,
  type Mask,
  type Mat,
  type Pixels,
  type Vec,
} from '@loomcad/canvas-engine';
import { assetUrl, ensureAssets, putAsset } from './db';
import { canvasToBlob, loadImage, rasterizePage } from './io';
import { currentPage, useDesigner, type PixelSelection, type ToolId } from './store';

const MAX_SIDE = 4096;

export interface RasterTarget {
  node: ImageNode;
  /** Node content → page. */
  world: Mat;
  /** Pixel buffer size of the edited bitmap. */
  width: number;
  height: number;
  kind: 'pixels' | 'mask';
  assetId: string;
}

export const PIXEL_TOOLS: ToolId[] = ['brush', 'eraser', 'clone', 'heal', 'dodge', 'burn', 'smudge', 'liquify'];

/** The selected image layer usable by pixel tools, or null. */
export function rasterTarget(): RasterTarget | null {
  const s = useDesigner.getState();
  if (s.selection.length !== 1) return null;
  const nodes = currentPage(s).nodes;
  const n = findNode(nodes, s.selection[0]!);
  if (!n || n.type !== 'image' || n.locked) return null;
  const meta = s.doc.assets[n.assetId];
  if (!meta) return null;
  const world = worldMatrix(nodes, n.id);
  if (s.editMask && n.layerMask) {
    const mm = s.doc.assets[n.layerMask.assetId];
    return { node: n, world, width: mm?.width ?? Math.round(n.width), height: mm?.height ?? Math.round(n.height), kind: 'mask', assetId: n.layerMask.assetId };
  }
  const k = Math.min(1, MAX_SIDE / Math.max(meta.width, meta.height));
  return { node: n, world, width: Math.max(1, Math.round(meta.width * k)), height: Math.max(1, Math.round(meta.height * k)), kind: 'pixels', assetId: n.assetId };
}

/** Page point → bitmap pixel. */
export function toPixel(t: RasterTarget, p: Vec): Vec {
  const l = apply(invert(t.world), p);
  if (t.kind === 'mask') return { x: (l.x / t.node.width) * t.width, y: (l.y / t.node.height) * t.height };
  const c = t.node.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  return { x: (c.x + (l.x / t.node.width) * c.w) * t.width, y: (c.y + (l.y / t.node.height) * c.h) * t.height };
}

/** Bitmap pixels per page pixel. */
export function pixelScale(t: RasterTarget): number {
  const c = t.kind === 'mask' ? { w: 1 } : (t.node.crop ?? { w: 1 });
  const m = t.world;
  const pagePerLocal = Math.hypot(m[0], m[1]) || 1;
  return (t.width * c.w) / t.node.width / pagePerLocal;
}

export async function loadBitmap(assetId: string, width: number, height: number): Promise<HTMLCanvasElement> {
  await ensureAssets([assetId]);
  const url = assetUrl(assetId);
  if (!url) throw new Error('Image is not available');
  const img = await loadImage(url);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, width, height);
  return c;
}

const pixelsOf = (c: HTMLCanvasElement): Pixels => c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);

function canvasFrom(p: Pixels): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = p.width;
  c.height = p.height;
  c.getContext('2d')!.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.width, p.height), 0, 0);
  return c;
}

/** Store a bitmap as a new asset and point the node (or its mask) at it — one undo step. */
export async function commitBitmap(t: RasterTarget, c: HTMLCanvasElement, label: string) {
  const blob = await canvasToBlob(c, 'image/png');
  const s = useDesigner.getState();
  const prev = s.doc.assets[t.assetId];
  const meta: AssetMeta = { id: newId('ast'), name: prev?.name ?? 'Edited image', mime: 'image/png', width: c.width, height: c.height, kind: 'image' };
  await putAsset(blob, meta);
  s.addAsset(meta);
  if (t.kind === 'mask') {
    s.setProps([t.node.id], (n) => ({ ...n, layerMask: n.layerMask ? { ...n.layerMask, assetId: meta.id } : n.layerMask }), label);
  } else {
    s.setProps([t.node.id], (n) => (n.type === 'image' ? { ...n, assetId: meta.id, originalAssetId: n.originalAssetId ?? n.assetId } : n), label);
  }
}

/** Blend `after` into `before` through a selection mask (painting limited to the selection). */
function applyThroughMask(before: Pixels, after: Pixels, mask: Mask) {
  const a = after.data, b = before.data;
  for (let p = 0; p < mask.length; p++) {
    const m = mask[p]! / 255;
    if (m >= 1) continue;
    const i = p * 4;
    for (let c = 0; c < 4; c++) a[i + c] = b[i + c]! + (a[i + c]! - b[i + c]!) * m;
  }
}

function selectionFor(t: RasterTarget): PixelSelection | null {
  const ps = useDesigner.getState().pixelSelection;
  return ps && ps.nodeId === t.node.id && ps.width === t.width && ps.height === t.height && t.kind === 'pixels' ? ps : null;
}

// ───────────────────────────── stroke sessions ─────────────────────────────

let cloneSource: { page: Vec; nodeId: string } | null = null;
export function setCloneSource(page: Vec, nodeId: string) {
  cloneSource = { page, nodeId };
}
export const hasCloneSource = () => !!cloneSource;

function hexRgba(hex: string, a = 255): [number, number, number, number] {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
}

export class StrokeSession {
  readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly before: Pixels;
  private work: Pixels | null = null;
  private last: Vec | null = null;
  private readonly radius: number;
  private offset: Vec | null = null;
  private dirty = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };

  constructor(
    readonly target: RasterTarget,
    canvas: HTMLCanvasElement,
    readonly tool: ToolId,
  ) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d', { willReadFrequently: true })!;
    this.before = pixelsOf(canvas);
    const o = useDesigner.getState().toolOptions;
    this.radius = Math.max(0.5, (o.brushSize / 2) * pixelScale(target));
    if (tool !== 'brush' && tool !== 'eraser') this.work = pixelsOf(canvas);
  }

  static async start(target: RasterTarget, tool: ToolId): Promise<StrokeSession> {
    const c = await loadBitmap(target.assetId, target.width, target.height);
    return new StrokeSession(target, c, tool);
  }

  /** Add a point; dabs are spaced along the segment from the previous point. */
  add(page: Vec) {
    const p = toPixel(this.target, page);
    if (!this.last) {
      if ((this.tool === 'clone' || this.tool === 'heal') && cloneSource) {
        const src = toPixel(this.target, cloneSource.page);
        this.offset = { x: p.x - src.x, y: p.y - src.y };
      }
      this.dab(p, p);
      this.last = p;
      this.flush();
      return;
    }
    const dist = Math.hypot(p.x - this.last.x, p.y - this.last.y);
    const step = Math.max(0.5, this.radius * 0.25);
    const n = Math.max(1, Math.floor(dist / step));
    let prev = this.last;
    for (let i = 1; i <= n; i++) {
      const q = { x: this.last.x + ((p.x - this.last.x) * i) / n, y: this.last.y + ((p.y - this.last.y) * i) / n };
      this.dab(prev, q);
      prev = q;
    }
    this.last = prev;
    this.flush();
  }

  private grow(x: number, y: number, r: number) {
    this.dirty.x0 = Math.min(this.dirty.x0, x - r - 2);
    this.dirty.y0 = Math.min(this.dirty.y0, y - r - 2);
    this.dirty.x1 = Math.max(this.dirty.x1, x + r + 2);
    this.dirty.y1 = Math.max(this.dirty.y1, y + r + 2);
  }

  private dab(from: Vec, p: Vec) {
    const s = useDesigner.getState();
    const o = s.toolOptions;
    const r = this.radius;
    this.grow(p.x, p.y, r + Math.abs(p.x - from.x) + Math.abs(p.y - from.y));
    if (this.tool === 'brush' || this.tool === 'eraser') {
      const g = this.g;
      const erase = this.tool === 'eraser' && this.target.kind === 'pixels';
      const color = this.target.kind === 'mask' ? (this.tool === 'eraser' ? '#ffffff' : s.fg) : s.fg;
      const [cr, cg, cb] = hexRgba(color);
      const grad = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      const a = o.flow;
      grad.addColorStop(0, `rgba(${cr},${cg},${cb},${a})`);
      grad.addColorStop(Math.min(0.99, Math.max(0, o.hardness)), `rgba(${cr},${cg},${cb},${a})`);
      grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      g.save();
      g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
      g.fillStyle = grad;
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fill();
      g.restore();
      return;
    }
    const w = this.work!;
    switch (this.tool) {
      case 'dodge':
      case 'burn':
        dodgeBurnDab(w, p.x, p.y, r, o.exposure * 0.5, this.tool, o.hardness * 0.6);
        break;
      case 'clone':
        if (this.offset) cloneDab(w, this.before, p.x, p.y, r, this.offset.x, this.offset.y, o.flow, o.hardness);
        break;
      case 'heal':
        if (this.offset) healDab(w, this.before, p.x, p.y, r, this.offset.x, this.offset.y, o.hardness * 0.6);
        break;
      case 'smudge':
        smudgeDab(w, from.x, from.y, p.x, p.y, r, o.strength);
        break;
      case 'liquify':
        liquifyDab(w, p.x, p.y, r, p.x - from.x, p.y - from.y, o.strength);
        break;
    }
  }

  private flush() {
    if (!this.work) return;
    const x0 = Math.max(0, Math.floor(this.dirty.x0)), y0 = Math.max(0, Math.floor(this.dirty.y0));
    const x1 = Math.min(this.canvas.width, Math.ceil(this.dirty.x1)), y1 = Math.min(this.canvas.height, Math.ceil(this.dirty.y1));
    if (x1 > x0 && y1 > y0) this.g.putImageData(new ImageData(this.work.data as Uint8ClampedArray<ArrayBuffer>, this.work.width, this.work.height), 0, 0, x0, y0, x1 - x0, y1 - y0);
  }

  async end(label: string) {
    if (!this.last) return;
    const sel = selectionFor(this.target);
    if (sel) {
      const after = pixelsOf(this.canvas);
      applyThroughMask(this.before, after, sel.mask);
      this.g.putImageData(new ImageData(after.data as Uint8ClampedArray<ArrayBuffer>, after.width, after.height), 0, 0);
    }
    await commitBitmap(this.target, this.canvas, label);
  }
}

// ───────────────────────────── one-shot pixel operations ─────────────────────────────

async function withPixels(t: RasterTarget, label: string, f: (p: Pixels) => Pixels | void) {
  const s = useDesigner.getState();
  s.setBusy(label);
  try {
    const c = await loadBitmap(t.assetId, t.width, t.height);
    const p = pixelsOf(c);
    const out = f(p) ?? p;
    await commitBitmap(t, canvasFrom(out), label);
  } catch (e) {
    s.notify((e as Error).message, 'error');
  } finally {
    useDesigner.getState().setBusy(null);
  }
}

/** Create a transparent page-sized paint layer, select it and return it. */
export async function createPaintLayer(): Promise<ImageNode> {
  const s = useDesigner.getState();
  const page = currentPage(s);
  const k = Math.min(1, MAX_SIDE / Math.max(page.width, page.height));
  const c = document.createElement('canvas');
  c.width = Math.round(page.width * k);
  c.height = Math.round(page.height * k);
  const meta: AssetMeta = { id: newId('ast'), name: 'Paint layer', mime: 'image/png', width: c.width, height: c.height, kind: 'image' };
  await putAsset(await canvasToBlob(c), meta);
  s.addAsset(meta);
  const node = { ...createImage(meta.id, 'Paint layer', 0, 0, page.width, page.height), lockAspect: false };
  s.addNodes([node], 'New paint layer');
  return node;
}

export async function bucketFill(t: RasterTarget, page: Vec) {
  const s = useDesigner.getState();
  const p = toPixel(t, page);
  await withPixels(t, 'Paint bucket', (px) => {
    let m = regionMask(px, p.x, p.y, s.toolOptions.tolerance, s.toolOptions.contiguous);
    const sel = selectionFor(t);
    if (sel) m = m.map((v, i) => Math.min(v, sel.mask[i]!)) as Mask;
    fillMask(px, m, hexRgba(s.fg));
  });
}

export async function gradientFill(t: RasterTarget, a: Vec, b: Vec) {
  const s = useDesigner.getState();
  const p0 = toPixel(t, a), p1 = toPixel(t, b);
  s.setBusy('Gradient');
  try {
    const c = await loadBitmap(t.assetId, t.width, t.height);
    const before = pixelsOf(c);
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
    grad.addColorStop(0, s.fg);
    grad.addColorStop(1, s.bg);
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);
    const sel = selectionFor(t);
    if (sel) {
      const after = pixelsOf(c);
      applyThroughMask(before, after, sel.mask);
      g.putImageData(new ImageData(after.data as Uint8ClampedArray<ArrayBuffer>, after.width, after.height), 0, 0);
    }
    await commitBitmap(t, c, 'Gradient');
  } finally {
    useDesigner.getState().setBusy(null);
  }
}

/** Magic wand / marquee / lasso → pixel selection (`mode`: replace, add with Shift, subtract with Alt). */
export async function selectPixels(t: RasterTarget, kind: 'wand' | 'polygon', input: Vec[] | Vec, mode: 'replace' | 'add' | 'subtract') {
  const s = useDesigner.getState();
  let mask: Mask;
  if (kind === 'wand') {
    const c = await loadBitmap(t.assetId, t.width, t.height);
    const p = toPixel(t, input as Vec);
    mask = regionMask(pixelsOf(c), p.x, p.y, s.toolOptions.tolerance, s.toolOptions.contiguous);
  } else {
    mask = polygonMask(t.width, t.height, (input as Vec[]).map((q) => toPixel(t, q)));
  }
  const prev = selectionFor(t);
  if (prev && mode !== 'replace') {
    mask = mask.map((v, i) => (mode === 'add' ? Math.max(v, prev.mask[i]!) : Math.max(0, prev.mask[i]! - v))) as Mask;
  }
  if (!maskCount(mask)) {
    s.setPixelSelection(null);
    return;
  }
  s.setPixelSelection({ nodeId: t.node.id, width: t.width, height: t.height, mask, rev: (prev?.rev ?? 0) + 1 });
}

export const requireSelection = (): { t: RasterTarget; sel: PixelSelection } | null => {
  const t = rasterTarget();
  if (!t) return null;
  const sel = selectionFor(t);
  return sel ? { t, sel } : null;
};

export async function deleteSelectedPixels() {
  const r = requireSelection();
  if (!r) return;
  await withPixels(r.t, 'Delete pixels', (p) => clearMask(p, r.sel.mask));
}

export async function fillSelectedPixels() {
  const r = requireSelection();
  if (!r) return;
  await withPixels(r.t, 'Fill selection', (p) => fillMask(p, r.sel.mask, hexRgba(useDesigner.getState().fg)));
}

export async function contentAwareFill() {
  const r = requireSelection();
  if (!r) return;
  await withPixels(r.t, 'Content-aware fill', (p) => inpaint(p, blurMask(r.sel.mask, p.width, p.height, 1).map((v) => (v > 40 ? 255 : 0)) as Mask));
  useDesigner.getState().setPixelSelection(null);
}

export function invertPixelSelection() {
  const s = useDesigner.getState();
  const ps = s.pixelSelection;
  if (ps) s.setPixelSelection({ ...ps, mask: invertMask(ps.mask), rev: ps.rev + 1 });
}

export function selectAllPixels() {
  const t = rasterTarget();
  if (!t) return;
  useDesigner.getState().setPixelSelection({ nodeId: t.node.id, width: t.width, height: t.height, mask: new Uint8Array(t.width * t.height).fill(255), rev: 1 });
}

export async function removeBackground(tolerance: number, select = false) {
  const t = rasterTarget();
  if (!t || t.kind !== 'pixels') return;
  if (select) {
    // Object selection: everything that is not backdrop.
    const c = await loadBitmap(t.assetId, t.width, t.height);
    const bg = backgroundMask(pixelsOf(c), tolerance);
    const mask = invertMask(bg);
    useDesigner.getState().setPixelSelection({ nodeId: t.node.id, width: t.width, height: t.height, mask, rev: 1 });
    return;
  }
  await withPixels(t, 'Remove background', (p) => {
    const m = blurMask(backgroundMask(p, tolerance), p.width, p.height, 1.5);
    clearMask(p, m);
  });
}

/** Copy the selected pixels to a new layer at the same place. */
export async function layerFromSelection(cut = false) {
  const r = requireSelection();
  if (!r) return;
  const s = useDesigner.getState();
  const c = await loadBitmap(r.t.assetId, r.t.width, r.t.height);
  const p = pixelsOf(c);
  const copy = { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
  clearMask(copy, invertMask(r.sel.mask));
  const blob = await canvasToBlob(canvasFrom(copy));
  const meta: AssetMeta = { id: newId('ast'), name: 'Selection', mime: 'image/png', width: p.width, height: p.height, kind: 'image' };
  await putAsset(blob, meta);
  s.addAsset(meta);
  if (cut) await withPixels(r.t, 'Cut pixels', (q) => clearMask(q, r.sel.mask));
  const n = r.t.node;
  const node: ImageNode = { ...n, id: newId(), name: `${n.name} selection`, assetId: meta.id, originalAssetId: null, effects: [], layerMask: null, clipToBelow: false };
  const st = useDesigner.getState();
  const loc = currentPage(st).nodes;
  void loc;
  st.addNodes([node], cut ? 'Cut to new layer' : 'Copy to new layer');
  st.setPixelSelection(null);
}

/** Layer mask from the pixel selection (white = selected). */
export async function maskFromSelection() {
  const r = requireSelection();
  const t = r?.t ?? rasterTarget();
  if (!t) return;
  const s = useDesigner.getState();
  const w = t.width, h = t.height;
  const m = r?.sel.mask ?? new Uint8Array(w * h).fill(255);
  const px = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  for (let i = 0; i < m.length; i++) px.data.set([m[i]!, m[i]!, m[i]!, 255], i * 4);
  const meta: AssetMeta = { id: newId('ast'), name: 'Layer mask', mime: 'image/png', width: w, height: h, kind: 'image' };
  await putAsset(await canvasToBlob(canvasFrom(px)), meta);
  s.addAsset(meta);
  s.setProps([t.node.id], (n) => ({ ...n, layerMask: { assetId: meta.id, enabled: true, inverted: false } }), 'Add layer mask');
  s.setPixelSelection(null);
}

/** Perspective transform: move the four corners (page coordinates TL, TR, BR, BL). */
export async function applyPerspective(nodeId: string, quad: Vec[]) {
  const s = useDesigner.getState();
  const page = currentPage(s);
  const n = findNode(page.nodes, nodeId);
  if (!n || n.type !== 'image') return;
  const t = { ...rasterTarget()!, node: n };
  s.setBusy('Perspective');
  try {
    const c = await loadBitmap(n.assetId, t.width, t.height);
    // Output resolution: keep the bitmap's pixel density.
    const k = pixelScale(t);
    const local = quad.map((q) => ({ x: q.x * k, y: q.y * k }));
    const { pixels, offsetX, offsetY } = perspectiveWarp(pixelsOf(c), local);
    const blob = await canvasToBlob(canvasFrom(pixels));
    const meta: AssetMeta = { id: newId('ast'), name: `${n.name} (perspective)`, mime: 'image/png', width: pixels.width, height: pixels.height, kind: 'image' };
    await putAsset(blob, meta);
    s.addAsset(meta);
    s.setProps([n.id], () => ({ ...n, assetId: meta.id, originalAssetId: n.originalAssetId ?? n.assetId, crop: null, rotation: 0, flipX: false, flipY: false, x: offsetX / k, y: offsetY / k, width: pixels.width / k, height: pixels.height / k }), 'Perspective');
  } finally {
    useDesigner.getState().setBusy(null);
  }
}

export function revertOriginal(nodeId: string) {
  const s = useDesigner.getState();
  s.setProps([nodeId], (n) => (n.type === 'image' && n.originalAssetId ? { ...n, assetId: n.originalAssetId, originalAssetId: null } : n), 'Revert to original');
}

/** Rasterize any node (with its effects) into an image layer in the same place. */
export async function rasterizeNode(nodeId: string) {
  const s = useDesigner.getState();
  const page = currentPage(s);
  const n = findNode(page.nodes, nodeId);
  if (!n) return;
  s.setBusy('Rasterize');
  try {
    const b = worldBounds(page.nodes, nodeId);
    const pad = 0;
    const { copyPayload } = await import('@loomcad/canvas-engine');
    const baked = copyPayload(page.nodes, [nodeId]).nodes[0]!;
    const shifted: DesignNode = { ...baked, x: baked.x - b.x + pad, y: baked.y - b.y + pad };
    const tmp = { ...page, width: Math.ceil(b.width + pad * 2), height: Math.ceil(b.height + pad * 2), background: { color: null }, nodes: [shifted] };
    const scale = Math.min(2, MAX_SIDE / Math.max(tmp.width, tmp.height));
    const c = await rasterizePage(s.doc, tmp, { scale, background: false });
    const meta: AssetMeta = { id: newId('ast'), name: `${n.name} (raster)`, mime: 'image/png', width: c.width, height: c.height, kind: 'image' };
    await putAsset(await canvasToBlob(c), meta);
    s.addAsset(meta);
    const img: ImageNode = { ...createImage(meta.id, n.name, b.x - pad, b.y - pad, tmp.width, tmp.height), opacity: 1, blendMode: n.blendMode };
    const { insertNodes, removeNodes, locate } = await import('@loomcad/canvas-engine');
    s.editNodes('Rasterize', (ns) => {
      const loc = locate(ns, nodeId)!;
      if (loc.parent) return ns; // nested: rasterize the top-level group instead
      return insertNodes(removeNodes(ns, new Set([nodeId])), null, loc.index, [img]);
    }, { selection: [img.id] });
  } catch (e) {
    s.notify((e as Error).message, 'error');
  } finally {
    useDesigner.getState().setBusy(null);
  }
}

/** Colour under a page point, from a flattened render of the page. */
export async function sampleColor(page: Vec): Promise<string | null> {
  const s = useDesigner.getState();
  const pg = currentPage(s);
  const c = await rasterizePage(s.doc, pg, { scale: 1 });
  const x = Math.floor(page.x), y = Math.floor(page.y);
  if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null;
  const d = c.getContext('2d')!.getImageData(x, y, 1, 1).data;
  return `#${[d[0], d[1], d[2]].map((v) => v!.toString(16).padStart(2, '0')).join('')}`;
}
