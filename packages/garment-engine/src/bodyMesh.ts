/**
 * A wearer from a 3D body model (GLB, A-pose, facing +z, y up): its landmarks (neck, shoulders, crotch,
 * arm axis and girths) and a signed-distance grid of the body without its arms, at real scale (cm).
 *
 * The drape uses the grid as the wearer's torso, head and legs; the arms stay animated capsules (they
 * lower into the sleeves) sized and placed from the model's own arms.
 */
import { FIT_MODEL } from '@loomcad/measurement-engine';

type V3 = [number, number, number];

export interface BodyMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

// ───────────────────────────── GLB ─────────────────────────────

type Mat4 = number[];
const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a: Mat4, b: Mat4): Mat4 => {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
};
interface GltfNode {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
const nodeMatrix = (n: GltfNode): Mat4 => {
  if (n.matrix) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (qy! * qy! + qz! * qz!)) * sx!, 2 * (qx! * qy! + qz! * qw!) * sx!, 2 * (qx! * qz! - qy! * qw!) * sx!, 0,
    2 * (qx! * qy! - qz! * qw!) * sy!, (1 - 2 * (qx! * qx! + qz! * qz!)) * sy!, 2 * (qy! * qz! + qx! * qw!) * sy!, 0,
    2 * (qx! * qz! + qy! * qw!) * sz!, 2 * (qy! * qz! - qx! * qw!) * sz!, (1 - 2 * (qx! * qx! + qy! * qy!)) * sz!, 0,
    tx!, ty!, tz!, 1,
  ];
};

/** All triangles of a binary glTF (node transforms applied), as one mesh. */
export function readGlbMesh(data: ArrayBuffer | Uint8Array): BodyMesh {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = null;
  let bin: Uint8Array | null = null;
  for (let off = 12; off + 8 <= u8.byteLength; ) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const chunk = u8.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error('GLB has no mesh data');
  const read = (ai: number): Float64Array => {
    const a = json.accessors[ai];
    const bv = json.bufferViews[a.bufferView];
    const comps = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type]!;
    const size = ({ 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 } as Record<number, number>)[a.componentType]!;
    const stride = bv.byteStride ?? comps * size;
    const base = bin!.byteOffset + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const view = new DataView(bin!.buffer);
    const out = new Float64Array(a.count * comps);
    for (let i = 0; i < a.count; i++)
      for (let c = 0; c < comps; c++) {
        const o = base + i * stride + c * size;
        out[i * comps + c] =
          a.componentType === 5126 ? view.getFloat32(o, true) : a.componentType === 5125 ? view.getUint32(o, true) : a.componentType === 5123 ? view.getUint16(o, true) : a.componentType === 5121 ? view.getUint8(o) : a.componentType === 5122 ? view.getInt16(o, true) : view.getInt8(o);
      }
    return out;
  };
  const pos: number[] = [], idx: number[] = [];
  const nodes: GltfNode[] = json.nodes ?? [];
  const visit = (ni: number, parent: Mat4) => {
    const n = nodes[ni]!;
    const m = mul(parent, nodeMatrix(n));
    if (n.mesh !== undefined)
      for (const p of json.meshes[n.mesh].primitives) {
        if ((p.mode ?? 4) !== 4 || p.attributes.POSITION === undefined) continue;
        const P = read(p.attributes.POSITION);
        const first = pos.length / 3;
        for (let i = 0; i < P.length; i += 3) {
          const x = P[i]!, y = P[i + 1]!, z = P[i + 2]!;
          pos.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
        }
        const I = p.indices !== undefined ? read(p.indices) : Float64Array.from({ length: P.length / 3 }, (_, i) => i);
        for (const i of I) idx.push(first + i);
      }
    for (const c of n.children ?? []) visit(c, m);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  const roots: number[] = scene?.nodes ?? nodes.map((_, i) => i);
  for (const r of roots) visit(r, IDENTITY);
  if (!idx.length) throw new Error('GLB has no triangles');
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

// ───────────────────────────── frame & landmarks ─────────────────────────────

/** Model → body frame: p' = ((x − cx)·s, (y − cy)·s, (z − cz)·s); floor at y = 0, centre line x = 0, mid chest z = 0. */
export interface BodyFrame {
  s: number;
  cx: number;
  cy: number;
  cz: number;
}

/** Scale a body model to `height` cm and put it in the body frame. Returns the transformed vertices. */
export function bodyFrame(mesh: BodyMesh, height = 178): { frame: BodyFrame; vertices: Float32Array } {
  const P = mesh.positions;
  const n = P.length / 3;
  let minY = Infinity, maxY = -Infinity, sx = 0;
  for (let i = 0; i < n; i++) {
    minY = Math.min(minY, P[i * 3 + 1]!);
    maxY = Math.max(maxY, P[i * 3 + 1]!);
    sx += P[i * 3]!;
  }
  const s = height / (maxY - minY), cx = sx / n, cy = minY;
  // Mid chest depth (70–74 % of the height, near the centre line) → z = 0.
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const y = (P[i * 3 + 1]! - cy) * s, x = (P[i * 3]! - cx) * s;
    if (y > 0.7 * height && y < 0.74 * height && Math.abs(x) < 8) (z0 = Math.min(z0, P[i * 3 + 2]!)), (z1 = Math.max(z1, P[i * 3 + 2]!));
  }
  const cz = Number.isFinite(z0) ? (z0 + z1) / 2 : 0;
  const V = new Float32Array(P.length);
  for (let i = 0; i < n; i++) {
    V[i * 3] = (P[i * 3]! - cx) * s;
    V[i * 3 + 1] = (P[i * 3 + 1]! - cy) * s;
    V[i * 3 + 2] = (P[i * 3 + 2]! - cz) * s;
  }
  return { frame: { s, cx, cy, cz }, vertices: V };
}

