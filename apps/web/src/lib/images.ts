/**
 * Multi-resolution images: renditions made in the browser at upload (no server image library needed),
 * and `srcset` helpers so each view downloads only the size it shows.
 */
import type { ArtworkAsset } from '@loomcad/shared-types';

export const RENDITIONS = { s: 160, m: 640 } as const;
type Size = keyof typeof RENDITIONS;

/** Scale an image to fit `max` px on its longest side (never up) and encode it. */
export async function downscale(img: CanvasImageSource & { width: number; height: number }, max: number, type = 'image/webp', quality = 0.82): Promise<Blob | null> {
  const w = img.width, h = img.height;
  const k = Math.min(1, max / Math.max(w, h, 1));
  if (k >= 1 && type === 'image/webp') return null; // already small: the original is the rendition
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d');
  if (!g) return null;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b && b.type === type ? b : null), type, quality));
}

/** Renditions of a raster upload (PNG / JPEG / WebP); SVG scales itself and models have none. */
export async function renditionsFor(file: File, img: HTMLImageElement): Promise<Partial<Record<Size, Blob>>> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return {};
  const src = { width: img.naturalWidth, height: img.naturalHeight } as { width: number; height: number };
  const out: Partial<Record<Size, Blob>> = {};
  for (const size of Object.keys(RENDITIONS) as Size[]) {
    const b = await downscale(Object.assign(img, src), RENDITIONS[size]).catch(() => null);
    if (b && b.size < file.size) out[size] = b;
  }
  return out;
}

/** Server artwork has renditions at `?size=`; local (object / data / idb) URLs are used as they are. */
const served = (url: string) => url.startsWith('/api/assets/');

/** `<img>` props for an asset shown at about `px` CSS pixels: smallest rendition that is sharp enough. */
export function assetImg(a: Pick<ArtworkAsset, 'url' | 'width'>, px: number) {
  if (!served(a.url)) return { src: a.url, loading: 'lazy' as const, decoding: 'async' as const };
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const need = px * dpr;
  const src = need <= RENDITIONS.s ? `${a.url}?size=s` : need <= RENDITIONS.m ? `${a.url}?size=m` : a.url;
  return {
    src,
    srcSet: `${a.url}?size=s ${RENDITIONS.s}w, ${a.url}?size=m ${RENDITIONS.m}w, ${a.url} ${Math.max(a.width, RENDITIONS.m + 1)}w`,
    sizes: `${px}px`,
    loading: 'lazy' as const,
    decoding: 'async' as const,
  };
}
