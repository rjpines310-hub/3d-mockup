/**
 * Reference models (e.g. AI-generated GLBs from Meshy): the parametric garment takes the reference's
 * proportions and colour, so it keeps clean pattern pieces, printing and cloth motion.
 *
 * Proportions are matched feature by feature: the same measuring code (cross-section girths, lengths,
 * sleeve reach) runs on the reference and on the built parametric garment, and the pattern
 * measurements are corrected until the built garment's features match. One feature is the anchor
 * (hem for tops — sleeves never reach it — and hip for bottoms): it stays at the chosen size, because an AI model has no real scale.
 */
import * as THREE from 'three';
import { buildGarment, isBottomsTemplate, type GarmentBuild } from '@loomcad/garment-engine';
import { computeNormals } from '@loomcad/geometry-engine';
import { getSchema } from '@loomcad/measurement-engine';
import type { CustomModelRef, MeasurementValues } from '@loomcad/shared-types';
import { bytesFor, gltfLoader } from './customModel';

export interface ReferenceMesh {
  /** Garment space cm: centred on x/z, y up (raw scale normalised to ~human size). */
  positions: Float32Array;
  geometry: THREE.BufferGeometry;
  map: THREE.Texture | null;
  /** Average fabric colour from the base-colour texture (or material colour). */
  colorHex: string | null;
  /** Surface samples (lazy), same space as `positions`. */
  samples?: Float32Array;
}

const meshes = new Map<string, ReferenceMesh>();
const pending = new Map<string, Promise<ReferenceMesh>>();
export const referenceMeshFor = (ref: CustomModelRef) => meshes.get(ref.url);

export function loadReference(ref: CustomModelRef): Promise<ReferenceMesh> {
  const hit = meshes.get(ref.url);
  if (hit) return Promise.resolve(hit);
  let p = pending.get(ref.url);
  if (!p) {
    p = bytesFor(ref)
      .then(parseReference)
      .then((m) => (meshes.set(ref.url, m), m))
      .finally(() => pending.delete(ref.url));
    pending.set(ref.url, p);
  }
  return p;
}

export async function parseReference(buf: ArrayBuffer): Promise<ReferenceMesh> {
  const gltf = await gltfLoader().parseAsync(buf, '/');
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const geos: THREE.BufferGeometry[] = [];
  let map: THREE.Texture | null = null;
  let matColor: THREE.Color | null = null;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'uv') g.deleteAttribute(k);
    geos.push(g.index ? g.toNonIndexed() : g);
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    map ??= mat.map ?? null;
    matColor ??= mat.color ?? null;
  });
  if (!geos.length) throw new Error('No meshes found in the file.');
  const hasUv = geos.every((g) => g.getAttribute('uv'));
  const count = geos.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const pos = new Float32Array(count * 3);
  const uv = hasUv ? new Float32Array(count * 2) : null;
  let o = 0;
  for (const g of geos) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) pos.set([p.getX(i), p.getY(i), p.getZ(i)], (o + i) * 3);
    if (uv) {
      const t = g.getAttribute('uv');
      for (let i = 0; i < t.count; i++) uv.set([t.getX(i), t.getY(i)], (o + i) * 2);
    }
    o += p.count;
  }
  // Normalise: centred on x/z, standing on y = 0, ~70 cm tall (AI models have no real scale).
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    x0 = Math.min(x0, pos[i]!); x1 = Math.max(x1, pos[i]!);
    y0 = Math.min(y0, pos[i + 1]!); y1 = Math.max(y1, pos[i + 1]!);
    z0 = Math.min(z0, pos[i + 2]!); z1 = Math.max(z1, pos[i + 2]!);
  }
  const k = 70 / Math.max(y1 - y0, 1e-6);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i]! - (x0 + x1) / 2) * k;
    pos[i + 1] = (pos[i + 1]! - y0) * k;
    pos[i + 2] = (pos[i + 2]! - (z0 + z1) / 2) * k;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const colorHex = (map && uv ? textureColor(map, uv) : null) ?? (matColor ? `#${(matColor as THREE.Color).getHexString()}` : null);
  return { positions: pos, geometry, map, colorHex };
}

