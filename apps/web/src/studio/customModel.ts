/**
 * Imported garment models (GLB / glTF binary, e.g. draped in CLO3D or Marvelous Designer and cleaned
 * up in Blender) converted into a GarmentBuild, so printing, colours, layers and export work on them
 * exactly as on the parametric T-shirt.
 *
 * - Pieces come from mesh / material names: front, back, sleeve (left/right), hood, pocket; collar, rib,
 *   cuff, hem, band … become trims. Unnamed pieces are numbered.
 * - The model's UV layout is the print layout: each piece's UV bounds become its print area, scaled to
 *   real centimetres from the ratio of 3D surface area to UV area.
 * - Units are detected from the model height (m, cm or mm). glTF convention: +Y up, +Z front.
 * - Baked normal / ambient-occlusion maps on the model's material are kept.
 *
 * Fixed shape: measurements, cut and the cloth simulation don't apply to an imported model.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { GarmentBuild, GarmentMeshPart, PanelInfo } from '@loomcad/garment-engine';
import type { AtlasIsland, CustomModelRef, DesignZone } from '@loomcad/shared-types';
import { getModel } from './modelStore';

export const CUSTOM_TEMPLATE_ID = 'custom-model';

export interface CustomMaps {
  normal: THREE.Texture | null;
  ao: THREE.Texture | null;
}

const builds = new Map<string, GarmentBuild>();
const errors = new Map<string, string>();
const pending = new Map<string, Promise<GarmentBuild>>();
const maps = new WeakMap<GarmentBuild, CustomMaps>();

export const isCustomBuild = (b: GarmentBuild) => b.templateId === CUSTOM_TEMPLATE_ID;
export const customMapsFor = (b: GarmentBuild): CustomMaps | undefined => maps.get(b);
/** A reshaped copy of an imported build keeps the model's baked maps. */
export function shareCustomMaps(from: GarmentBuild, to: GarmentBuild) {
  const m = maps.get(from);
  if (m) maps.set(to, m);
}
/** Converted build, once loaded. */
export const customBuildFor = (ref: CustomModelRef) => builds.get(ref.url);
export const customModelError = (ref: CustomModelRef) => errors.get(ref.url);

