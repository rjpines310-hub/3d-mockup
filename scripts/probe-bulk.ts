// Dev helper: worn torso width/depth after settling, with and without shape memory.
import { gradeMeasurements } from '../packages/measurement-engine/src/index';
import { buildGarment, DrapeSimulator } from '../packages/garment-engine/src/index';
for (const chest of [52, 62]) for (const memory of [0, 120, 250]) {
  const m = { ...gradeMeasurements('tshirt-classic', 'unisex', 'M'), chestWidth: chest, waistWidth: chest - 1, hemWidth: chest };
  const b = buildGarment('tshirt-classic', m, { form: 'ghost' });
  const sim = new DrapeSimulator(b, { support: 'human', memory, friction: 0.7 });
  sim.settle(3);
  const s: any = sim;
  const yMid = (b.bounds.min[1] + b.bounds.max[1]) / 2 - 8;
  let w0 = 0, w1 = 0, d0 = 0, d1 = 0;
  for (let p = 0; p < sim.particleCount; p++) {
    if (!s.isBody[p]) continue;
    if (Math.abs(s.x0[p * 3 + 1] - yMid) < 1.5) { w0 = Math.max(w0, Math.abs(s.x0[p * 3])); d0 = Math.max(d0, Math.abs(s.x0[p * 3 + 2])); }
    if (Math.abs(s.x[p * 3 + 1] - yMid) < 1.5) { w1 = Math.max(w1, Math.abs(s.x[p * 3])); d1 = Math.max(d1, Math.abs(s.x[p * 3 + 2])); }
  }
  console.log(`chest ${chest} memory ${memory}: built ${w0.toFixed(1)}×${d0.toFixed(1)} → draped ${w1.toFixed(1)}×${d1.toFixed(1)}  strain ${sim.maxStrain().toFixed(2)} speed ${sim.meanSpeed.toFixed(2)}`);
}