/** Fabric colour: the middle of the brightness range of texels under the mesh (skips baked shadows and highlights). */
function textureColor(map: THREE.Texture, uv: Float32Array): string | null {
  const img = map.image as CanvasImageSource & { width: number; height: number };
  if (!img?.width) return null;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, 0, S, S);
  const px = g.getImageData(0, 0, S, S).data;
  const samples: [number, number, number, number][] = [];
  const step = Math.max(1, Math.floor(uv.length / 2 / 4000));
  for (let i = 0; i < uv.length / 2; i += step) {
    let u = uv[i * 2]! % 1, v = uv[i * 2 + 1]! % 1;
    if (u < 0) u += 1;
    if (v < 0) v += 1;
    const x = Math.min(S - 1, Math.floor(u * S)), y = Math.min(S - 1, Math.floor((map.flipY ? 1 - v : v) * S));
    const o = (y * S + x) * 4;
    const r = px[o]!, gg = px[o + 1]!, b = px[o + 2]!;
    samples.push([r, gg, b, 0.299 * r + 0.587 * gg + 0.114 * b]);
  }
  if (!samples.length) return null;
  samples.sort((a, b) => a[3] - b[3]);
  const mid = samples.slice(Math.floor(samples.length * 0.3), Math.ceil(samples.length * 0.8));
  const avg = [0, 1, 2].map((k) => Math.round(mid.reduce((s, p) => s + p[k]!, 0) / mid.length));
  return `#${avg.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

// ───────────────────────────── measuring ─────────────────────────────

type Features = Record<string, number>;

/** Points spread over every triangle (≤ `step` cm apart), so coarse and dense meshes measure alike. */
function surfacePoints(pos: Float32Array, idx: ArrayLike<number> | null, step = 0.8): Float32Array {
  const tris = idx ? idx.length / 3 : pos.length / 9;
  const out: number[] = [];
  const v = (t: number, k: number) => (idx ? idx[t * 3 + k]! : t * 3 + k) * 3;
  for (let t = 0; t < tris; t++) {
    const a = v(t, 0), b = v(t, 1), c = v(t, 2);
    const e = Math.max(
      Math.hypot(pos[a]! - pos[b]!, pos[a + 1]! - pos[b + 1]!, pos[a + 2]! - pos[b + 2]!),
      Math.hypot(pos[b]! - pos[c]!, pos[b + 1]! - pos[c + 1]!, pos[b + 2]! - pos[c + 2]!),
      Math.hypot(pos[c]! - pos[a]!, pos[c + 1]! - pos[a + 1]!, pos[c + 2]! - pos[a + 2]!),
    );
    const n = Math.min(12, Math.max(1, Math.ceil(e / step)));
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n - i; j++) {
        const wa = i / n, wb = j / n, wc = 1 - wa - wb;
        for (let k = 0; k < 3; k++) out.push(pos[a + k]! * wa + pos[b + k]! * wb + pos[c + k]! * wc);
      }
  }
  return new Float32Array(out);
}

class Cloud {
  readonly n: number;
  private bins = new Map<number, number[]>();
  minY = Infinity;
  maxY = -Infinity;
  constructor(readonly p: Float32Array) {
    this.n = p.length / 3;
    for (let i = 0; i < this.n; i++) {
      const y = p[i * 3 + 1]!;
      this.minY = Math.min(this.minY, y);
      this.maxY = Math.max(this.maxY, y);
      const b = Math.floor(y);
      const l = this.bins.get(b);
      if (l) l.push(i);
      else this.bins.set(b, [i]);
    }
  }
  x = (i: number) => this.p[i * 3]!;
  y = (i: number) => this.p[i * 3 + 1]!;
  z = (i: number) => this.p[i * 3 + 2]!;
  slice(y: number, band = 1): number[] {
    const out: number[] = [];
    for (let b = Math.floor(y - band); b <= Math.floor(y + band); b++) for (const i of this.bins.get(b) ?? []) if (Math.abs(this.y(i) - y) <= band) out.push(i);
    return out;
  }
  /** Groups of a slice separated by gaps in x. */
  clusters(idx: number[], gap = 1.2): number[][] {
    const s = [...idx].sort((a, b) => this.x(a) - this.x(b));
    const out: number[][] = [];
    for (const i of s) {
      const last = out[out.length - 1];
      if (last && this.x(i) - this.x(last[last.length - 1]!) <= gap) last.push(i);
      else out.push([i]);
    }
    return out;
  }
  central(idx: number[]): number[] {
    const cs = this.clusters(idx);
    let best: number[] = [], bd = Infinity;
    for (const c of cs) {
      const a = this.x(c[0]!), b = this.x(c[c.length - 1]!);
      const d = a <= 0 && b >= 0 ? 0 : Math.min(Math.abs(a), Math.abs(b));
      if (d < bd) (bd = d), (best = c);
    }
    return best;
  }
  halfWidth(c: number[]) {
    return c.length ? Math.max(-this.x(c[0]!), this.x(c[c.length - 1]!)) : 0;
  }
  /** Half the convex-hull perimeter of a horizontal section (≈ flat width). */
  girth(c: number[]) {
    return hullPerimeter(c.map((i) => [this.x(i), this.z(i)] as [number, number])) / 2;
  }
}

function hullPerimeter(pts: [number, number][]): number {
  if (pts.length < 3) return 0;
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], hi: [number, number][] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (hi.length >= 2 && cross(hi[hi.length - 2]!, hi[hi.length - 1]!, q) <= 0) hi.pop();
    hi.push(q);
  }
  const h = [...lo.slice(0, -1), ...hi.slice(0, -1)];
  let s = 0;
  for (let i = 0; i < h.length; i++) s += Math.hypot(h[(i + 1) % h.length]![0] - h[i]![0], h[(i + 1) % h.length]![1] - h[i]![1]);
  return s;
}

/**
 * Tops: body length (shoulder to hem), girths at fixed fractions of it, sleeve reach and opening; hood.
 * Fixed fractions (not a detected armpit) so the same definition holds for set-in, dropped and boxy cuts.
 */
function topFeatures(C: Cloud): Features & { hood: number } {
  let hemY = Infinity;
  for (let i = 0; i < C.n; i++) if (Math.abs(C.x(i)) < 6) hemY = Math.min(hemY, C.y(i));
  // Shoulder height just outside the neck / hood.
  let shoulderY = -Infinity;
  for (let i = 0; i < C.n; i++) {
    const ax = Math.abs(C.x(i));
    if (ax > 13 && ax < 17) shoulderY = Math.max(shoulderY, C.y(i));
  }
  const L = shoulderY - hemY;
  // Torso sections stop at the hem's width (+12 %): sleeves hanging against the body are left out.
  const hemC = C.central(C.slice(hemY + 2.5, 1.5));
  const w = C.halfWidth(hemC) * 1.12 + 1;
  const torso = (y: number) => C.central(C.slice(y)).filter((i) => Math.abs(C.x(i)) <= w);
  const f: Features & { hood: number } = {
    chest: C.girth(torso(hemY + 0.55 * L)),
    waist: C.girth(torso(hemY + 0.3 * L)),
    hem: C.girth(hemC),
    length: L,
    hood: 0,
  };
  let hood = 0;
  for (let i = 0; i < C.n; i++) if (Math.abs(C.x(i)) < 5 && C.y(i) > shoulderY + 14) hood++;
  f.hood = hood > C.n * 0.002 ? 1 : 0;
  // Sleeves: the furthest point from the shoulder on each side, and the section through it.
  const reach: number[] = [], open: number[] = [];
  const P = new THREE.Vector3();
  for (const s of [1, -1]) {
    const S = new THREE.Vector3(s * 15, shoulderY, 0);
    let tip = -1, best = 0;
    for (let i = 0; i < C.n; i++) {
      if (s * C.x(i) < w + 1 || C.y(i) < hemY + 0.3 * L) continue;
      const d = P.set(C.x(i), C.y(i), C.z(i)).distanceTo(S);
      if (d > best) (best = d), (tip = i);
    }
    if (tip < 0) continue;
    reach.push(best);
    const T = new THREE.Vector3(C.x(tip), C.y(tip), C.z(tip));
    const dir = T.clone().sub(S).normalize();
    if (s > 0) Object.assign(f, { _dx: dir.x, _dy: dir.y, _dz: dir.z, _reach: best });
    const u = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    const v = new THREE.Vector3().crossVectors(dir, u);
    const ring: [number, number][] = [];
    for (let i = 0; i < C.n; i++) {
      if (s * C.x(i) < w + 1) continue;
      const q = P.set(C.x(i), C.y(i), C.z(i)).sub(T);
      const along = q.dot(dir);
      if (along > -4 && along < 1 && q.length() < 25) ring.push([q.dot(u), q.dot(v)]);
    }
    open.push(hullPerimeter(ring) / 2);
  }
  if (reach.length) f.sleeve = reach.reduce((a, b) => a + b) / reach.length;
  if (open.length) f.opening = open.reduce((a, b) => a + b) / open.length;
  // Landmarks (not matched; used to morph imported models).
  Object.assign(f, { _hemY: hemY, _shoulderY: shoulderY, _w: w, _L: L });
  return f;
}

/** Bottoms: waist and hip girths, rise (to where the legs split), thigh / knee / opening per leg, length. */
function bottomFeatures(C: Cloud): Features | null {
  const top = C.maxY, bottom = C.minY;
  let crotchY = NaN;
  for (let y = top - 4; y > bottom + 4; y -= 0.5) {
    // Legs: exactly two sections, one each side of the centre line (sleeves beside a body don't count).
    const cs = C.clusters(C.slice(y, 0.75), 1.5).filter((c) => c.length > 3);
    if (cs.length === 2 && C.x(cs[0]![cs[0]!.length - 1]!) < 0.5 && C.x(cs[1]![0]!) > -0.5) {
      crotchY = y;
      break;
    }
  }
  if (!Number.isFinite(crotchY)) return null;
  // …and still two legs at the bottom.
  if (C.clusters(C.slice(bottom + 2, 1), 1.5).filter((c) => c.length > 3).length !== 2) return null;
  const legGirth = (y: number) => {
    const cs = C.clusters(C.slice(y, 1), 1.5).filter((c) => c.length > 3);
    const left = cs.filter((c) => C.x(c[0]!) >= -0.5), right = cs.filter((c) => C.x(c[c.length - 1]!) <= 0.5);
    const g = [left, right].filter((l) => l.length).map((l) => C.girth(l.flat()));
    return g.length ? g.reduce((a, b) => a + b) / g.length : NaN;
  };
  const rise = top - crotchY;
  const legs = C.clusters(C.slice(crotchY - 3, 1), 1.5).filter((c) => c.length > 3 && C.x(c[0]!) >= -0.5);
  const legX = legs.length ? legs.reduce((a, c) => a + (C.x(c[0]!) + C.x(c[c.length - 1]!)) / 2, 0) / legs.length : 0;
  return {
    _top: top,
    _bottom: bottom,
    _crotchY: crotchY,
    _legX: legX,
    waist: C.girth(C.central(C.slice(top - 1.5))),
    hip: C.girth(C.slice(top - rise * 0.6)),
    rise,
    thigh: legGirth(crotchY - 3),
    knee: legGirth(crotchY - (crotchY - bottom) * 0.48),
    opening: legGirth(bottom + 1.5),
    length: top - bottom,
    inseam: crotchY - bottom,
  };
}

/** Garment family of a reference: two legs at the bottom → bottoms; otherwise a top (hooded or not). */
export function detectTemplate(ref: ReferenceMesh, current: string): string {
  const C = new Cloud(ref.positions);
  const b = bottomFeatures(C);
  if (b && b.rise! < b.length! * 0.6) {
    if (isBottomsTemplate(current)) return current;
    if (b.length! < b.hip! * 1.5) return 'shorts';
    return b.opening! < b.thigh! * 0.55 ? 'joggers' : 'sweatpants';
  }
  if (topFeatures(C).hood) return 'hoodie-pullover';
  return isBottomsTemplate(current) || current === 'hoodie-pullover' ? 'tshirt-classic' : current;
}

const BOTTOMS = { has: isBottomsTemplate };

/** Feature → measurement key (tops / bottoms). The anchor feature keeps the chosen size. */
const TOP_KEYS: Record<string, string> = { waist: 'waistWidth', hem: 'hemWidth', length: 'bodyLength', sleeve: 'sleeveLength', opening: 'sleeveOpening' };
const BOTTOM_KEYS: Record<string, string> = { waist: 'waist', rise: 'rise', thigh: 'thigh', knee: 'knee', opening: 'legOpening', length: 'outseam' };

function builtCloud(templateId: string, m: MeasurementValues): Cloud {
  const b = buildGarment(templateId, m, { form: 'ghost' });
  const n = b.parts.reduce((s, p) => s + p.positions.length, 0);
  const pos = new Float32Array(n);
  let o = 0;
  const idx: number[] = [];
  for (const p of b.parts) {
    pos.set(p.positions, o);
    for (const i of p.indices) idx.push(i + o / 3);
    o += p.positions.length;
  }
  return new Cloud(surfacePoints(pos, idx));
}

const featuresOf = (templateId: string, C: Cloud) => (BOTTOMS.has(templateId) ? bottomFeatures(C) : topFeatures(C));
const buildFeatures = (templateId: string, m: MeasurementValues) => featuresOf(templateId, builtCloud(templateId, m));

/** The reference at the built garment's height, so gap thresholds mean the same on both. */
function refCloud(ref: ReferenceMesh, height: number): Cloud {
  const k = height / 70;
  ref.samples ??= surfacePoints(ref.positions, null);
  return new Cloud(ref.samples.map((v) => v * k));
}

/**
 * Measurements that give the parametric garment the reference's proportions, starting from `base`
 * (the chosen size): the anchor girth stays, everything else is scaled from the reference relative to it.
 */
export function matchProportions(templateId: string, base: MeasurementValues, ref: ReferenceMesh): MeasurementValues {
  const bottoms = BOTTOMS.has(templateId);
  const anchor = bottoms ? 'hip' : 'hem';
  const B = builtCloud(templateId, base);
  const start = featuresOf(templateId, B);
  if (!start?.[anchor]) return base;
  // Reference scaled until its anchor girth equals the garment's (two passes: features depend on scale).
  let h = B.maxY - B.minY, target: Features | null = null;
  for (let pass = 0; pass < 3; pass++) {
    target = featuresOf(templateId, refCloud(ref, h));
    if (!target?.[anchor]) return base;
    h *= start[anchor]! / target[anchor]!;
  }
  const keys = bottoms ? BOTTOM_KEYS : TOP_KEYS;
  const defs = new Map(getSchema(templateId).definitions.map((d) => [d.key, d]));
  let m = { ...base };
  let f = start;
  for (let it = 0; it < 4; it++) {
    const next = { ...m };
    for (const [feat, key] of Object.entries(keys)) {
      const t = target![feat]!, cur = f[feat];
      if (!(key in m) || !Number.isFinite(t) || !cur || !Number.isFinite(cur)) continue;
      const d = defs.get(key);
      const v = m[key]! * Math.max(0.6, Math.min(1.6, t / cur));
      next[key] = Math.round(Math.max(d?.min ?? 0, Math.min(d?.max ?? 500, v)) * 10) / 10;
    }
    if (bottoms && 'inseam' in next) next.inseam = Math.round((next.outseam! - next.rise!) * 10) / 10;
    // Chest follows the waist (the chest section is crossed by hanging sleeves); armhole depth the length.
    if (!bottoms && 'chestWidth' in next) next.chestWidth = Math.round(next.waistWidth! * (base.chestWidth! / base.waistWidth!) * 10) / 10;
    if (!bottoms && 'armholeDepth' in next) next.armholeDepth = Math.round(base.armholeDepth! * (next.bodyLength! / base.bodyLength!) * 10) / 10;
    if (!bottoms && 'shoulderWidth' in next) next.shoulderWidth = Math.round(Math.min(next.hemWidth! + 1, base.shoulderWidth! * (next.chestWidth! / base.chestWidth!)) * 10) / 10;
    m = next;
    const nf = buildFeatures(templateId, m);
    if (!nf) break;
    f = nf;
  }
  return m;
}

/** Scale and offset that place the reference over the built garment (same anchor girth, same hem / waist). */
export function referenceFit(templateId: string, m: MeasurementValues, ref: ReferenceMesh, buildMinY: number, buildMaxY: number): { scale: number; y: number } {
  const bottoms = BOTTOMS.has(templateId);
  const B = builtCloud(templateId, m);
  const h = B.maxY - B.minY;
  const C = refCloud(ref, h);
  const a = bottoms ? bottomFeatures(C)?.hip : topFeatures(C).hem;
  const b = featuresOf(templateId, B);
  const scale = (a && b ? (bottoms ? b.hip! : b.hem!) / a : 1) * (h / 70);
  // Tops: hems level; bottoms: waistbands level (reference positions are on y ≥ 0, 70 tall).
  return { scale: Number.isFinite(scale) ? scale : 1, y: bottoms ? buildMaxY - 70 * scale : buildMinY };
}


// ───────────────────────────── imported models follow the measurements ─────────────────────────────

/** Points of a build, centred and normalised to 70 cm tall (the reference space), for type detection. */
export function referenceFromBuild(build: GarmentBuild): ReferenceMesh {
  const n = build.parts.reduce((a, p) => a + p.positions.length, 0);
  const pos = new Float32Array(n);
  let o = 0;
  for (const p of build.parts) pos.set(p.positions, o), (o += p.positions.length);
  const [x0, y0, z0] = build.bounds.min, [x1, y1, z1] = build.bounds.max;
  const k = 70 / Math.max(y1 - y0, 1e-6);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i]! - (x0 + x1) / 2) * k;
    pos[i + 1] = (pos[i + 1]! - y0) * k;
    pos[i + 2] = (pos[i + 2]! - (z0 + z1) / 2) * k;
  }
  return { positions: pos, geometry: new THREE.BufferGeometry(), map: null, colorHex: null };
}

const landmarkCache = new WeakMap<GarmentBuild, { bottoms: boolean; f: Features; cx: number; cz: number }>();

function landmarks(build: GarmentBuild) {
  let l = landmarkCache.get(build);
  if (l) return l;
  const n = build.parts.reduce((a, p) => a + p.positions.length, 0);
  const pos = new Float32Array(n);
  const idx: number[] = [];
  let o = 0;
  for (const p of build.parts) {
    pos.set(p.positions, o);
    for (const i of p.indices) idx.push(i + o / 3);
    o += p.positions.length;
  }
  // Measured about the model's own centre line.
  const cx = (build.bounds.min[0] + build.bounds.max[0]) / 2, cz = (build.bounds.min[2] + build.bounds.max[2]) / 2;
  for (let i = 0; i < pos.length; i += 3) (pos[i] = pos[i]! - cx), (pos[i + 2] = pos[i + 2]! - cz);
  const C = new Cloud(surfacePoints(pos, idx));
  const b = bottomFeatures(C);
  l = b && b.rise! < b.length! * 0.6 ? { bottoms: true, f: b, cx, cz } : { bottoms: false, f: topFeatures(C), cx, cz };
  landmarkCache.set(build, l);
  return l;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * An imported (fixed-shape) model reshaped by the measurements: `base` is what the model was imported
 * at, `m` the current values. Tops: girth from hem through waist to chest, body length from the
 * shoulder down, sleeves carried out with the chest and stretched along their own axis (length) and
 * across it (opening). Bottoms: length from the waistband down, hip / waist above the crotch,
 * thigh → knee → opening along each leg. UVs (the print layout) are kept, so artwork stays on its piece.
 */
export function morphBuild(build: GarmentBuild, base: MeasurementValues, m: MeasurementValues): GarmentBuild {
  const r = (k: string) => {
    const a = base[k], b = m[k];
    return a && b ? b / a : 1;
  };
  const L = landmarks(build);
  const f = L.f;
  const keys = L.bottoms ? ['hip', 'waist', 'outseam', 'thigh', 'knee', 'legOpening'] : ['chestWidth', 'waistWidth', 'hemWidth', 'bodyLength', 'sleeveLength', 'sleeveOpening'];
  if (keys.every((k) => Math.abs(r(k) - 1) < 1e-4)) return build;
  let move: (x: number, y: number, z: number, out: number[]) => void;
  if (!L.bottoms) {
    const hemY = f._hemY!, shY = f._shoulderY!, w = f._w!, H = f._L!;
    const rc = r('chestWidth'), rw = r('waistWidth'), rh = r('hemWidth'), rl = r('bodyLength'), rs = r('sleeveLength'), ro = r('sleeveOpening');
    const dir = new THREE.Vector3(f._dx ?? 0.5, f._dy ?? -0.8, f._dz ?? 0).normalize();
    const reach = f._reach ?? 20;
    // Shoulder corner (sleeve pivot) and how far it moves with the length change below the shoulder line.
    const pivotY = shY - 0.12 * H;
    const pivotDy = -(shY - pivotY) * (rl - 1);
    move = (x, y, z, out) => {
      const ax = Math.abs(x), sg = x < 0 ? -1 : 1;
      // Torso: girth scale by height (hem → waist → chest), length from the shoulder line down.
      const u = Math.max(0, Math.min(1, (y - hemY) / H));
      const sc = u < 0.3 ? lerp(rh, rw, u / 0.3) : lerp(rw, rc, smooth(0.3, 0.55, u));
      const ty = y < shY ? shY - (shY - y) * rl : y;
      // Sleeve: about the shoulder corner, carried out with the chest.
      const Sx = sg * w;
      const dx = sg * dir.x, dy = dir.y, dz = dir.z;
      const qx = x - Sx, qy = y - pivotY, qz = z;
      const a = qx * dx + qy * dy + qz * dz;
      const rx = qx - dx * a, ry = qy - dy * a, rz = qz - dz * a;
      const ko = lerp(1, ro, smooth(0, reach, a));
      const sx = Sx * rc + dx * a * rs + rx * ko;
      const sy = pivotY + pivotDy + dy * a * rs + ry * ko;
      const sz = dz * a * rs + rz * ko;
      // Blend: torso inside the body's width, sleeve outside it (sleeves start above the lower body).
      const t = smooth(w, w + 5, ax) * smooth(hemY + 0.25 * H, hemY + 0.35 * H, y);
      out[0] = lerp(x * sc, sx, t);
      out[1] = lerp(ty, sy, t);
      out[2] = lerp(z * sc, sz, t);
    };
  } else {
    const top = f._top!, bottom = f._bottom!, crotch = f._crotchY!, legX = f._legX!;
    const ro = r('outseam'), rh = r('hip'), rw = r('waist'), rt = r('thigh'), rk = r('knee'), rop = r('legOpening');
    move = (x, y, z, out) => {
      const ax = Math.abs(x), sg = x < 0 ? -1 : 1;
      out[1] = top - (top - y) * ro;
      // Above the crotch: hip, drawing in to the waist at the top.
      const u = Math.max(0, Math.min(1, (y - crotch) / Math.max(top - crotch, 1)));
      const sh = lerp(rh, rw, smooth(0.6, 1, u));
      // Legs: about each leg's centre, thigh → knee → opening.
      const t = Math.max(0, Math.min(1, (crotch - y) / Math.max(crotch - bottom, 1)));
      const sl = t < 0.48 ? lerp(rt, rk, t / 0.48) : lerp(rk, rop, (t - 0.48) / 0.52);
      const lx = sg * (legX * rh + (ax - legX) * sl), lz = z * sl;
      const k = smooth(crotch + 2, crotch - 4, y);
      out[0] = lerp(x * sh, lx, k);
      out[2] = lerp(z * sh, lz, k);
    };
  }
  const out = [0, 0, 0];
  const parts = build.parts.map((p) => {
    const P = new Float32Array(p.positions.length);
    for (let i = 0; i < P.length; i += 3) {
      move(p.positions[i]! - L.cx, p.positions[i + 1]!, p.positions[i + 2]! - L.cz, out);
      P[i] = out[0]! + L.cx;
      P[i + 1] = out[1]!;
      P[i + 2] = out[2]! + L.cz;
    }
    return { ...p, positions: P, normals: new Float32Array(0) };
  });
  computeNormals(parts).forEach((nrm, i) => (parts[i]!.normals = nrm as Float32Array<ArrayBuffer>));
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (let i = 0; i < p.positions.length; i += 3)
      for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k]!, p.positions[i + k]!)), (max[k] = Math.max(max[k]!, p.positions[i + k]!));
  return { ...build, parts, bounds: { min, max } };
}
