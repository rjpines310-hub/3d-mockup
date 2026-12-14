// Dev helper: list open (boundary) edges of the panel mesh by part, after welding by position.
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { buildTshirt } from '@loomcad/garment-engine';
const b = buildTshirt(gradeMeasurements('tshirt-classic', 'unisex', 'M'), { form: (process.env.FORM as 'ghost') ?? 'ghost' });
const parts = b.parts.filter((p) => p.kind === 'panel');
const key = new Map<string, number>(); const owner: string[] = []; const pts: number[][] = [];
const wid = (x: number, y: number, z: number) => { const k = `${Math.round(x * 200)},${Math.round(y * 200)},${Math.round(z * 200)}`; let w = key.get(k); if (w === undefined) { key.set(k, (w = pts.length)); pts.push([x, y, z]); } return w; };
const cnt = new Map<string, { c: number; part: string; a: number[]; b: number[] }>();
for (const p of parts) {
  const ids: number[] = [];
  for (let v = 0; v < p.positions.length / 3; v++) ids.push(wid(p.positions[v * 3]!, p.positions[v * 3 + 1]!, p.positions[v * 3 + 2]!));
  for (let t = 0; t < p.indices.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = ids[p.indices[t + e]!]!, c = ids[p.indices[t + ((e + 1) % 3)]!]!;
    if (a === c) continue;
    const k = `${Math.min(a, c)}_${Math.max(a, c)}`;
    const o = cnt.get(k) ?? { c: 0, part: p.id, a: pts[a]!, b: pts[c]! }; o.c++; cnt.set(k, o);
  }
}
const by: Record<string, { n: number; ymin: number; ymax: number }> = {};
for (const o of cnt.values()) if (o.c === 1) { const r = (by[o.part] ??= { n: 0, ymin: 1e9, ymax: -1e9 }); r.n++; r.ymin = Math.min(r.ymin, o.a[1]!); r.ymax = Math.max(r.ymax, o.a[1]!); }
console.log(by);
const multi = [...cnt.values()].filter((o) => o.c > 2).length; console.log('non-manifold edges', multi);