export interface BodyLandmarks {
  /** Standing height (cm). */
  height: number;
  frame: BodyFrame;
  /** Narrowest point of the neck (y) and its half width. */
  neckY: number;
  neckHalf: number;
  /** Top of the shoulder line at |x| = i cm (below the head), y. */
  shoulderTop: number[];
  /** Crotch height. */
  crotchY: number;
  armpitY: number;
  /** Centre (front–back) of the neck just above the shoulders. */
  neckZ: number;
  /** Chest girth under the arms, as a tape measure reads it (cm). */
  chestGirth: number;
  /** Hip girth (fullest, between the crotch and the waist). */
  hipGirth: number;
  /** Right arm (x > 0): shoulder joint, unit direction down the arm, lengths and radii (cm). */
  joint: V3;
  armDir: V3;
  upperLen: number;
  foreLen: number;
  /** Shoulder, above-elbow, below-elbow, wrist. */
  armR: [number, number, number, number];
  /** Arm-axis distance from the joint to the fingertips. */
  armReach: number;
}

export interface BakedBody extends BodyLandmarks {
  /** Signed distance (cm, < 0 inside) of the body without arms, symmetric: cells x = 0..nx-1 (|x|), y = 0..ny-1, z = z0..z0+nz-1. */
  grid: Float32Array;
  nx: number;
  ny: number;
  nz: number;
  z0: number;
  /** The right arm alone (x > 0, at the model's pose), same z range: cells x = ax0.., y = ay0... */
  arm: { grid: Float32Array; x0: number; y0: number; nx: number; ny: number };
}


// ───────────────────────────── distance grid ─────────────────────────────

/** Closest-point distance² from p to triangle abc (Ericson). */
function triDist2(px: number, py: number, pz: number, t: Float64Array, o: number): number {
  const ax = t[o]!, ay = t[o + 1]!, az = t[o + 2]!;
  const abx = t[o + 3]! - ax, aby = t[o + 4]! - ay, abz = t[o + 5]! - az;
  const acx = t[o + 6]! - ax, acy = t[o + 7]! - ay, acz = t[o + 8]! - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let qx: number, qy: number, qz: number;
  if (d1 <= 0 && d2 <= 0) (qx = ax), (qy = ay), (qz = az);
  else {
    const bpx = px - ax - abx, bpy = py - ay - aby, bpz = pz - az - abz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - ax - acx, cpy = py - ay - acy, cpz = pz - az - acz;
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) (qx = ax + abx), (qy = ay + aby), (qz = az + abz);
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      const v = d1 / (d1 - d3);
      (qx = ax + abx * v), (qy = ay + aby * v), (qz = az + abz * v);
    } else if (d6 >= 0 && d5 <= d6) (qx = ax + acx), (qy = ay + acy), (qz = az + acz);
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6);
      (qx = ax + acx * w), (qy = ay + acy * w), (qz = az + acz * w);
    } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      const bx = ax + abx, by = ay + aby, bz = az + abz;
      (qx = bx + (acx - abx) * w), (qy = by + (acy - aby) * w), (qz = bz + (acz - abz) * w);
    } else {
      const den = 1 / (va + vb + vc);
      const v = vb * den, w = vc * den;
      (qx = ax + abx * v + acx * w), (qy = ay + aby * v + acy * w), (qz = az + abz * v + acz * w);
    }
  }
  return (px - qx) * (px - qx) + (py - qy) * (py - qy) + (pz - qz) * (pz - qz);
}

