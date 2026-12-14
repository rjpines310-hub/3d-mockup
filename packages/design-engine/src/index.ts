/**
 * @loomcad/design-engine
 * Design-layer model and the pure math behind artwork placement:
 * zone resolution, hit testing, transform handles, alignment and atlas baking.
 *
 * Everything here works in panel-local centimetres (see shared-types PanelPoint), so the
 * same layer survives measurement changes and atlas re-layouts.
 */
import { v2, degToRad, radToDeg, type Vec2 } from '@loomcad/geometry-engine';
import type {
  ArtworkAsset,
  DesignLayer,
  DesignZone,
  ImageLayer,
  LayerTransform,
  PanelPoint,
  PanelRect,
  TextLayer,
  UvAtlas,
} from '@loomcad/shared-types';

export const MIN_LAYER_SIZE_CM = 1;

// ───────────────────────────── zones ─────────────────────────────

export const rectContains = (r: PanelRect, x: number, y: number) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
const rectArea = (r: PanelRect) => (r.x1 - r.x0) * (r.y1 - r.y0);

/** Smallest design zone on the panel containing the point, or null when placement is invalid. */
export function zoneAt(zones: DesignZone[], p: PanelPoint): DesignZone | null {
  let best: DesignZone | null = null;
  for (const z of zones) {
    if (z.panelId !== p.panelId || !rectContains(z.bounds, p.x, p.y)) continue;
    if (!best || rectArea(z.bounds) < rectArea(best.bounds)) best = z;
  }
  return best;
}

/** Largest zone on a panel; used as the reference for alignment. */
export function primaryZone(zones: DesignZone[], panelId: string): DesignZone | null {
  let best: DesignZone | null = null;
  for (const z of zones) if (z.panelId === panelId && (!best || rectArea(z.bounds) > rectArea(best.bounds))) best = z;
  return best;
}

// ───────────────────────────── layer creation ─────────────────────────────

let idCounter = 0;
export function newId(prefix = 'lyr'): string {
  idCounter = (idCounter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Fit artwork of the given pixel aspect into a target width, never exceeding the zone. */
export function defaultSizeFor(aspect: number, zone: DesignZone | null, fallbackWidth = 20): { width: number; height: number } {
  let width = zone?.defaultWidth ?? fallbackWidth;
  let height = width / aspect;
  if (zone) {
    const zw = zone.bounds.x1 - zone.bounds.x0;
    const zh = zone.bounds.y1 - zone.bounds.y0;
    const k = Math.min(1, zw / width, zh / height);
    width *= k;
    height *= k;
  }
  return { width: round2(width), height: round2(height) };
}

export function createImageLayer(asset: ArtworkAsset, at: PanelPoint, zone: DesignZone | null, size?: { width: number; height: number }): ImageLayer {
  const s = size ?? defaultSizeFor(asset.width / Math.max(asset.height, 1), zone);
  return {
    id: newId(),
    kind: 'image',
    name: asset.name,
    assetId: asset.id,
    panelId: at.panelId,
    zoneId: zone?.id ?? null,
    transform: { x: round2(at.x), y: round2(at.y), width: s.width, height: s.height, rotation: 0 },
    opacity: 1,
    visible: true,
    locked: false,
    lockAspect: true,
    technique: 'screen-print',
  };
}

export function createTextLayer(text: string, at: PanelPoint, zone: DesignZone | null, aspect: number): TextLayer {
  const s = defaultSizeFor(aspect, zone, 18);
  return {
    id: newId(),
    kind: 'text',
    name: text.slice(0, 24) || 'Text',
    text,
    fontFamily: 'Inter',
    fontWeight: 800,
    italic: false,
    color: '#111111',
    panelId: at.panelId,
    zoneId: zone?.id ?? null,
    transform: { x: round2(at.x), y: round2(at.y), width: s.width, height: s.height, rotation: 0 },
    opacity: 1,
    visible: true,
    locked: false,
    lockAspect: true,
    technique: 'screen-print',
  };
}

export function duplicateLayer<T extends DesignLayer>(layer: T, offset = 2): T {
  return { ...layer, id: newId(), name: `${layer.name} copy`, transform: { ...layer.transform, x: layer.transform.x + offset, y: layer.transform.y + offset } };
}

// ───────────────────────────── hit testing & handles ─────────────────────────────

export type HandleKind = 'move' | 'rotate' | 'nw' | 'ne' | 'sw' | 'se';

/** Point expressed in the layer's local frame (centre origin, unrotated, cm). */
export function toLocal(t: LayerTransform, x: number, y: number): Vec2 {
  return v2.rotate([x - t.x, y - t.y], -degToRad(t.rotation));
}

export function toPanel(t: LayerTransform, local: Vec2): Vec2 {
  const r = v2.rotate(local, degToRad(t.rotation));
  return [t.x + r[0], t.y + r[1]];
}

export interface HandleGeometry {
  /** Half size of the square corner handles, cm. */
  handleHalf: number;
  /** Distance of the rotation knob beyond the box edge, cm. */
  rotateOffset: number;
  /** +1 = rotation knob below the box, -1 = above. */
  rotateSide: 1 | -1;
}

/**
 * Handle sizing in screen pixels (converted to cm at the current zoom) so handles stay
 * the same on-screen size whether zoomed in on a logo or viewing the whole garment.
 */
export function handleGeometry(t: LayerTransform, cmPerPixel: number, panelHeight: number, handlePx = 6): HandleGeometry {
  const handleHalf = Math.min(Math.max(cmPerPixel * handlePx, 0.15), 3);
  const rotateOffset = handleHalf * 3.2;
  // Prefer the knob above the artwork; flip below when the artwork sits near the top of the panel.
  const rotateSide: 1 | -1 = t.y - t.height / 2 - rotateOffset < panelHeight * 0.12 ? 1 : -1;
  return { handleHalf, rotateOffset, rotateSide };
}

export function rotateKnobLocal(t: LayerTransform, g: HandleGeometry): Vec2 {
  return [0, g.rotateSide * (t.height / 2 + g.rotateOffset)];
}

/** Hit test a single layer. Returns which handle (or body) is under the point, or null. */
export function hitTestLayer(layer: DesignLayer, p: PanelPoint, g: HandleGeometry | null): HandleKind | null {
  if (layer.panelId !== p.panelId || !layer.visible) return null;
  const t = layer.transform;
  const [lx, ly] = toLocal(t, p.x, p.y);
  const hw = t.width / 2;
  const hh = t.height / 2;
  if (g) {
    const tol = g.handleHalf * 1.6;
    const knob = rotateKnobLocal(t, g);
    if (Math.hypot(lx - knob[0], ly - knob[1]) <= tol * 1.15) return 'rotate';
    const corners: Array<[HandleKind, number, number]> = [
      ['nw', -hw, -hh],
      ['ne', hw, -hh],
      ['sw', -hw, hh],
      ['se', hw, hh],
    ];
    for (const [k, cx, cy] of corners) if (Math.abs(lx - cx) <= tol && Math.abs(ly - cy) <= tol) return k;
  }
  if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) return 'move';
  return null;
}

/**
 * Topmost layer hit. `selectedId` gets handle priority (handles can extend outside the box).
 * Layers are ordered bottom → top.
 */
export function hitTest(layers: DesignLayer[], p: PanelPoint, selectedId: string | null, g: (l: DesignLayer) => HandleGeometry): { layerId: string; handle: HandleKind } | null {
  const sel = selectedId ? layers.find((l) => l.id === selectedId) : undefined;
  if (sel && !sel.locked) {
    const h = hitTestLayer(sel, p, g(sel));
    if (h && h !== 'move') return { layerId: sel.id, handle: h };
  }
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]!;
    if (l.locked) continue;
    const h = hitTestLayer(l, p, null);
    if (h) return { layerId: l.id, handle: h };
  }
  return null;
}

