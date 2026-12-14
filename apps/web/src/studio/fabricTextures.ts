import * as THREE from 'three';
import type { FabricTextureKind } from '@loomcad/shared-types';
import { fabricAlphaField, fabricHeightField, heightToNormalRGBA } from '@loomcad/material-engine';

const SIZE = 256;
const normalCache = new Map<FabricTextureKind, THREE.DataTexture>();
const alphaCache = new Map<FabricTextureKind, THREE.DataTexture | null>();

function configure(t: THREE.DataTexture) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Tileable tangent-space normal map for a fabric surface type (procedural, from material-engine). */
export function fabricNormalMap(kind: FabricTextureKind): THREE.DataTexture {
  let t = normalCache.get(kind);
  if (!t) {
    const rgba = heightToNormalRGBA(fabricHeightField(kind, SIZE, 7), SIZE, 3);
    t = configure(new THREE.DataTexture(new Uint8Array(rgba.buffer), SIZE, SIZE, THREE.RGBAFormat));
    normalCache.set(kind, t);
  }
  return t;
}

let heather: THREE.DataTexture | null = null;
/**
 * Tileable heather texture: R = soft mottling (yarn colour variation), G = fine fibre grain.
 * Values centred on 0.5; the garment shader turns them into ± brightness variation.
 */
export function heatherTexture(): THREE.DataTexture {
  if (heather) return heather;
  const N = 256;
  let seed = 1234567;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const octave = (cells: number) => {
    const g = new Float32Array(cells * cells).map(() => rnd());
    const out = new Float32Array(N * N);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const fx = (x / N) * cells, fy = (y / N) * cells;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = fx - x0, ty = fy - y0;
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const at = (i: number, j: number) => g[((j + cells) % cells) * cells + ((i + cells) % cells)]!;
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
        out[y * N + x] = a + (b - a) * sy;
      }
    return out;
  };
  const m1 = octave(4), m2 = octave(9), m3 = octave(22);
  const f1 = octave(48), f2 = octave(128);
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const mottle = m1[i]! * 0.5 + m2[i]! * 0.33 + m3[i]! * 0.17;
    const grain = f1[i]! * 0.45 + f2[i]! * 0.55;
    data[i * 4] = Math.round(Math.min(1, Math.max(0, (mottle - 0.5) * 1.8 + 0.5)) * 255);
    data[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, (grain - 0.5) * 2.2 + 0.5)) * 255);
    data[i * 4 + 2] = 128;
    data[i * 4 + 3] = 255;
  }
  heather = configure(new THREE.DataTexture(data, N, N, THREE.RGBAFormat));
  return heather;
}

export function fabricAlphaMap(kind: FabricTextureKind): THREE.DataTexture | null {
  if (alphaCache.has(kind)) return alphaCache.get(kind)!;
  const a = fabricAlphaField(kind, SIZE);
  let t: THREE.DataTexture | null = null;
  if (a) {
    const rgba = new Uint8Array(SIZE * SIZE * 4);
    for (let i = 0; i < a.length; i++) rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = a[i]! * 255;
    for (let i = 0; i < a.length; i++) rgba[i * 4 + 3] = 255;
    t = configure(new THREE.DataTexture(rgba, SIZE, SIZE, THREE.RGBAFormat));
  }
  alphaCache.set(kind, t);
  return t;
}