/** Distance (cm) carried exactly near the skin; beyond it the grid holds ±BAND. */
const BAND = 7;

/**
 * Bake a body model (A-pose, facing +z, y up) at `height` cm: its landmarks, read off the solid body,
 * and its arm-less, symmetric signed-distance grid (1 cm cells). ~1–3 s for 20k triangles.
 */
export function bakeBody(mesh: BodyMesh, height = 178): BakedBody {
  const { frame, vertices: V } = bodyFrame(mesh, height);
  const H = height;
  const I = mesh.indices;
  const nt = I.length / 3;
  const T = new Float64Array(nt * 9);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) T[t * 9 + k * 3 + c] = V[I[t * 3 + k]! * 3 + c]!;
  let zMin = Infinity, zMax = -Infinity, xMax = 0;
  for (let i = 0; i < V.length; i += 3) (zMin = Math.min(zMin, V[i + 2]!)), (zMax = Math.max(zMax, V[i + 2]!)), (xMax = Math.max(xMax, Math.abs(V[i]!)));
  // Full width (arms and hands included) for the landmarks; the stored grid keeps the torso width.
  const X = Math.ceil(xMax) + 2;
  const nxF = 2 * X + 1, ny = Math.ceil(H) + 4, z0 = Math.floor(zMin) - 4, nz = Math.ceil(zMax) + 4 - z0 + 1;
  const cell = (xi: number, yi: number, zi: number) => (zi * ny + yi) * nxF + xi;
  // Unsigned distance within the band, triangle by triangle.
  const dist = new Float32Array(nxF * ny * nz).fill(BAND * BAND);
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const x0 = Math.max(-X, Math.ceil(Math.min(T[o]!, T[o + 3]!, T[o + 6]!) - BAND)), x1 = Math.min(X, Math.floor(Math.max(T[o]!, T[o + 3]!, T[o + 6]!) + BAND));
    const y0 = Math.max(0, Math.ceil(Math.min(T[o + 1]!, T[o + 4]!, T[o + 7]!) - BAND)), y1 = Math.min(ny - 1, Math.floor(Math.max(T[o + 1]!, T[o + 4]!, T[o + 7]!) + BAND));
    const za = Math.max(z0, Math.ceil(Math.min(T[o + 2]!, T[o + 5]!, T[o + 8]!) - BAND)), zb = Math.min(z0 + nz - 1, Math.floor(Math.max(T[o + 2]!, T[o + 5]!, T[o + 8]!) + BAND));
    for (let z = za; z <= zb; z++)
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const c = cell(x + X, y, z - z0);
          const d = triDist2(x, y, z, T, o);
          if (d < dist[c]!) dist[c] = d;
        }
  }
  // Inside / outside: ray parity along z through each (x, y) column.
  const cols: number[][] = Array.from({ length: nxF * ny }, () => []);
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const xa = Math.max(-X, Math.ceil(Math.min(T[o]!, T[o + 3]!, T[o + 6]!))), xb = Math.min(X, Math.floor(Math.max(T[o]!, T[o + 3]!, T[o + 6]!)));
    const ya = Math.max(0, Math.ceil(Math.min(T[o + 1]!, T[o + 4]!, T[o + 7]!))), yb = Math.min(ny - 1, Math.floor(Math.max(T[o + 1]!, T[o + 4]!, T[o + 7]!)));
    const ax = T[o]!, ay = T[o + 1]!, bx = T[o + 3]!, by = T[o + 4]!, cx = T[o + 6]!, cy = T[o + 7]!;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-12) continue;
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++) {
        // Jittered sample point avoids hitting shared edges exactly.
        const px = x + 1e-4, py = y + 2e-4;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        cols[y * nxF + x + X]!.push(l1 * T[o + 2]! + l2 * T[o + 5]! + l3 * T[o + 8]!);
      }
  }
  const full = new Float32Array(nxF * ny * nz);
  for (let y = 0; y < ny; y++)
    for (let xi = 0; xi < nxF; xi++) {
      const hits = cols[y * nxF + xi]!.sort((a, b) => a - b);
      let h = 0, inside = false;
      for (let zi = 0; zi < nz; zi++) {
        const z = z0 + zi;
        while (h < hits.length && hits[h]! < z) (inside = !inside), h++;
        const c = cell(xi, y, zi);
        const d = Math.sqrt(dist[c]!);
        full[c] = inside && h < hits.length ? -d : d;
      }
    }

  // ── landmarks from the solid body (x ≥ 0 side mirrored in: both halves count) ──
  /** Inside z-extent of the column at (|x|, y), or null. */
  const column = (ax: number, y: number): [number, number] | null => {
    let lo = Infinity, hi = -Infinity;
    for (const x of ax === 0 ? [X] : [X + ax, X - ax])
      for (let zi = 0; zi < nz; zi++) if (full[cell(x, y, zi)]! < 0) (lo = Math.min(lo, z0 + zi)), (hi = Math.max(hi, z0 + zi));
    return lo <= hi ? [lo, hi] : null;
  };
  /** Runs of solid columns along |x| at row y: [start, end] (inclusive). */
  const runs = (y: number): [number, number][] => {
    const r: [number, number][] = [];
    for (let x = 0; x <= X; x++) {
      if (!column(x, y)) continue;
      const last = r[r.length - 1];
      if (last && last[1] === x - 1) last[1] = x;
      else r.push([x, x]);
    }
    return r;
  };
  const rowRuns = Array.from({ length: ny }, (_, y) => runs(y));

  // Crotch: where the centre line's front-to-back section collapses from the pelvis to touching (or
  // parted) thighs: the highest row below the hips with under half the pelvis depth.
  const depth0 = (y: number) => {
    const z = column(0, y);
    return z ? z[1] - z[0] + 1 : 0;
  };
  const pelvis = Math.max(...[0.52, 0.54, 0.56].map((f) => depth0(Math.round(f * H))));
  let crotchY = 0.47 * H;
  for (let y = Math.round(0.56 * H); y > Math.round(0.3 * H); y--)
    if (depth0(y) < pelvis * 0.5) {
      crotchY = y + 0.5;
      break;
    }
  // Neck: the narrowest body row between the shoulders and the chin.
  let neckY = 0.86 * H, neckHalf = Infinity;
  for (let y = Math.round(0.8 * H); y <= Math.round(0.885 * H); y++) {
    const w = rowRuns[y]![0]?.[1] ?? 0;
    if (w > 0 && w < neckHalf) (neckHalf = w + 0.5), (neckY = y);
  }
  // Arms: above the crotch, rows where a second run (the arm) stands clear of the torso.
  const centres: V3[] = [];
  const armRows: { y: number; run: [number, number]; zr: number }[] = [];
  let armpitY = -Infinity, handY = Infinity;
  for (let y = Math.ceil(crotchY + 4); y < neckY; y++) {
    const r = rowRuns[y]!;
    if (r.length < 2 || r[0]![0] > 2) continue;
    const arm = r[r.length - 1]!;
    let sx = 0, sz = 0, c = 0, zr = 0;
    for (let x = arm[0]; x <= arm[1]; x++) {
      const z = column(x, y)!;
      sx += x;
      sz += (z[0] + z[1]) / 2;
      zr = Math.max(zr, (z[1] - z[0] + 1) / 2);
      c++;
    }
    centres.push([sx / c, y, sz / c]);
    armRows.push({ y, run: arm, zr });
    armpitY = Math.max(armpitY, y);
    handY = Math.min(handY, y);
  }
  if (centres.length < 10) throw new Error('Body model: arms not found (use an A-pose model with the arms clear of the body)');
  // Arm axis from the upper and lower arm (the hand, last ~0.1 H, is left out).
  const fit = centres.filter((p) => p[1] > handY + 0.08 * H);
  const C: V3 = [0, 0, 0];
  for (const p of fit) for (let k = 0; k < 3; k++) C[k]! += p[k]! / fit.length;
  const cov = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of fit) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) cov[a * 3 + b]! += (p[a]! - C[a]!) * (p[b]! - C[b]!);
  let D: V3 = [0.5, -0.8, 0];
  for (let it = 0; it < 60; it++) {
    const m: V3 = [0, 0, 0];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) m[a]! += cov[a * 3 + b]! * D[b]!;
    const l = Math.hypot(...m);
    D = [m[0] / l, m[1] / l, m[2] / l];
  }
  if (D[1] > 0) D = [-D[0], -D[1], -D[2]];
  const tAt = (y: number) => (y - C[1]) / D[1];
  // Top of the shoulder line at each |x| (below the chin), for the joint and the garment's HPS.
  const shoulderTop: number[] = [];
  for (let x = 0; x <= 40; x++) {
    let top = -Infinity;
    for (let y = Math.min(ny - 1, Math.round(neckY) + 1); y >= 0 && top === -Infinity; y--) if (x <= X && column(x, y)) top = y;
    shoulderTop.push(Number.isFinite(top) ? top : (shoulderTop[x - 1] ?? neckY));
  }
  const topAt = (ax: number) => shoulderTop[Math.max(0, Math.min(40, Math.round(ax)))]!;
  // Chest / bust girth: the fullest convex hull (a tape measure bridges the hollows) of the torso section
  // in the band under the arms.
  const girthAt = (y: number) => {
    const torso = rowRuns[y]?.[0];
    const pts: [number, number][] = [];
    if (!torso || torso[0] > 1) return 0;
    for (let x = torso[0]; x <= torso[1]; x++) {
      const z = column(x, y);
      if (z) pts.push([x + 0.5, z[0] - 0.5], [x + 0.5, z[1] + 0.5], [-x - 0.5, z[0] - 0.5], [-x - 0.5, z[1] + 0.5]);
    }
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const hull: [number, number][] = [];
    for (const pass of [pts, [...pts].reverse()]) {
      const start = hull.length;
      for (const p of pass) {
        while (hull.length >= start + 2 && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, p) <= 0) hull.pop();
        hull.push(p);
      }
      hull.pop();
    }
    let g = 0;
    for (let i = 0; i < hull.length; i++) g += Math.hypot(hull[(i + 1) % hull.length]![0] - hull[i]![0], hull[(i + 1) % hull.length]![1] - hull[i]![1]);
    return g;
  };
  let chestGirth = 0;
  for (let y = Math.round(armpitY - 0.09 * H); y <= armpitY; y++) if (rowRuns[y]!.length >= 2) chestGirth = Math.max(chestGirth, girthAt(y));
  let hipGirth = 0;
  for (let y = Math.ceil(crotchY + 3); y <= Math.round(crotchY + 0.12 * H); y++) if (rowRuns[y]![0]?.[0] === 0 && (rowRuns[y]!.length === 1 || rowRuns[y]![1]![0] > rowRuns[y]![0]![1] + 6)) hipGirth = Math.max(hipGirth, girthAt(y));
  const neckCol = column(0, Math.round(topAt(neckHalf + 2) + 2));
  const neckZ = neckCol ? (neckCol[0] + neckCol[1]) / 2 : 0;
  // Shoulder joint on the arm axis, a little above where the arm parts from the body and at least ~7 cm
  // under the top of the shoulder there (the arm parts lower than the true armpit in a narrow A-pose).
  const t0 = tAt(armpitY + 4.5);
  const tJ = tAt(Math.max(armpitY + 4.5, topAt(C[0] + D[0] * t0) - 7));
  const joint: V3 = [C[0] + D[0] * tJ, C[1] + D[1] * tJ, C[2] + D[2] * tJ];
  // Segment lengths from the height (Drillis & Contini: upper arm 0.186 H, forearm 0.146 H, hand 0.108 H):
  // hands resting near the thighs or a bent elbow make the scan's own arm end unreliable.
  const upperLen = 0.186 * H, foreLen = 0.146 * H, wristT = upperLen + foreLen;
  const reach = Math.max(tAt(handY - 1) - tJ, wristT + 0.108 * H);
  // Girth: front-back half depth of the arm's horizontal section (an inclined round arm's depth is its diameter).
  const radius = (t: number) => {
    const y = joint[1] + D[1] * t;
    // Side to side the slice is the arm's width stretched by 1/|D.y|; front to back it is the arm's depth.
    const near = armRows.filter((r) => Math.abs(r.y - y) <= 1.5).map((r) => Math.max(r.zr, ((r.run[1] - r.run[0] + 1) * Math.abs(D[1])) / 2));
    return near.length ? near.reduce((a, b) => a + b, 0) / near.length : NaN;
  };
  const fb = (r: number, d: number) => (Number.isFinite(r) ? r : d);
  const armR: [number, number, number, number] = [
    fb(radius(Math.max(upperLen * 0.3, tAt(armpitY - 2) - tJ)), 5.5),
    fb(radius(upperLen - 3), 4.5),
    fb(radius(upperLen + 3), 4.2),
    fb(radius(wristT - 1), 2.9),
  ];
  armR[0] = Math.max(armR[0], armR[1]);
  armR[3] = Math.min(armR[3], armR[2] * 0.8);

  // Symmetric |x| torso grid, arms cut away (flat-ended tapered cylinder along each arm from just past the joint).
  const nx = Math.min(X, 36) + 1;
  const grid = new Float32Array(nx * ny * nz);
  const tA = 3, tE = upperLen, tB = reach + 3;
  const cutR = (t: number) => (t < tE ? armR[0] + (armR[1] - armR[0]) * (t / tE) : armR[2] + (6 - armR[2]) * Math.min(1, (t - tE) / (tB - tE))) + (t < tE * 0.6 ? 3 : 1.5);
  for (let zi = 0; zi < nz; zi++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        let d = 0.5 * (full[cell(X + x, y, zi)]! + full[cell(X - x, y, zi)]!);
        const q: V3 = [x - joint[0], y - joint[1], z0 + zi - joint[2]];
        const t = q[0] * D[0] + q[1] * D[1] + q[2] * D[2];
        const rad = Math.hypot(q[0] - D[0] * t, q[1] - D[1] * t, q[2] - D[2] * t);
        const cut = Math.max(rad - cutR(Math.max(tA, Math.min(tB, t))), tA - t, t - tB);
        d = Math.max(d, -cut);
        grid[(zi * ny + y) * nx + x] = d;
      }
  // The arm alone: the symmetric body inside the cut cylinder (strands and the hand included).
  const ax0 = Math.max(0, Math.floor(joint[0] - 12)), ax1 = X;
  const ay0 = Math.max(0, Math.floor(joint[1] + D[1] * (reach + 4) - 8)), ay1 = Math.min(ny - 1, Math.ceil(joint[1] + 12));
  const anx = ax1 - ax0 + 1, any = ay1 - ay0 + 1;
  const armGrid = new Float32Array(anx * any * nz);
  for (let zi = 0; zi < nz; zi++)
    for (let y = ay0; y <= ay1; y++)
      for (let x = ax0; x <= ax1; x++) {
        const d = 0.5 * (full[cell(X + x, y, zi)]! + full[cell(X - x, y, zi)]!);
        const q: V3 = [x - joint[0], y - joint[1], z0 + zi - joint[2]];
        const t = q[0] * D[0] + q[1] * D[1] + q[2] * D[2];
        const rad = Math.hypot(q[0] - D[0] * t, q[1] - D[1] * t, q[2] - D[2] * t);
        const cut = Math.max(rad - cutR(Math.max(tA, Math.min(tB, t))), tA - t, t - tB);
        armGrid[(zi * any + (y - ay0)) * anx + (x - ax0)] = Math.max(d, cut);
      }
  // Only the body itself: stray bits of the scan (strands, specks) not joined to the torso are dropped.
  {
    const seen = new Uint8Array(grid.length);
    const stack = [((Math.round(0 - z0) * ny + Math.round(0.72 * H)) * nx) | 0];
    seen[stack[0]!] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      const x = c % nx, y = Math.floor(c / nx) % ny, zi = Math.floor(c / (nx * ny));
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
        const a = x + dx, b = y + dy, e = zi + dz;
        if (a < 0 || b < 0 || e < 0 || a >= nx || b >= ny || e >= nz) continue;
        const k = (e * ny + b) * nx + a;
        if (!seen[k] && grid[k]! < 0) (seen[k] = 1), stack.push(k);
      }
    }
    for (let k = 0; k < grid.length; k++) if (grid[k]! < 0 && !seen[k]) grid[k] = Math.max(1, -grid[k]!);
  }
  const arm = { grid: armGrid, x0: ax0, y0: ay0, nx: anx, ny: any };
  return { arm, height, frame, neckY, neckHalf, shoulderTop, crotchY, armpitY, neckZ, chestGirth, hipGirth, joint, armDir: D, upperLen, foreLen, armR, armReach: reach, grid, nx, ny, nz, z0 };
}


