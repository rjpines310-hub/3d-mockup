import { gradeMeasurements } from '../packages/measurement-engine/src/index';
import { buildGarment, DrapeSimulator } from '../packages/garment-engine/src/index';
const id = process.argv[2] ?? 'hoodie-pullover';
const form = (process.argv[3] ?? 'hanger') as 'hanger' | 'ghost';
const b = buildGarment(id, gradeMeasurements(id, 'unisex', 'M'), { form });
const skip = (process.env.SKIP ?? '').split(',').filter(Boolean);
b.parts = b.parts.filter((p) => !skip.some((s) => p.id.startsWith(s)));
for (const p of b.parts) {
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], bad = 0;
  for (let i = 0; i < p.positions.length; i += 3) for (let k = 0; k < 3; k++) { const v = p.positions[i + k]!; if (!Number.isFinite(v)) bad++; mn[k] = Math.min(mn[k]!, v); mx[k] = Math.max(mx[k]!, v); }
  console.log(p.id.padEnd(12), (p.positions.length / 3).toString().padStart(5), mn.map((v) => v.toFixed(1)).join(','), '→', mx.map((v) => v.toFixed(1)).join(','), bad ? `NaN ${bad}` : '');
}
const sim = new DrapeSimulator(b, { support: form === 'ghost' ? 'human' : 'hanger' });
const row: string[] = [];
for (let k = 0; k < 6; k++) { sim.settle(0.5); row.push(`${sim.maxStrain().toFixed(2)}/${sim.meanSpeed.toFixed(1)}`); }
console.log('particles', sim.particleCount, 'stitches', sim.stitchCount, 'pins', sim.pinnedCount, row.join(' '));
{
  const s: any = sim;
  const top: [number, string][] = [];
  for (let e = 0; e < s.edgeRest.length; e++) { const r = s.edgeRest[e]; if (r < 1e-6) continue; const a = s.edges[e*2], c = s.edges[e*2+1]; const st = s.dist(a,c)/r-1; if (st > 0.4) top.push([st, `${st.toFixed(2)} rest=${r.toFixed(3)} a=(${[0,1,2].map(k=>s.x0[a*3+k].toFixed(1))}) c=(${[0,1,2].map(k=>s.x0[c*3+k].toFixed(1))})`]); }
  top.sort((p,q)=>q[0]-p[0]); console.log('hot', top.length); for (const t of top.slice(0,6)) console.log(t[1]);
}
{
  const s: any = sim;
  let worst = 0, we = -1;
  for (let e = 0; e < s.edgeRest.length; e++) { const r = s.edgeRest[e]; if (r < 1e-6) continue; const st = s.dist(s.edges[e*2], s.edges[e*2+1]) / r - 1; if (st > worst) { worst = st; we = e; } }
  for (const p of [s.edges[we*2], s.edges[we*2+1]]) {
    const owners = b.parts.filter((part, pi) => part.kind === 'panel' && Array.from(s.maps[b.parts.filter(q=>q.kind==='panel').indexOf(part)]).includes(p)).map((q) => q.id);
    console.log('p', p, 'x', [0,1,2].map(k=>s.x[p*3+k].toFixed(1)).join(','), 'sleeve', s.isSleeve[p], 'body', s.isBody[p], 'free', s.sleeveFree[p], 'w', s.invMass[p], owners.join('+'));
  }
}