let loader: GLTFLoader | null = null;
export function gltfLoader() {
  if (loader) return loader;
  const draco = new DRACOLoader();
  draco.setDecoderPath('/draco/');
  loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

export async function bytesFor(ref: CustomModelRef): Promise<ArrayBuffer> {
  if (ref.url.startsWith('idb:')) {
    const blob = await getModel(ref.url.slice(4));
    if (!blob) throw new Error('The model file is no longer stored in this browser. Import it again.');
    return blob.arrayBuffer();
  }
  const r = await fetch(ref.url, { credentials: 'include' });
  if (!r.ok) throw new Error(`Could not download the model (${r.status})`);
  return r.arrayBuffer();
}

/** Load and convert (cached per URL). */
export function loadCustomModel(ref: CustomModelRef): Promise<GarmentBuild> {
  const hit = builds.get(ref.url);
  if (hit) return Promise.resolve(hit);
  let p = pending.get(ref.url);
  if (!p) {
    p = bytesFor(ref)
      .then((buf) => parseGlb(buf))
      .then((b) => {
        builds.set(ref.url, b);
        errors.delete(ref.url);
        return b;
      })
      .catch((e: Error) => {
        errors.set(ref.url, e.message);
        throw e;
      })
      .finally(() => pending.delete(ref.url));
    pending.set(ref.url, p);
  }
  return p;
}

/** Parse a GLB buffer into a GarmentBuild (throws with a readable message). */
export async function parseGlb(buf: ArrayBuffer): Promise<GarmentBuild> {
  const gltf = await gltfLoader().parseAsync(buf, '/');
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.Mesh);
  });
  if (!meshes.length) throw new Error('No meshes found in the file.');

  // ── units from the overall height ──
  const box = new THREE.Box3().setFromObject(scene);
  const h = box.max.y - box.min.y;
  const unit = h < 5 ? 100 : h > 400 ? 0.1 : 1; // m → cm, mm → cm, cm
  const centre = box.getCenter(new THREE.Vector3());

  // ── classify pieces ──
  const nameOf = (m: THREE.Mesh) => {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const names = [m.name, ...mats.map((x) => x.name)];
    for (let p = m.parent; p && p !== scene; p = p.parent) names.push(p.name);
    return names.join(' ').toLowerCase();
  };
  const TRIM = /(collar|rib|neck|cuff|hem|band|binding|trim|placket|cord|string|zip|button|label|eyelet)/;
  let unnamed = 0;
  const classify = (m: THREE.Mesh, cx: number): { kind: 'panel' | 'trim'; panelId: string | null; label: string } => {
    const n = nameOf(m);
    if (TRIM.test(n) && !/(front|back|sleeve|body)/.test(n.replace(/back ?neck|neck ?back/g, ''))) return { kind: 'trim', panelId: null, label: 'Trim' };
    if (/sleeve|arm/.test(n)) {
      const left = /(left|\bl\b|_l\b|\.l\b)/.test(n) ? true : /(right|\br\b|_r\b|\.r\b)/.test(n) ? false : cx > 0;
      return { kind: 'panel', panelId: left ? 'sleeve-left' : 'sleeve-right', label: left ? 'Left sleeve' : 'Right sleeve' };
    }
    if (/front/.test(n)) return { kind: 'panel', panelId: 'front', label: 'Front' };
    if (/back/.test(n)) return { kind: 'panel', panelId: 'back', label: 'Back' };
    if (/hood/.test(n)) return { kind: 'panel', panelId: 'hood', label: 'Hood' };
    if (/pocket/.test(n)) return { kind: 'panel', panelId: 'pocket', label: 'Pocket' };
    unnamed++;
    return { kind: 'panel', panelId: `piece-${unnamed}`, label: `Piece ${unnamed}` };
  };

  const parts: GarmentMeshPart[] = [];
  const labels = new Map<string, string>();
  let normalMap: THREE.Texture | null = null;
  let aoMap: THREE.Texture | null = null;
  const nm = new THREE.Matrix3();
  for (const mesh of meshes) {
    const g = mesh.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position');
    const uv = g.getAttribute('uv');
    if (!pos || !uv) continue; // pieces without UVs can't carry prints
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const nor = g.getAttribute('normal');
    const n = pos.count;
    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    const uvs = new Float32Array(n * 2);
    nm.getNormalMatrix(mesh.matrixWorld);
    const v = new THREE.Vector3();
    let cx = 0;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).sub(centre).multiplyScalar(unit);
      positions.set([v.x, v.y, v.z], i * 3);
      cx += v.x;
      v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      normals.set([v.x, v.y, v.z], i * 3);
      // glTF UVs have v downward; the app's atlas convention has v upward.
      uvs[i * 2] = uv.getX(i);
      uvs[i * 2 + 1] = 1 - uv.getY(i);
    }
    const index = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: n }, (_, i) => i);
    const c = classify(mesh, cx / n);
    if (c.panelId) labels.set(c.panelId, c.label);
    parts.push({ id: `${c.panelId ?? 'trim'}-${parts.length}`, kind: c.kind, panelId: c.panelId, positions, normals, uvs, indices: index });
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    if (c.kind === 'panel') {
      normalMap ??= mat.normalMap ?? null;
      aoMap ??= mat.aoMap ?? null;
    }
  }
  const panels = parts.filter((p) => p.kind === 'panel');
  if (!panels.length) throw new Error('No printable pieces: the model needs UV coordinates.');

  // ── real size of the UV square: 3D area / UV area over the printable pieces ──
  let a3 = 0, a2 = 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (const p of panels) {
    for (let t = 0; t < p.indices.length; t += 3) {
      const i = p.indices[t]!, j = p.indices[t + 1]!, k = p.indices[t + 2]!;
      A.fromArray(p.positions, i * 3);
      B.fromArray(p.positions, j * 3);
      C.fromArray(p.positions, k * 3);
      a3 += B.clone().sub(A).cross(C.clone().sub(A)).length() / 2;
      const ux = p.uvs[j * 2]! - p.uvs[i * 2]!, uy = p.uvs[j * 2 + 1]! - p.uvs[i * 2 + 1]!;
      const vx = p.uvs[k * 2]! - p.uvs[i * 2]!, vy = p.uvs[k * 2 + 1]! - p.uvs[i * 2 + 1]!;
      a2 += Math.abs(ux * vy - uy * vx) / 2;
    }
  }
  const sizeCm = a2 > 1e-6 ? Math.sqrt(a3 / a2) : 100;

  // ── one print island per piece: its UV bounds (atlas cm, y down from the top) ──
  const islands: AtlasIsland[] = [];
  const panelInfo: PanelInfo[] = [];
  const zones: DesignZone[] = [];
  for (const id of [...new Set(panels.map((p) => p.panelId!))]) {
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of panels)
      if (p.panelId === id)
        for (let i = 0; i < p.uvs.length; i += 2) {
          const u = Math.min(1, Math.max(0, p.uvs[i]!)), w = Math.min(1, Math.max(0, p.uvs[i + 1]!));
          u0 = Math.min(u0, u);
          u1 = Math.max(u1, u);
          v0 = Math.min(v0, w);
          v1 = Math.max(v1, w);
        }
    const width = Math.max(1, (u1 - u0) * sizeCm), height = Math.max(1, (v1 - v0) * sizeCm);
    islands.push({ panelId: id, left: u0 * sizeCm, top: (1 - v1) * sizeCm, width, height, originX: width / 2 });
    panelInfo.push({ id, name: labels.get(id) ?? id, width, height, minX: -width / 2, maxX: width / 2 });
    zones.push({
      id: `${id}-print`,
      name: `${labels.get(id) ?? id} print`,
      panelId: id,
      bounds: { x0: -width * 0.46, y0: height * 0.04, x1: width * 0.46, y1: height * 0.96 },
      defaultWidth: Math.min(28, width * 0.5),
      anchor: { x: 0, y: height * 0.35 },
    });
  }

  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (let i = 0; i < p.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k]!, p.positions[i + k]!);
        max[k] = Math.max(max[k]!, p.positions[i + k]!);
      }

  const build: GarmentBuild = { templateId: CUSTOM_TEMPLATE_ID, parts, atlas: { sizeCm, islands }, panels: panelInfo, zones, bounds: { min, max } };
  if (normalMap) normalMap.repeat.set(1, 1);
  maps.set(build, { normal: normalMap, ao: aoMap });
  return build;
}
