/**
 * Bridge between DOM pointer handling and the Three.js scene.
 * Populated by <ViewportBridge/> inside the R3F canvas; used by DOM-level controllers
 * (asset drag from the library, 3D manipulation) that need raycasts outside React's render cycle.
 */
import * as THREE from 'three';
import type { PanelPoint } from '@loomcad/shared-types';
import { uvToPanelPoint } from '@loomcad/garment-engine';
import type CameraControlsImpl from 'camera-controls';
import { useStudio } from './store';

export interface SurfaceHit extends PanelPoint {
  uv: THREE.Vector2;
  point: THREE.Vector3;
  distance: number;
}

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

export const bridge = {
  camera: null as THREE.Camera | null,
  gl: null as THREE.WebGLRenderer | null,
  scene: null as THREE.Scene | null,
  /** Outer (FrontSide) printable panel mesh — the raycast target. */
  panelMesh: null as THREE.Mesh | null,
  /** Live cloth simulation hand controls (garment cm), set while a drape is running. */
  cloth: null as null | { grab(at: [number, number, number]): void; drag(to: [number, number, number]): void; release(): void },
  controls: null as CameraControlsImpl | null,
  interacting: false,
  /** Set by the 2D pattern editor: client point → piece-local point when over a pattern piece. */
  patternPick: null as null | ((clientX: number, clientY: number) => PanelPoint | null),

  canvasRect(): DOMRect | null {
    return this.gl?.domElement.getBoundingClientRect() ?? null;
  },

  isOverCanvas(clientX: number, clientY: number): boolean {
    const r = this.canvasRect();
    return !!r && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  },

  /** Raycast the garment surface under a client-space pointer. Returns the panel-local hit. */
  raycast(clientX: number, clientY: number): SurfaceHit | null {
    const r = this.canvasRect();
    if (!r || !this.camera || !this.panelMesh) return null;
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, this.camera);
    const hits = raycaster.intersectObject(this.panelMesh, false);
    const h = hits[0];
    if (!h || !h.uv) return null;
    const pp = uvToPanelPoint(useStudio.getState().build.atlas, h.uv.x, h.uv.y);
    if (!pp) return null;
    return { ...pp, uv: h.uv.clone(), point: h.point.clone(), distance: h.distance };
  },

  /**
   * Inverse mapping: panel-local point → world position on the garment surface → client pixels.
   * Finds the mesh triangle whose UVs contain the point (barycentric interpolation).
   * Used by e2e tests and future features such as dimension annotations.
   */
  panelPointToClient(p: PanelPoint): { x: number; y: number; visible: boolean } | null {
    const mesh = this.panelMesh;
    const cam = this.camera;
    const r = this.canvasRect();
    if (!mesh || !cam || !r) return null;
    const atlas = useStudio.getState().build.atlas;
    const isl = atlas.islands.find((i) => i.panelId === p.panelId);
    if (!isl) return null;
    const u = (isl.left + isl.originX + p.x) / atlas.sizeCm;
    const v = 1 - (isl.top + p.y) / atlas.sizeCm;
    const g = mesh.geometry;
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const idx = g.getIndex()!;
    const a = new THREE.Vector2(), b = new THREE.Vector2(), c = new THREE.Vector2();
    for (let t = 0; t < idx.count; t += 3) {
      const ia = idx.getX(t), ib = idx.getX(t + 1), ic = idx.getX(t + 2);
      a.fromBufferAttribute(uv, ia);
      b.fromBufferAttribute(uv, ib);
      c.fromBufferAttribute(uv, ic);
      const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(d) < 1e-12) continue;
      const w1 = ((b.y - c.y) * (u - c.x) + (c.x - b.x) * (v - c.y)) / d;
      const w2 = ((c.y - a.y) * (u - c.x) + (a.x - c.x) * (v - c.y)) / d;
      const w3 = 1 - w1 - w2;
      if (w1 < -1e-6 || w2 < -1e-6 || w3 < -1e-6) continue;
      const world = new THREE.Vector3()
        .fromBufferAttribute(pos, ia)
        .multiplyScalar(w1)
        .add(new THREE.Vector3().fromBufferAttribute(pos, ib).multiplyScalar(w2))
        .add(new THREE.Vector3().fromBufferAttribute(pos, ic).multiplyScalar(w3))
        .applyMatrix4(mesh.matrixWorld);
      const ndcP = world.clone().project(cam);
      const x = r.left + ((ndcP.x + 1) / 2) * r.width;
      const y = r.top + ((1 - ndcP.y) / 2) * r.height;
      const back = this.raycast(x, y);
      const visible = !!back && back.panelId === p.panelId && Math.hypot(back.x - p.x, back.y - p.y) < 1.5;
      return { x, y, visible };
    }
    return null;
  },

  /** Physical centimetres covered by one screen pixel at a world point (for handle sizing). */
  cmPerPixel(at?: THREE.Vector3): number {
    const cam = this.camera;
    const h = this.gl?.domElement.clientHeight || 800;
    if (!cam) return 0.1;
    if ((cam as THREE.OrthographicCamera).isOrthographicCamera) {
      const o = cam as THREE.OrthographicCamera;
      return (((o.top - o.bottom) / o.zoom) * 100) / h;
    }
    const p = cam as THREE.PerspectiveCamera;
    const d = at ? p.position.distanceTo(at) : p.position.length();
    return ((2 * d * Math.tan(THREE.MathUtils.degToRad(p.fov) / 2)) * 100) / h;
  },
};