/** Trilinear sample of a grid; outside it: distance to it plus its edge value. */
function sampleGrid(g: Float32Array, nx: number, ny: number, nz: number, gx: number, gy: number, gz: number): number {
  const cx = Math.min(Math.max(gx, 0), nx - 1.001), cy = Math.min(Math.max(gy, 0), ny - 1.001), cz = Math.min(Math.max(gz, 0), nz - 1.001);
  const out = Math.hypot(gx - cx, gy - cy, gz - cz);
  const i = Math.floor(cx), j = Math.floor(cy), k = Math.floor(cz);
  const fx = cx - i, fy = cy - j, fz = cz - k;
  const sy = nx, sz = nx * ny;
  const o = (k * ny + j) * nx + i;
  const c00 = g[o]! + (g[o + 1]! - g[o]!) * fx;
  const c10 = g[o + sy]! + (g[o + sy + 1]! - g[o + sy]!) * fx;
  const c01 = g[o + sz]! + (g[o + sz + 1]! - g[o + sz]!) * fx;
  const c11 = g[o + sz + sy]! + (g[o + sz + sy + 1]! - g[o + sz + sy]!) * fx;
  const c0 = c00 + (c10 - c00) * fy, c1 = c01 + (c11 - c01) * fy;
  return c0 + (c1 - c0) * fz + out;
}

