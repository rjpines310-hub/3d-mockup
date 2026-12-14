// Dev helper: detect + match a reference GLB.  npx tsx scripts/probe-reference.ts <file.glb> [current template]
import { readFileSync } from 'node:fs';
import { gradeMeasurements } from '../packages/measurement-engine/src/index';
import { detectTemplate, matchProportions, parseReference } from '../apps/web/src/studio/reference';
const [file, current = 'tshirt-classic'] = process.argv.slice(2);
const buf = readFileSync(file!);
const ref = await parseReference(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const id = detectTemplate(ref, current);
const base = gradeMeasurements(id, 'unisex', 'M');
const m = matchProportions(id, base, ref);
console.log('template', id, 'colour', ref.colorHex);
for (const k of Object.keys(m)) if (m[k] !== base[k]) console.log(k.padEnd(16), base[k], '→', m[k]);
