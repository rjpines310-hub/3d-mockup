import { gradeMeasurements, applyCut } from '../packages/measurement-engine/src/index';
import { buildTshirt } from '../packages/garment-engine/src/tshirt';
import { DrapeSimulator } from '../packages/garment-engine/src/drape';
for (const cut of ['regular', 'boxy', 'oversized'] as const) {
  const M = applyCut(gradeMeasurements('tshirt-classic', 'unisex', 'M'), cut);
  const b = buildTshirt(M, { form: 'hanger' });
  const sim = new DrapeSimulator(b);
  const row: string[] = [];
  for (let k = 0; k < 6; k++) { sim.settle(0.5); row.push(`${sim.maxStrain().toFixed(2)}/${sim.meanSpeed.toFixed(1)}`); }
  console.log(cut, 'tip', b.anchors?.shoulderTip.map((v) => v.toFixed(1)).join(','), 'cuff', (b.debug?.cuffCenter as number[]).map((v) => v.toFixed(1)).join(','), row.join(' '));
}
