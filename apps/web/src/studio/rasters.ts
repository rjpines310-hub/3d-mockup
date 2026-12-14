/**
 * Raster cache for artwork: image assets (PNG/JPG/SVG) and text layers are rasterised once
 * into canvases. The same canvas backs (a) atlas baking via drawImage and (b) a GPU texture
 * used by the live shader overlay for the layer being edited.
 */
import * as THREE from 'three';
import type { ArtworkAsset, DesignLayer, TextLayer } from '@loomcad/shared-types';
import { useStudio } from './store';

export interface Raster {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  aspect: number;
}

const MAX_PX = 2048;
const imageRasters = new Map<string, Raster | 'loading' | 'error'>();
const textRasters = new Map<string, Raster>();

function makeTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image ${url}`));
    img.src = url;
  });
}

/** Read natural dimensions; SVGs without intrinsic size fall back to their viewBox or 1024². */
export async function imageDimensions(url: string): Promise<{ width: number; height: number }> {
  const img = await loadImage(url);
  return { width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 };
}

function rasteriseImage(img: HTMLImageElement): Raster {
  const w0 = img.naturalWidth || 1024;
  const h0 = img.naturalHeight || 1024;
  // Vector art is rendered at the max resolution; bitmaps are never upscaled.
  const isVector = /\.svg|image\/svg/i.test(img.src);
  const scale = isVector ? MAX_PX / Math.max(w0, h0) : Math.min(1, MAX_PX / Math.max(w0, h0));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w0 * scale));
  canvas.height = Math.max(1, Math.round(h0 * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, texture: makeTexture(canvas), aspect: w0 / h0 };
}

export function assetRaster(asset: ArtworkAsset): Raster | null {
  const cached = imageRasters.get(asset.id);
  if (cached && typeof cached === 'object') return cached;
  if (cached) return null;
  imageRasters.set(asset.id, 'loading');
  loadImage(asset.url)
    .then((img) => {
      imageRasters.set(asset.id, rasteriseImage(img));
      useStudio.getState().bumpTextRevision();
    })
    .catch((e) => {
      console.warn(e);
      imageRasters.set(asset.id, 'error');
    });
  return null;
}

/** Synchronously register an already-decoded image (used right after upload). */
export function primeAssetRaster(assetId: string, img: HTMLImageElement) {
  imageRasters.set(assetId, rasteriseImage(img));
}

export const FONT_CHOICES = ['Inter', 'Bebas Neue', 'Oswald', 'Playfair Display', 'Permanent Marker', 'Pacifico', 'JetBrains Mono'];

const textKey = (l: TextLayer) => JSON.stringify([l.text, l.fontFamily, l.fontWeight, l.italic, l.color]);
const pendingFonts = new Set<string>();

export function fontSpec(l: Pick<TextLayer, 'fontFamily' | 'fontWeight' | 'italic'>, px: number) {
  return `${l.italic ? 'italic ' : ''}${l.fontWeight} ${px}px "${l.fontFamily}"`;
}

/** Measure text aspect ratio (width / height) for sizing new or edited text layers. */
export function measureTextAspect(l: Pick<TextLayer, 'text' | 'fontFamily' | 'fontWeight' | 'italic'>): number {
  const c = document.createElement('canvas').getContext('2d')!;
  const px = 200;
  c.font = fontSpec(l, px);
  const lines = (l.text || ' ').split('\n');
  const w = Math.max(...lines.map((s) => c.measureText(s).width), 1);
  return (w + px * 0.3) / (lines.length * px * 1.2 + px * 0.1);
}

export function textRaster(l: TextLayer): Raster {
  const key = textKey(l);
  const hit = textRasters.get(key);
  if (hit) return hit;
  const spec = fontSpec(l, 200);
  if (!document.fonts.check(spec) && !pendingFonts.has(spec)) {
    pendingFonts.add(spec);
    document.fonts.load(spec).then(() => {
      // Invalidate rasters made with fallback fonts.
      for (const k of [...textRasters.keys()]) if (k.includes(l.fontFamily)) textRasters.delete(k);
      useStudio.getState().bumpTextRevision();
    });
  }
  const px = 200;
  const lines = (l.text || ' ').split('\n');
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = spec;
  const w = Math.max(...lines.map((s) => measure.measureText(s).width), 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w + px * 0.3);
  canvas.height = Math.ceil(lines.length * px * 1.2 + px * 0.1);
  const ctx = canvas.getContext('2d')!;
  ctx.font = spec;
  ctx.fillStyle = l.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, px * 0.65 + i * px * 1.2));
  const r: Raster = { canvas, texture: makeTexture(canvas), aspect: canvas.width / canvas.height };
  if (textRasters.size > 200) {
    const first = textRasters.keys().next().value;
    if (first) textRasters.get(first)?.texture.dispose();
    if (first) textRasters.delete(first);
  }
  textRasters.set(key, r);
  return r;
}

export function layerRaster(layer: DesignLayer, assets: ArtworkAsset[]): Raster | null {
  if (layer.kind === 'text') return textRaster(layer);
  const a = assets.find((x) => x.id === layer.assetId);
  return a ? assetRaster(a) : null;
}
