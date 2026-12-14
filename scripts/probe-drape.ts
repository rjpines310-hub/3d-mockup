import { gradeMeasurements, applyCut } from '@loomcad/measurement-engine';
import { buildGarment, DrapeSimulator, fabricDrape } from '@loomcad/garment-engine';
const cut = (process.env.CUT ?? 'oversized') as 'regular' | 'oversized';
const m = applyCut(gradeMeasurements('tshirt-classic', 'mens', 'M'), cut);
const b = buildGarment('tshirt-classic', m, { form: (process.env.FORM ?? 'ghost') as 'ghost' | 'hanger' });
const fd = fabricDrape({ gsm: 220, stiffness: 0.3, drape: 0.5 });
const sim = new DrapeSimulator(b, { ...fd.sim, goal: null, gravity: 981, support: process.env.FORM === 'hanger' ? 'hanger' : 'human', friction: 0.6, substeps: Number(process.env.SUB ?? 12), stretchIterations: Number(process.env.IT ?? 4) });
const t0 = performance.now();
const stats = () => {
  const x = sim.x; let minY = 1e9, maxY = -1e9, maxX = 0, inside = 0;
  for (let p = 0; p < sim.particleCount; p++) { const y = x[p*3+1]!; minY = Math.min(minY, y); maxY = Math.max(maxY, y); maxX = Math.max(maxX, Math.abs(x[p*3]!)); if ((sim.human?.sdf(x[p*3]!, y, x[p*3+2]!) ?? 1) < 0) inside++; }
  return `y ${minY.toFixed(1)}..${maxY.toFixed(1)} maxX ${maxX.toFixed(1)} inside ${inside} strain99 ${(sim.strainQuantile(0.99)*100).toFixed(1)}% max ${(sim.maxStrain()*100).toFixed(0)}% speed ${sim.meanSpeed.toFixed(2)}`;
};
console.log('n', sim.particleCount, 'start', stats());
for (let f = 1; f <= 60 * Number(process.env.SEC ?? 5); f++) { sim.step(1 / 60); if (f % 30 === 0) console.log((f / 60).toFixed(1) + 's', stats()); }
console.log('ms', (performance.now() - t0).toFixed(0));
{
  const s = sim as unknown as { edges: Uint32Array; edgeRest: Float32Array; x: Float32Array; x0: Float32Array };
  const rows: [number, string][] = [];
  const hist = new Map<string, number[]>();
  for (let e = 0; e < s.edgeRest.length; e++) {
    const i = s.edges[e * 2]!, j = s.edges[e * 2 + 1]!;
    const d = Math.hypot(s.x[i*3]! - s.x[j*3]!, s.x[i*3+1]! - s.x[j*3+1]!, s.x[i*3+2]! - s.x[j*3+2]!);
    const st = d / s.edgeRest[e]! - 1;
    const y0 = s.x0[i*3+1]!, ax = Math.abs(s.x0[i*3]!), z = s.x0[i*3+2]!;
    const key = `y${Math.floor(y0/10)*10} x${Math.floor(ax/10)*10}`;
    (hist.get(key) ?? hist.set(key, []).get(key)!).push(st);
    if (st > 0.3) rows.push([st, `${(st*100).toFixed(0)}% x0=(${s.x0[i*3]!.toFixed(1)},${y0.toFixed(1)},${z.toFixed(1)}) rest ${s.edgeRest[e]!.toFixed(2)}`]);
  }
  rows.sort((a, b) => b[0] - a[0]); console.log(rows.slice(0, 8).map((r) => r[1]).join('\n'));
  console.log([...hist].sort().map(([k, v]) => `${k}: mean ${(v.reduce((a, b) => a + b, 0) / v.length * 100).toFixed(1)}%`).join('\n'));
}
