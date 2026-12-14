import { gradeMeasurements } from '../packages/measurement-engine/src/index';
import { buildGarment, HumanBody } from '../packages/garment-engine/src/index';
for (const id of ['tshirt-classic', 'hoodie-pullover']) {
  const b = buildGarment(id, gradeMeasurements(id, 'unisex', 'M'), { form: 'ghost' });
  const f = HumanBody.fit(b);
  console.log(id, 'rest', f.body.pose.armDeg.toFixed(1), 'start', f.startArmDeg.toFixed(1), 'c0', (b.debug?.armholeCentroid as number[]).map((v) => v.toFixed(1)).join(','));
}