/** Signed distance from a baked body without arms (body frame; |x|). */
export function sampleBody(b: BakedBody, ax: number, y: number, z: number): number {
  return sampleGrid(b.grid, b.nx, b.ny, b.nz, ax, y, z - b.z0);
}

/** Signed distance from the model's right arm at its own pose (body frame, x > 0). */
export function sampleArm(b: BakedBody, x: number, y: number, z: number): number {
  const a = b.arm;
  return sampleGrid(a.grid, a.nx, a.ny, b.nz, x - a.x0, y - a.y0, z - b.z0);
}

/** Height (cm) relative to size M of the body a size is worn by. */
const SIZE_HEIGHT: Record<string, number> = { XS: -8, S: -4, M: 0, L: 3, XL: 6, '2XL': 8, '3XL': 10, '4XL': 12, '5XL': 14 };

/**
 * Uniform scale of the model for `size` (its shape is never changed). At M the model is its fit height
 * (FIT_MODEL: the garments' widths are cut for it); other sizes are a typical height for that size.
 */
export function bodyScale(L: BodyLandmarks, size: string, fit: 'mens' | 'womens' | 'unisex'): number {
  const m = FIT_MODEL[fit === 'womens' ? 'womens' : 'mens'];
  return (m.height + (SIZE_HEIGHT[size] ?? 0)) / L.height;
}

