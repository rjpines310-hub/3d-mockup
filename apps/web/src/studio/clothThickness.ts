/**
 * Real cloth thickness for a single-sheet garment mesh.
 *
 * The panels are one surface; a real shirt is ~2 mm of fabric. The inside is the back of that same
 * sheet (an offset inner shell pokes through creases and reads as two garments). Every open edge
 * (hem, cuffs, neck rib) gets a thin band turned inward by the thickness, so a cut edge reads as
 * fabric rather than paper.
 * Seams between panels are not open edges: vertices are matched by position before edges are counted.
 */
import * as THREE from 'three';

/** Inside of the garment when not set: undyed jersey, independent of the outside colour. */
export const INSIDE_DEFAULT = '#ecebe6';

/** Fabric thickness in cm (object space of the garment group). */
export const CLOTH_THICKNESS_CM = 0.22;

/** Open edges of an indexed mesh as (a, b, c) triples: a → b keeps the triangle's winding, c is its third vertex. */
function openEdges(g: THREE.BufferGeometry): Uint32Array {
  const pos = g.getAttribute('position').array as Float32Array;
  const idx = g.getIndex()!.array;
  // Weld by position (seams between panels share exact positions in the build).
  const key = new Map<string, number>();
  const weld = new Uint32Array(pos.length / 3);
  for (let v = 0; v < weld.length; v++) {
    const k = `${Math.round(pos[v * 3]! * 200)},${Math.round(pos[v * 3 + 1]! * 200)},${Math.round(pos[v * 3 + 2]! * 200)}`;
    let w = key.get(k);
    if (w === undefined) key.set(k, (w = v));
    weld[v] = w;
  }
  const count = new Map<number, number>();
  const first = new Map<number, [number, number, number]>();
  const n = weld.length;
  for (let t = 0; t < idx.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e]!, b = idx[t + ((e + 1) % 3)]!, c = idx[t + ((e + 2) % 3)]!;
      const wa = weld[a]!, wb = weld[b]!;
      if (wa === wb) continue;
      const k = Math.min(wa, wb) * n + Math.max(wa, wb);
      count.set(k, (count.get(k) ?? 0) + 1);
      if (!first.has(k)) first.set(k, [a, b, c]);
    }
  }
  const out: number[] = [];
  for (const [k, c] of count) if (c === 1) out.push(...first.get(k)!);
  return Uint32Array.from(out);
}

