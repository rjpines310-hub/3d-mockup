// Dev helper: a single-mesh GLB of a built garment at an arbitrary scale (like an AI-generated model).
//   npx tsx scripts/make-ref-glb.ts <template> <cut|-> <out.glb> [colour hex]
import { writeFileSync } from 'node:fs';
import { applyCut, gradeMeasurements } from '../packages/measurement-engine/src/index';
import { buildGarment } from '../packages/garment-engine/src/index';
const [id = 'tshirt-classic', cut = '-', out = 'ref.glb', hex = '#2f4a3a'] = process.argv.slice(2);
let m = gradeMeasurements(id, 'unisex', 'M');
if (cut !== '-') m = applyCut(m, cut as 'boxy');
const b = buildGarment(id, m, { form: 'ghost' });
const S = 0.0137; // arbitrary units
const pos: number[] = [], idx: number[] = [];
for (const p of b.parts) {
  const o = pos.length / 3;
  for (let i = 0; i < p.positions.length; i += 3) pos.push(p.positions[i]! * S, p.positions[i + 1]! * S + 0.4, p.positions[i + 2]! * S);
  for (const i of p.indices) idx.push(i + o);
}
const P = new Float32Array(pos), I = new Uint32Array(idx);
const min = [0, 1, 2].map((k) => Math.min(...pos.filter((_, i) => i % 3 === k)));
const max = [0, 1, 2].map((k) => Math.max(...pos.filter((_, i) => i % 3 === k)));
const pb = Buffer.from(P.buffer), ib = Buffer.from(I.buffer);
const bin = Buffer.concat([pb, ib]);
const c = [1, 3, 5].map((k) => Math.pow(parseInt(hex.slice(k, k + 2), 16) / 255, 2.2));
const json = {
  asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Mesh', mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { baseColorFactor: [...c, 1] } }],
  accessors: [{ bufferView: 0, componentType: 5126, count: P.length / 3, type: 'VEC3', min, max }, { bufferView: 1, componentType: 5125, count: I.length, type: 'SCALAR' }],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pb.length }, { buffer: 0, byteOffset: pb.length, byteLength: ib.length }],
  buffers: [{ byteLength: bin.length }],
};
let js = Buffer.from(JSON.stringify(json));
js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const h = Buffer.alloc(12);
h.write('glTF', 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
const ch = (len: number, t: string) => { const x = Buffer.alloc(8); x.writeUInt32LE(len, 0); x.write(t, 4); return x; };
writeFileSync(out, Buffer.concat([h, ch(js.length, 'JSON'), js, ch(bin.length, 'BIN\0'), bin]));
console.log('wrote', out, JSON.stringify(m));
