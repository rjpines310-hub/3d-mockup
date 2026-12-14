/**
 * Bakes design layers (excluding the active one) into two atlas canvases — layers below and
 * above the active layer — so the shader can composite the active layer in between.
 * Bakes only run when a bake signature changes (layer list/props, atlas layout, selection),
 * never during pointer-move interactions on the active layer.
 */
import * as THREE from 'three';
import type { DesignLayer } from '@loomcad/shared-types';
import { bakeLayers, bakeSignature, type Bake2DContext } from '@loomcad/design-engine';
import type { GarmentBuild } from '@loomcad/garment-engine';
import type { DesignDocument } from '@loomcad/shared-types';
import { layerRaster } from './rasters';

export const ATLAS_PX = 2048;

/**
 * How each print method sits on the fabric — [gloss, relief, coverage] in 0..1:
 * gloss lowers roughness, relief raises the ink above the knit (lit edges), coverage hides the knit.
 * Plastisol screen print is a slightly glossy rubbery layer; DTG soaks in (matte, knit shows);
 * DTF/vinyl are films (smooth, sheen, crisp raised edges); embroidery is thick thread;
 * sublimation is dye inside the fibres (no surface at all).
 */
export const PRINT_SURFACE: Record<DesignLayer['technique'], [number, number, number]> = {
  'screen-print': [0.35, 0.35, 0.55],
  dtg: [0.0, 0.03, 0.08],
  dtf: [0.6, 0.3, 0.85],
  'heat-transfer': [0.85, 0.5, 0.97],
  embroidery: [0.4, 1.0, 1.0],
  sublimation: [0.0, 0.0, 0.0],
};

const tinted = new WeakMap<HTMLCanvasElement, Map<string, HTMLCanvasElement>>();
/** The artwork's alpha mask filled with its print-surface values (cached per raster + method). */
function surfaceMask(src: HTMLCanvasElement, technique: DesignLayer['technique']): HTMLCanvasElement {
  let m = tinted.get(src);
  if (!m) tinted.set(src, (m = new Map()));
  const key = `${technique}:${src.width}x${src.height}`;
  const hit = m.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d')!;
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-in';
  const [r, gg, b] = PRINT_SURFACE[technique];
  g.fillStyle = `rgb(${Math.round(r * 255)},${Math.round(gg * 255)},${Math.round(b * 255)})`;
  g.fillRect(0, 0, c.width, c.height);
  m.set(key, c);
  return c;
}

function makeCanvasTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ATLAS_PX;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { canvas, ctx: canvas.getContext('2d')!, texture };
}

export class AtlasBaker {
  readonly below = makeCanvasTexture();
  readonly above = makeCanvasTexture();
  /** Print surface (gloss, relief, coverage) of every layer except the active one. Linear data. */
  readonly surface = (() => {
    const t = makeCanvasTexture();
    t.texture.colorSpace = THREE.NoColorSpace;
    return t;
  })();
  private sigSurface = '';
  private sigBelow = '';
  private sigAbove = '';

  /** Returns the id of the layer excluded from the bake (rendered live by the shader), if any. */
  update(doc: DesignDocument, build: GarmentBuild, activeId: string | null, revision: number) {
    const idx = activeId ? doc.layers.findIndex((l) => l.id === activeId) : -1;
    const belowLayers = idx >= 0 ? doc.layers.slice(0, idx) : doc.layers;
    const aboveLayers = idx >= 0 ? doc.layers.slice(idx + 1) : [];
    this.bakeInto(this.below, belowLayers, doc, build, revision, 'below');
    this.bakeInto(this.above, aboveLayers, doc, build, revision, 'above');
    const others = doc.layers.filter((l) => l.id !== activeId);
    const sig = bakeSignature(others, build.atlas, `${revision}:${others.map((l) => l.technique).join(',')}:${doc.assets.map((a) => a.id).join(',')}`);
    if (sig !== this.sigSurface) {
      this.sigSurface = sig;
      bakeLayers(this.surface.ctx as unknown as Bake2DContext, ATLAS_PX, build.atlas, others, (l) => {
        const c = layerRaster(l, doc.assets)?.canvas;
        return c ? surfaceMask(c, l.technique) : null;
      });
      this.surface.texture.needsUpdate = true;
    }
  }

  private bakeInto(target: ReturnType<typeof makeCanvasTexture>, layers: DesignLayer[], doc: DesignDocument, build: GarmentBuild, revision: number, which: 'below' | 'above') {
    const sig = bakeSignature(layers, build.atlas, `${revision}:${doc.assets.map((a) => a.id).join(',')}`);
    if (which === 'below' ? sig === this.sigBelow : sig === this.sigAbove) return;
    if (which === 'below') this.sigBelow = sig;
    else this.sigAbove = sig;
    const ctx = target.ctx;
    bakeLayers(ctx as unknown as Bake2DContext, ATLAS_PX, build.atlas, layers, (l) => layerRaster(l, doc.assets)?.canvas ?? null);
    // Technique post-effects that only depend on the baked pixels (embroidery ridges).
    const k = ATLAS_PX / build.atlas.sizeCm;
    for (const l of layers) {
      if (l.technique !== 'embroidery' || !l.visible) continue;
      const isl = build.atlas.islands.find((i) => i.panelId === l.panelId);
      if (!isl) continue;
      const t = l.transform;
      ctx.save();
      ctx.beginPath();
      ctx.rect(isl.left * k, isl.top * k, isl.width * k, isl.height * k);
      ctx.clip();
      ctx.translate((isl.left + isl.originX + t.x) * k, (isl.top + t.y) * k);
      ctx.rotate((t.rotation * Math.PI) / 180);
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha = 0.22;
      ctx.strokeStyle = '#000';
      ctx.lineWidth = Math.max(1, k * 0.06);
      const w = t.width * k, h = t.height * k, step = Math.max(2, k * 0.17);
      ctx.beginPath();
      for (let s = -w - h; s < w + h; s += step) {
        ctx.moveTo(s - w / 2, -h / 2);
        ctx.lineTo(s - w / 2 + h, h / 2);
      }
      ctx.stroke();
      ctx.restore();
    }
    target.texture.needsUpdate = true;
  }

  dispose() {
    this.below.texture.dispose();
    this.above.texture.dispose();
    this.surface.texture.dispose();
  }
}