/** Interpolated shoulder-line top at |x|. */
export function shoulderTopAt(L: BodyLandmarks, ax: number): number {
  const i = Math.max(0, Math.min(L.shoulderTop.length - 2, Math.floor(ax)));
  const f = Math.min(1, Math.max(0, ax - i));
  return L.shoulderTop[i]! + (L.shoulderTop[i + 1]! - L.shoulderTop[i]!) * f;
}

/**
 * Where the body sits in a garment's frame (offset added to body-frame points scaled by `k`): a top rests on the
 * shoulders at its neckline corner (HPS); bottoms hang with their crotch just below the body's.
 */
export function bodyOffset(L: BodyLandmarks, anchors: { hps: V3; neckFront: V3; neckBack: V3 } | undefined, waist: { crotchY: number } | undefined, k = 1): V3 {
  if (anchors) {
    // Shoulders under the neckline corners, the neck centred in the neckline.
    const [hx, hy] = anchors.hps;
    return [0, hy - 0.35 - k * shoulderTopAt(L, Math.abs(hx) / k), (anchors.neckFront[2] + anchors.neckBack[2]) / 2 - k * L.neckZ];
  }
  if (waist) return [0, waist.crotchY - 1.5 - k * L.crotchY, 0];
  return [0, 0, 0];
}