// ───────────────────────────── transforms ─────────────────────────────

const OPPOSITE: Record<'nw' | 'ne' | 'sw' | 'se', Vec2> = { nw: [1, 1], ne: [-1, 1], sw: [1, -1], se: [-1, -1] };

/**
 * Resize from a corner handle keeping the opposite corner fixed.
 * Proportional when `lockAspect`; free otherwise.
 */
export function resizeFromCorner(start: LayerTransform, corner: 'nw' | 'ne' | 'sw' | 'se', px: number, py: number, lockAspect: boolean): LayerTransform {
  const o = OPPOSITE[corner];
  const anchorLocal: Vec2 = [(o[0] * start.width) / 2, (o[1] * start.height) / 2];
  const anchor = toPanel(start, anchorLocal);
  // vector from anchor to pointer in the layer's rotated frame
  const d = v2.rotate([px - anchor[0], py - anchor[1]], -degToRad(start.rotation));
  const dirX = -o[0];
  const dirY = -o[1];
  let w = Math.max(MIN_LAYER_SIZE_CM, d[0] * dirX);
  let h = Math.max(MIN_LAYER_SIZE_CM, d[1] * dirY);
  if (lockAspect) {
    const s = Math.max(w / start.width, h / start.height);
    w = Math.max(MIN_LAYER_SIZE_CM, start.width * s);
    h = Math.max(MIN_LAYER_SIZE_CM, start.height * s);
  }
  const centreLocal: Vec2 = [anchorLocal[0] + (dirX * w) / 2, anchorLocal[1] + (dirY * h) / 2];
  const c = toPanel(start, centreLocal);
  return { ...start, x: round2(c[0]), y: round2(c[1]), width: round2(w), height: round2(h) };
}

