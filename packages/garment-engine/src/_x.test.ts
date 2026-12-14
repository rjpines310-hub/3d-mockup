// @ts-nocheck
// @ts-nocheck
import { it } from 'vitest';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { buildGarment } from './index';
import { DrapeSimulator } from './drape';
import { fabricDrape } from './fabricDrape';

function segTri(p: number[], q: number[], a: number[], b: number[], c: number[]) {
  const e1 = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], e2 = [c[0]-a[0], c[1]-a[1], c[2]-a[2]], d = [q[0]-p[0], q[1]-p[1], q[2]-p[2]];
  const h = [d[1]*e2[2]-d[2]*e2[1], d[2]*e2[0]-d[0]*e2[2], d[0]*e2[1]-d[1]*e2[0]];
  const det = e1[0]*h[0]+e1[1]*h[1]+e1[2]*h[2]; if (Math.abs(det) < 1e-12) return false;
  const f = 1/det, s = [p[0]-a[0], p[1]-a[1], p[2]-a[2]];
  const u = f*(s[0]*h[0]+s[1]*h[1]+s[2]*h[2]); if (u < 0 || u > 1) return false;
  const qv = [s[1]*e1[2]-s[2]*e1[1], s[2]*e1[0]-s[0]*e1[2], s[0]*e1[1]-s[1]*e1[0]];
  const v = f*(d[0]*qv[0]+d[1]*qv[1]+d[2]*qv[2]); if (v < 0 || u+v > 1) return false;
  const t = f*(e2[0]*qv[0]+e2[1]*qv[1]+e2[2]*qv[2]); return t > 0 && t < 1;
}
export function intersections(sim: any, build: any) {
  const x = sim.x, tris = sim.tris as Uint32Array, n = sim.particleCount;
  const label = new Array(n).fill('?');
  build.parts.filter((p: any) => p.kind === 'panel').forEach((part: any, pi: number) => { const m = sim.maps[pi]; for (let v = 0; v < m.length; v++) label[m[v]] = part.panelId; });
  const P = (i: number) => [x[i*3], x[i*3+1], x[i*3+2]];
  const cs = 2, grid = new Map<string, number[]>();
  const T = tris.length / 3;
  for (let t = 0; t < T; t++) {
    const vs = [P(tris[t*3]), P(tris[t*3+1]), P(tris[t*3+2])];
    const lo = [0,1,2].map(k => Math.floor(Math.min(vs[0][k], vs[1][k], vs[2][k]) / cs)), hi = [0,1,2].map(k => Math.floor(Math.max(vs[0][k], vs[1][k], vs[2][k]) / cs));
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) { const key = i+','+j+','+k; (grid.get(key) ?? grid.set(key, []).get(key)!).push(t); }
  }
  const seen = new Set<string>(); const pairs = new Map<string, number>(); let pts: number[][] = [];
  for (const list of grid.values()) for (let ai = 0; ai < list.length; ai++) for (let bi = ai+1; bi < list.length; bi++) {
    const A = list[ai], B = list[bi]; const key = A < B ? A+'_'+B : B+'_'+A; if (seen.has(key)) continue; seen.add(key);
    const va = [tris[A*3], tris[A*3+1], tris[A*3+2]], vb = [tris[B*3], tris[B*3+1], tris[B*3+2]];
    if (va.some(v => vb.includes(v))) continue;
    let hit = false;
    for (let e = 0; e < 3 && !hit; e++) hit = segTri(P(va[e]), P(va[(e+1)%3]), P(vb[0]), P(vb[1]), P(vb[2])) || segTri(P(vb[e]), P(vb[(e+1)%3]), P(va[0]), P(va[1]), P(va[2]));
    if (!hit) continue;
    const la = label[va[0]], lb = label[vb[0]]; const k = [la, lb].sort().join('|'); pairs.set(k, (pairs.get(k) ?? 0) + 1);
    if (pts.length < 2000) pts.push(P(va[0]));
  }
  return { pairs, pts };
}
it.skip("x", () => {
  for (const id of (process.env.IDS ?? 'hoodie-pullover,tshirt-classic').split(',')) {
    const build = buildGarment(id, gradeMeasurements(id as any, 'unisex', 'M'), { form: 'ghost' });
    const fd = fabricDrape({ gsm: id.startsWith('hoodie') ? 320 : 180, stiffness: 0.3, drape: 0.5 });
    const sim: any = new DrapeSimulator(build, { ...fd.sim, goal: null, gravity: 981, support: 'human', friction: 0.6, substeps: 12, stretchIterations: 4, damping: Math.max(0.9, fd.sim.damping), memory: 70 + 520 * 0.3, selfCollision: Number(process.env.SC ?? 0.7) });
    if (process.env.T0) { const r0 = intersections(sim, build); console.log('R0', id, JSON.stringify([...r0.pairs])); }
    while (!(sim.posed && sim.time > 1.6 && sim.meanSpeed < 1.2) && sim.time < 6) sim.step(1/60);
    const r = intersections(sim, build);
    console.log('R', id, 't', sim.time.toFixed(2), JSON.stringify([...r.pairs]));
    const ys = r.pts.map(p => p[1]).sort((a,b)=>a-b); console.log('R y', ys.length ? [ys[0], ys[ys.length>>1], ys[ys.length-1]].map(v=>v.toFixed(1)).join(' ') : '-');
  }
}, 300000);