/**
 * Bottoms on a model body: slide each leg of the built garment sideways onto the model's leg line
 * (models stand with their legs closer or wider than the pattern's straight legs), easing in from the
 * crotch down. Returns a new build; the pattern itself is unchanged.
 */
export function seatOnWearer<T extends { parts: { positions: Float32Array | number[] }[]; waist?: { crotchY: number } }>(build: T, b: BakedBody, k: number): T {
  const W = build.waist;
  if (!W) return build;
  const off = bodyOffset(b, undefined, W, k);
  let yMin = Infinity, yMax = -Infinity;
  for (const p of build.parts)
    for (let i = 1; i < p.positions.length; i += 3) (yMin = Math.min(yMin, p.positions[i]!)), (yMax = Math.max(yMax, p.positions[i]!));
  // Bands of 1 cm from the garment top (j = 0) down; `c` is the crotch band.
  const n = Math.max(1, Math.ceil(yMax - yMin) + 1);
  const c = Math.round(yMax - W.crotchY);
  const band = (y: number) => Math.round(yMax - y);
  // Garment and body section (x > 0) per band: x range and z range.
  const g = Array.from({ length: n }, () => [Infinity, -Infinity, Infinity, -Infinity]);
  for (const p of build.parts)
    for (let i = 0; i < p.positions.length; i += 3) {
      const j = band(p.positions[i + 1]!);
      if (j < 0 || j >= n || p.positions[i]! <= 0) continue;
      const r = g[j]!;
      (r[0] = Math.min(r[0]!, p.positions[i]!)), (r[1] = Math.max(r[1]!, p.positions[i]!));
      (r[2] = Math.min(r[2]!, p.positions[i + 2]!)), (r[3] = Math.max(r[3]!, p.positions[i + 2]!));
    }
  const dx = new Float32Array(n), dz = new Float32Array(n);
  const ok = new Uint8Array(n);
  for (let j = 0; j < n; j++) {
    const r = g[j]!;
    if (!Number.isFinite(r[0]!)) continue;
    const yb = (yMax - j - off[1]) / k;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let x = 0; x <= b.nx - 1; x += 0.5)
      for (let z = b.z0; z < b.z0 + b.nz; z += 1)
        if (sampleBody(b, x, yb, z) < 0) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (z0 = Math.min(z0, z)), (z1 = Math.max(z1, z));
    if (!Number.isFinite(x0)) continue;
    // Sideways only below the crotch (ramped in over 12 cm); front-to-back everywhere.
    if (j > c) dx[j] = Math.max(-8, Math.min(8, (r[0]! + r[1]!) / 2 - (x0 + x1) * 0.5 * k)) * Math.min(1, (j - c) / 12);
    dz[j] = Math.max(-8, Math.min(8, ((z0 + z1) * 0.5 * k + off[2]) - (r[2]! + r[3]!) / 2));
    ok[j] = 1;
  }
  // Bands with no garment rows (the mesh rows are a few cm apart) take their neighbours' shift.
  for (let j = 0, last = -1; j <= n; j++) {
    if (j < n && !ok[j]) continue;
    for (let q = last + 1; q < j; q++) {
      const a = last < 0 ? j : last, b2 = j >= n ? last : j;
      if (a < 0 || b2 < 0 || b2 >= n) continue;
      const t = a === b2 ? 0 : (q - a) / (b2 - a);
      dx[q] = dx[a]! + (dx[b2]! - dx[a]!) * t;
      dz[q] = dz[a]! + (dz[b2]! - dz[a]!) * t;
    }
    last = j;
  }
  // Smoothed along the leg so the cloth is not sheared band by band.
  const smooth = (a: Float32Array, w: number) =>
    a.map((_, j) => {
      let s = 0, m = 0;
      for (let q = Math.max(0, j - w); q <= Math.min(n - 1, j + w); q++) (s += a[q]!), m++;
      return s / m;
    });
  const sx = smooth(dx, 3), sz = smooth(dz, 3);
  const parts = build.parts.map((p) => {
    const P = Float32Array.from(p.positions);
    for (let i = 0; i < P.length; i += 3) {
      const j = Math.max(0, Math.min(n - 1, band(P[i + 1]!)));
      P[i] = P[i]! - Math.sign(P[i]!) * sx[j]!;
      P[i + 2] = P[i + 2]! + sz[j]!;
    }
    return { ...p, positions: P };
  });
  return { ...build, parts };
}
