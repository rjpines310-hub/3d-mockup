// @ts-nocheck
import { it } from 'vitest';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { buildGarment } from './index';
import { buildTshirt } from './tshirt';
import { DrapeSimulator } from './drape';
import { intersections } from './_x.test';
it('c', () => {
  for (const [id, form] of [['sweatshirt', 'hanger'], ['sweatshirt', 'ghost'], ['turtleneck', 'ghost'], ['tshirt-classic', 'ghost'], ['hoodie-pullover', 'ghost'], ['tshirt-classic', 'hanger']]) {
    const b = buildGarment(id, gradeMeasurements(id, 'unisex', 'M'), { form });
    const sim = new DrapeSimulator(b, { support: form === 'ghost' ? 'human' : 'hanger', selfCollision: Number(process.env.SC ?? 0.7) });
    sim.settle(2);
    const r = [...intersections(sim, b).pairs].filter(([k]) => { const [a, c] = k.split('|'); return a !== c; });
    console.log('C', id, form, 'q99', sim.strainQuantile(0.99).toFixed(3), 'max', sim.maxStrain().toFixed(2), 'speed', sim.meanSpeed.toFixed(2), JSON.stringify(r));
  }
  const build = buildTshirt(gradeMeasurements('tshirt-classic', 'unisex', 'M'), { form: 'hanger' });
  const sim = new DrapeSimulator(build, { goal: { near: 400, far: 60 }, substeps: 8, selfCollision: Number(process.env.SC ?? 0.7) });
  sim.spin = { omega: 3, alpha: 12 }; for (let f = 0; f < 15; f++) sim.step(1 / 30);
  sim.spin = { omega: 0, alpha: 0 }; for (let f = 0; f < 120; f++) sim.step(1 / 30);
  let m = 0; for (let i = 0; i < sim.x.length; i++) m = Math.max(m, Math.abs(sim.x[i] - sim.x0[i]));
  console.log('C spin', m.toFixed(3));
}, 900000);
