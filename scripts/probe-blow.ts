import { gradeMeasurements } from '../packages/measurement-engine/src/index';
import { buildGarment, DrapeSimulator } from '../packages/garment-engine/src/index';
const id = 'hoodie-pullover';
const b = buildGarment(id, gradeMeasurements(id, 'unisex', 'M'), { form: 'hanger' });
const skip = (process.env.SKIP ?? '').split(',').filter(Boolean); b.parts = b.parts.filter((p) => !skip.some((s) => p.id.startsWith(s)));
const sim0: any = new DrapeSimulator(b, { support: (process.env.FORM ?? 'hanger') === 'ghost' ? 'human' : 'hanger' }); sim0.settle(2);
const top: [number,string][] = []; for (let e = 0; e < sim0.edgeRest.length; e++) { const r = sim0.edgeRest[e]; if (r < 1e-6) continue; const a = sim0.edges[e*2], c = sim0.edges[e*2+1]; const st = sim0.dist(a,c)/r-1; if (st > 0.5) top.push([st, `${st.toFixed(2)} rest=${r.toFixed(2)} x0=(${[0,1,2].map(k=>sim0.x0[a*3+k].toFixed(1))}) x=(${[0,1,2].map(k=>sim0.x[a*3+k].toFixed(1))})`]); } top.sort((p,q)=>q[0]-p[0]); console.log(top.length); for (const t of top.slice(0,8)) console.log(t[1]); process.exit(0);
const sim: any = new DrapeSimulator(b, { support: (process.env.FORM ?? 'hanger') === 'ghost' ? 'human' : 'hanger' });
for (let s = 0; s < 40; s++) {
  const a = sim.x.slice();
  sim.step(1 / 60);
  let best = 0, bp = -1;
  for (let p = 0; p < sim.particleCount; p++) { const d = Math.hypot(sim.x[p*3]-a[p*3], sim.x[p*3+1]-a[p*3+1], sim.x[p*3+2]-a[p*3+2]); if (d > best) { best = d; bp = p; } }
  if (best > 1) { console.log('step', s, 'moved', best.toFixed(2), 'p', bp, 'x0', [0,1,2].map(k => sim.x0[bp*3+k].toFixed(2)).join(','), 'sleeve', sim.isSleeve[bp], 'pinned', sim.invMass[bp] === 0); break; }
}