/** Drop edges that a sewn trim (hem band, cuff) already covers: the band is the visible edge there. */
function coveredEdgesRemoved(edges: Uint32Array, panelGeo: THREE.BufferGeometry, trimGeo: THREE.BufferGeometry | null): Uint32Array {
  const tp = trimGeo?.getAttribute('position')?.array as Float32Array | undefined;
  if (!tp || !tp.length) return edges;
  const CELL = 1.5;
  const cells = new Set<string>();
  for (let v = 0; v < tp.length; v += 3) cells.add(`${Math.floor(tp[v]! / CELL)},${Math.floor(tp[v + 1]! / CELL)},${Math.floor(tp[v + 2]! / CELL)}`);
  const sp = panelGeo.getAttribute('position').array as Float32Array;
  const near = (v: number) => {
    const cx = Math.floor(sp[v * 3]! / CELL), cy = Math.floor(sp[v * 3 + 1]! / CELL), cz = Math.floor(sp[v * 3 + 2]! / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if (cells.has(`${cx + i},${cy + j},${cz + k}`)) return true;
    return false;
  };
  const out: number[] = [];
  for (let e = 0; e < edges.length; e += 3) if (!(near(edges[e]!) && near(edges[e + 1]!))) out.push(edges[e]!, edges[e + 1]!, edges[e + 2]!);
  return Uint32Array.from(out);
}

/** Rim thickness (cm) for a fabric: a hem or cuff is folded fabric, so the edge is about two layers. */
export const rimThicknessFor = (thicknessMm: number) => Math.min(1.2, Math.max(0.42, (thicknessMm / 10) * 7));

/** Profile segments of the rounded edge. */
const S = 6;

/**
 * Rounded rims along the open edges: the fabric turns over the edge in a half-round bead from the
 * outside surface to the inside one, `thickness` across (a folded hem reads as a soft rolled edge, not a
 * cut sheet). Call `update()` after the panel positions/normals change.
 */
export function createEdgeRim(panelGeo: THREE.BufferGeometry, trimGeo: THREE.BufferGeometry | null, thickness = CLOTH_THICKNESS_CM) {
  const edges = coveredEdgesRemoved(openEdges(panelGeo), panelGeo, trimGeo);
  const ne = edges.length / 3;
  const per = 2 * (S + 1);
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(ne * per * 3);
  const nor = new Float32Array(ne * per * 3);
  const col = new Float32Array(ne * per * 3);
  // Quads between consecutive profile points; both windings, so the bead shows from outside and inside.
  const index = new Uint32Array(ne * S * 12);
  for (let e = 0; e < ne; e++)
    for (let k = 0; k < S; k++) {
      const o = e * per + k * 2;
      index.set([o, o + 2, o + 1, o + 1, o + 2, o + 3, o, o + 1, o + 2, o + 1, o + 3, o + 2], (e * S + k) * 12);
    }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));

  const V = [0, 1].map(() => ({ p: new THREE.Vector3(), n: new THREE.Vector3(), e: new THREE.Vector3() }));
  const C = new THREE.Vector3(), D = new THREE.Vector3(), T = new THREE.Vector3(), Q = new THREE.Vector3(), M = new THREE.Vector3();
  const update = () => {
    const sp = panelGeo.getAttribute('position').array as Float32Array;
    const sn = panelGeo.getAttribute('normal').array as Float32Array;
    const sc = panelGeo.getAttribute('color').array as Float32Array;
    const r = thickness / 2;
    for (let e = 0; e < ne; e++) {
      const a = edges[e * 3]!, b = edges[e * 3 + 1]!, c = edges[e * 3 + 2]!;
      V[0]!.p.fromArray(sp, a * 3);
      V[1]!.p.fromArray(sp, b * 3);
      C.fromArray(sp, c * 3);
      D.subVectors(V[1]!.p, V[0]!.p).normalize();
      for (const [k, v] of [a, b].entries()) {
        const w = V[k]!;
        w.n.fromArray(sn, v * 3).normalize();
        // Outward across the edge, in the cloth's tangent plane (away from the triangle's third vertex).
        w.e.crossVectors(D, w.n).normalize();
        if (T.subVectors(C, w.p).dot(w.e) > 0) w.e.negate();
      }
      const base = e * per * 3;
      for (let s = 0; s <= S; s++) {
        const th = (Math.PI * s) / S;
        const cs = Math.cos(th), sn2 = Math.sin(th);
        for (let k = 0; k < 2; k++) {
          const w = V[k]!;
          // Centre of the bead half a thickness inside the outer surface.
          M.copy(w.p).addScaledVector(w.n, -r);
          Q.copy(M).addScaledVector(w.n, r * cs).addScaledVector(w.e, r * 0.9 * sn2);
          const o = base + (s * 2 + k) * 3;
          Q.toArray(pos, o);
          T.copy(w.n).multiplyScalar(cs).addScaledVector(w.e, sn2).normalize().toArray(nor, o);
          const src = (k ? b : a) * 3;
          col[o] = sc[src]!;
          col[o + 1] = sc[src + 1]!;
          col[o + 2] = sc[src + 2]!;
        }
      }
    }
    geo.getAttribute('position').needsUpdate = true;
    geo.getAttribute('normal').needsUpdate = true;
    geo.getAttribute('color').needsUpdate = true;
    geo.computeBoundingSphere();
  };
  update();
  return { geometry: geo, update, edgeCount: ne };
}
