// Dev helper: write a small test garment GLB (metres, named pieces, UVs).  node scripts/make-test-glb.mjs out.glb
import { writeFileSync } from 'node:fs';

const meshes = [];
/** Half cylinder (front: z > 0, back: z < 0) or a sleeve tube, as a grid with UVs in a sub-rect. */
function grid(name, cols, rows, f, uvRect) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      pos.push(...f(i / cols, j / rows));
      uv.push(uvRect[0] + (uvRect[2] - uvRect[0]) * (i / cols), uvRect[1] + (uvRect[3] - uvRect[1]) * (j / rows));
    }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i, b = a + cols + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  meshes.push({ name, pos, uv, idx });
}
const R = 0.3, D = 0.16, H = 0.72;
grid('Front', 24, 30, (u, v) => { const a = Math.PI * (1 - u); return [R * Math.cos(a), H * (1 - v), D * Math.sin(a)]; }, [0.02, 0.02, 0.48, 0.6]);
grid('Back', 24, 30, (u, v) => { const a = Math.PI * (1 + u); return [R * Math.cos(a), H * (1 - v), D * Math.sin(a)]; }, [0.52, 0.02, 0.98, 0.6]);
for (const [name, s, rect] of [['Sleeve_L', 1, [0.02, 0.64, 0.48, 0.9]], ['Sleeve_R', -1, [0.52, 0.64, 0.98, 0.9]]])
  grid(name, 16, 10, (u, v) => { const a = 2 * Math.PI * u; return [s * (R + 0.02 + v * 0.18), 0.62 - v * 0.2 + 0.09 * Math.cos(a), 0.09 * Math.sin(a)]; }, rect);
grid('Collar_rib', 32, 2, (u, v) => { const a = 2 * Math.PI * u; return [0.09 * Math.cos(a), H + 0.02 - v * 0.02, 0.07 * Math.sin(a)]; }, [0.02, 0.94, 0.98, 0.98]);

// ── pack glTF ──
const chunks = [];
let off = 0;
const views = [], accessors = [];
const add = (arr, type, comp, target, count, ncomp, minmax) => {
  const buf = Buffer.from(arr.buffer);
  const pad = (4 - (buf.length % 4)) % 4;
  views.push({ buffer: 0, byteOffset: off, byteLength: buf.length, target });
  chunks.push(buf, Buffer.alloc(pad));
  off += buf.length + pad;
  accessors.push({ bufferView: views.length - 1, componentType: comp, count, type, ...minmax });
  return accessors.length - 1;
};
const gltfMeshes = [], nodes = [], materials = [];
for (const m of meshes) {
  const p = new Float32Array(m.pos);
  const min = [0, 1, 2].map((k) => Math.min(...m.pos.filter((_, i) => i % 3 === k)));
  const max = [0, 1, 2].map((k) => Math.max(...m.pos.filter((_, i) => i % 3 === k)));
  const pa = add(p, 'VEC3', 5126, 34962, m.pos.length / 3, 3, { min, max });
  const ua = add(new Float32Array(m.uv), 'VEC2', 5126, 34962, m.uv.length / 2, 2);
  const ia = add(new Uint32Array(m.idx), 'SCALAR', 5125, 34963, m.idx.length, 1);
  materials.push({ name: `${m.name}_mat`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.8 }, doubleSided: true });
  gltfMeshes.push({ name: m.name, primitives: [{ attributes: { POSITION: pa, TEXCOORD_0: ua }, indices: ia, material: materials.length - 1 }] });
  nodes.push({ name: m.name, mesh: gltfMeshes.length - 1 });
}
const bin = Buffer.concat(chunks);
const json = { asset: { version: '2.0', generator: 'loomcad-test' }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes: gltfMeshes, materials, accessors, bufferViews: views, buffers: [{ byteLength: bin.length }] };
let js = Buffer.from(JSON.stringify(json));
js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(12);
header.write('glTF', 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.write(type, 4); return b; };
writeFileSync(process.argv[2] ?? 'test-garment.glb', Buffer.concat([header, ch(js.length, 'JSON'), js, ch(bin.length, 'BIN\0'), bin]));
console.log('wrote', process.argv[2]);