/** Rotation from dragging the knob around the layer centre. `snapDeg` > 0 snaps to increments. */
export function rotateTowards(start: LayerTransform, startPointer: Vec2, px: number, py: number, snapDeg = 0): LayerTransform {
  const a0 = Math.atan2(startPointer[1] - start.y, startPointer[0] - start.x);
  const a1 = Math.atan2(py - start.y, px - start.x);
  let rot = start.rotation + radToDeg(a1 - a0);
  rot = normalizeDeg(rot);
  if (snapDeg > 0) rot = Math.round(rot / snapDeg) * snapDeg;
  return { ...start, rotation: round2(normalizeDeg(rot)) };
}

export function normalizeDeg(d: number): number {
  let r = ((d + 180) % 360 + 360) % 360 - 180;
  if (r === -180) r = 180;
  return r;
}

/** Axis-aligned bounds of a rotated layer, panel cm. */
export function layerBounds(t: LayerTransform): PanelRect {
  const rad = degToRad(t.rotation);
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const hw = (t.width * c + t.height * s) / 2;
  const hh = (t.width * s + t.height * c) / 2;
  return { x0: t.x - hw, x1: t.x + hw, y0: t.y - hh, y1: t.y + hh };
}

export type Alignment = 'left' | 'center-h' | 'right' | 'top' | 'center-v' | 'bottom';

/** Align a layer inside a zone (the panel's printable area). */
export function alignInZone(t: LayerTransform, zone: DesignZone, a: Alignment): LayerTransform {
  const b = layerBounds(t);
  const hw = (b.x1 - b.x0) / 2;
  const hh = (b.y1 - b.y0) / 2;
  const z = zone.bounds;
  switch (a) {
    case 'left': return { ...t, x: round2(z.x0 + hw) };
    case 'center-h': return { ...t, x: round2((z.x0 + z.x1) / 2) };
    case 'right': return { ...t, x: round2(z.x1 - hw) };
    case 'top': return { ...t, y: round2(z.y0 + hh) };
    case 'center-v': return { ...t, y: round2((z.y0 + z.y1) / 2) };
    case 'bottom': return { ...t, y: round2(z.y1 - hh) };
  }
}

export function moveLayerOrder(layers: DesignLayer[], id: string, dir: 'up' | 'down' | 'top' | 'bottom'): DesignLayer[] {
  const i = layers.findIndex((l) => l.id === id);
  if (i < 0) return layers;
  const out = layers.slice();
  const [l] = out.splice(i, 1);
  const target = dir === 'up' ? Math.min(out.length, i + 1) : dir === 'down' ? Math.max(0, i - 1) : dir === 'top' ? out.length : 0;
  out.splice(target, 0, l!);
  return out;
}

// ───────────────────────────── atlas baking ─────────────────────────────

/** Minimal subset of CanvasRenderingContext2D used for baking (keeps this package DOM-free). */
export interface Bake2DContext {
  save(): void;
  restore(): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  translate(x: number, y: number): void;
  rotate(rad: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  drawImage(img: unknown, dx: number, dy: number, dw: number, dh: number): void;
  globalAlpha: number;
}

/** Atlas-space (cm, y down) centre of a layer. */
export function layerAtlasCenter(atlas: UvAtlas, layer: DesignLayer): Vec2 | null {
  const isl = atlas.islands.find((i) => i.panelId === layer.panelId);
  if (!isl) return null;
  return [isl.left + isl.originX + layer.transform.x, isl.top + layer.transform.y];
}

/**
 * Bake layers into an atlas canvas. Each layer is clipped to its panel island so artwork
 * never bleeds across seams onto other panels.
 */
export function bakeLayers(
  ctx: Bake2DContext,
  canvasSizePx: number,
  atlas: UvAtlas,
  layers: DesignLayer[],
  imageFor: (layer: DesignLayer) => unknown | null,
): number {
  const k = canvasSizePx / atlas.sizeCm;
  ctx.clearRect(0, 0, canvasSizePx, canvasSizePx);
  let drawn = 0;
  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const img = imageFor(layer);
    const isl = atlas.islands.find((i) => i.panelId === layer.panelId);
    if (!img || !isl) continue;
    const t = layer.transform;
    ctx.save();
    ctx.beginPath();
    ctx.rect(isl.left * k, isl.top * k, isl.width * k, isl.height * k);
    ctx.clip();
    ctx.globalAlpha = layer.opacity;
    ctx.translate((isl.left + isl.originX + t.x) * k, (isl.top + t.y) * k);
    ctx.rotate(degToRad(t.rotation));
    ctx.drawImage(img, (-t.width / 2) * k, (-t.height / 2) * k, t.width * k, t.height * k);
    ctx.restore();
    drawn++;
  }
  return drawn;
}

/** Stable signature of what a bake depends on — rebake only when it changes. */
export function bakeSignature(layers: DesignLayer[], atlas: UvAtlas, extra: string): string {
  return JSON.stringify([atlas.sizeCm, atlas.islands, extra, layers.map((l) => [l.id, l.panelId, l.transform, l.opacity, l.visible, 'assetId' in l ? l.assetId : '', l.kind === 'text' ? [l.text, l.fontFamily, l.fontWeight, l.italic, l.color] : 0])]);
}

function round2(v: number) {
  return Math.round(v * 100) / 100;
}
