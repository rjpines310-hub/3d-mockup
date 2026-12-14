import { describe, expect, it } from 'vitest';
import type { DesignZone, ImageLayer, UvAtlas } from '@loomcad/shared-types';
import {
  alignInZone,
  bakeLayers,
  createImageLayer,
  defaultSizeFor,
  hitTest,
  hitTestLayer,
  layerBounds,
  moveLayerOrder,
  normalizeDeg,
  resizeFromCorner,
  rotateTowards,
  toLocal,
  toPanel,
  zoneAt,
  type Bake2DContext,
} from './index';

const zones: DesignZone[] = [
  { id: 'front-center', name: 'Front', panelId: 'front', bounds: { x0: -18, x1: 18, y0: 10, y1: 68 }, defaultWidth: 25, anchor: { x: 0, y: 25 } },
  { id: 'left-chest', name: 'Left chest', panelId: 'front', bounds: { x0: 3, x1: 18, y0: 10, y1: 27 }, defaultWidth: 9, anchor: { x: 10, y: 18 } },
];
const asset = { id: 'a1', name: 'logo.png', url: 'x', mimeType: 'image/png', width: 400, height: 200 };

describe('zones', () => {
  it('picks the smallest zone containing the point', () => {
    expect(zoneAt(zones, { panelId: 'front', x: 10, y: 15 })?.id).toBe('left-chest');
    expect(zoneAt(zones, { panelId: 'front', x: -10, y: 15 })?.id).toBe('front-center');
    expect(zoneAt(zones, { panelId: 'front', x: 0, y: 2 })).toBeNull();
    expect(zoneAt(zones, { panelId: 'back', x: 0, y: 30 })).toBeNull();
  });
  it('default size keeps aspect and fits the zone', () => {
    const s = defaultSizeFor(2, zones[1]!);
    expect(s.width / s.height).toBeCloseTo(2);
    expect(s.width).toBeLessThanOrEqual(15);
  });
});

describe('transform math', () => {
  const layer = createImageLayer(asset, { panelId: 'front', x: 0, y: 30 }, zones[0]!, { width: 20, height: 10 });

  it('local ↔ panel round trip under rotation', () => {
    const t = { ...layer.transform, rotation: 37 };
    const p = toPanel(t, [3, -2]);
    const l = toLocal(t, p[0], p[1]);
    expect(l[0]).toBeCloseTo(3);
    expect(l[1]).toBeCloseTo(-2);
  });

  it('hit tests body and handles', () => {
    const g = { handleHalf: 1, rotateOffset: 3, rotateSide: -1 as const };
    expect(hitTestLayer(layer, { panelId: 'front', x: 0, y: 30 }, g)).toBe('move');
    expect(hitTestLayer(layer, { panelId: 'front', x: 10, y: 35 }, g)).toBe('se');
    expect(hitTestLayer(layer, { panelId: 'front', x: -10, y: 25 }, g)).toBe('nw');
    expect(hitTestLayer(layer, { panelId: 'front', x: 0, y: 22 }, g)).toBe('rotate');
    expect(hitTestLayer(layer, { panelId: 'front', x: 30, y: 30 }, g)).toBeNull();
    expect(hitTestLayer(layer, { panelId: 'back', x: 0, y: 30 }, g)).toBeNull();
  });

  it('topmost layer wins, selected layer handles take priority', () => {
    const top: ImageLayer = { ...layer, id: 'top', transform: { ...layer.transform, x: 5 } };
    const g = () => ({ handleHalf: 1, rotateOffset: 3, rotateSide: -1 as const });
    expect(hitTest([layer, top], { panelId: 'front', x: 2, y: 30 }, null, g)?.layerId).toBe('top');
    expect(hitTest([layer, top], { panelId: 'front', x: -10, y: 35 }, layer.id, g)).toEqual({ layerId: layer.id, handle: 'sw' });
  });

  it('proportional corner resize keeps aspect and pins the opposite corner', () => {
    const t = resizeFromCorner(layer.transform, 'se', 20, 40, true);
    expect(t.width / t.height).toBeCloseTo(2);
    // opposite (nw) corner stays at (-10, 25)
    expect(t.x - t.width / 2).toBeCloseTo(-10);
    expect(t.y - t.height / 2).toBeCloseTo(25);
  });

  it('free corner resize changes aspect', () => {
    const t = resizeFromCorner(layer.transform, 'se', 20, 45, false);
    expect(t.width).toBeCloseTo(30);
    expect(t.height).toBeCloseTo(20);
  });

  it('resize works in the rotated frame', () => {
    const rotated = { ...layer.transform, rotation: 90 };
    // with 90° rotation the local +x axis points down the panel
    const t = resizeFromCorner(rotated, 'se', -10, 50, false);
    expect(t.width).toBeCloseTo(30);
    expect(t.height).toBeCloseTo(15);
  });

  it('enforces minimum size', () => {
    const t = resizeFromCorner(layer.transform, 'se', -50, -50, false);
    expect(t.width).toBeGreaterThanOrEqual(1);
    expect(t.height).toBeGreaterThanOrEqual(1);
  });

  it('rotation follows the pointer and snaps', () => {
    const t = rotateTowards(layer.transform, [0, 20], 10, 30, 0);
    expect(t.rotation).toBeCloseTo(90);
    const s = rotateTowards(layer.transform, [0, 20], 10, 21, 15);
    expect(s.rotation % 15).toBe(0);
    expect(normalizeDeg(270)).toBe(-90);
  });

  it('aligns inside a zone using rotated bounds', () => {
    const t = alignInZone({ ...layer.transform, rotation: 90 }, zones[0]!, 'left');
    const b = layerBounds(t);
    expect(b.x0).toBeCloseTo(-18);
    expect(alignInZone(layer.transform, zones[0]!, 'center-v').y).toBeCloseTo(39);
  });

  it('reorders layers', () => {
    const a = { ...layer, id: 'a' }, b = { ...layer, id: 'b' }, c = { ...layer, id: 'c' };
    expect(moveLayerOrder([a, b, c], 'a', 'up').map((l) => l.id)).toEqual(['b', 'a', 'c']);
    expect(moveLayerOrder([a, b, c], 'a', 'top').map((l) => l.id)).toEqual(['b', 'c', 'a']);
    expect(moveLayerOrder([a, b, c], 'c', 'bottom').map((l) => l.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('baking', () => {
  it('draws each visible layer clipped to its island at atlas scale', () => {
    const atlas: UvAtlas = { sizeCm: 100, islands: [{ panelId: 'front', left: 2, top: 2, width: 50, height: 70, originX: 25 }] };
    const calls: string[] = [];
    const ctx: Bake2DContext = {
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      beginPath: () => {},
      rect: (x, y, w, h) => calls.push(`rect ${x} ${y} ${w} ${h}`),
      clip: () => calls.push('clip'),
      translate: (x, y) => calls.push(`translate ${x} ${y}`),
      rotate: () => {},
      clearRect: () => calls.push('clear'),
      drawImage: (_i, x, y, w, h) => calls.push(`draw ${x} ${y} ${w} ${h}`),
      globalAlpha: 1,
    };
    const l = createImageLayer(asset, { panelId: 'front', x: 0, y: 30 }, null, { width: 20, height: 10 });
    const hidden = { ...l, id: 'h', visible: false };
    const n = bakeLayers(ctx, 1000, atlas, [l, hidden], () => ({}));
    expect(n).toBe(1);
    expect(calls).toContain('rect 20 20 500 700');
    expect(calls).toContain('translate 270 320');
    expect(calls).toContain('draw -100 -50 200 100');
  });
});
