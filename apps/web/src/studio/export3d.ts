/**
 * GLB / GLTF export of the garment as it looks in the studio: geometry in metres (current drape),
 * outside colours and every artwork layer baked into one texture, inside colours as vertex colours.
 * Studio-only shading (knit normal maps, print relief, heather) does not travel: glTF viewers use
 * their own PBR, so the file carries what any viewer can show.
 */
import * as THREE from 'three';
import { bakeLayers, type Bake2DContext } from '@loomcad/design-engine';
import { useStudio } from './store';
import { bridge } from './bridge';
import { layerRaster } from './rasters';

const PX = 2048;
const INSIDE_DEFAULT = '#e8e4dc';

/** Outside colour of every atlas island plus all visible layers, in atlas space. */
function bakedTexture(): THREE.CanvasTexture {
  const { doc, build } = useStudio.getState();
  const c = document.createElement('canvas');
  c.width = c.height = PX;
  const g = c.getContext('2d')!;
  g.fillStyle = doc.colorHex;
  g.fillRect(0, 0, PX, PX);
  const k = PX / build.atlas.sizeCm;
  const colours: Record<string, string> = { ...doc.panelColors, rib: doc.trimColorHex ?? doc.colorHex };
  for (const isl of build.atlas.islands) {
    g.fillStyle = colours[isl.panelId] ?? doc.colorHex;
    // A little bleed so texture filtering at the seams never samples the neighbour.
    g.fillRect(isl.left * k - 2, isl.top * k - 2, isl.width * k + 4, isl.height * k + 4);
  }
  bakeLayers(g as unknown as Bake2DContext, PX, build.atlas, doc.layers, (l) => layerRaster(l, doc.assets)?.canvas ?? null);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = true;
  return t;
}

/** The inner surface as its own mesh: reversed winding, normals flipped, inside colours. */
function insideGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', src.getAttribute('position').clone());
  const n = src.getAttribute('normal').clone() as THREE.BufferAttribute;
  for (let i = 0; i < n.array.length; i++) (n.array as Float32Array)[i] = -(n.array as Float32Array)[i]!;
  g.setAttribute('normal', n);
  g.setAttribute('color', src.getAttribute('insideColor').clone());
  const idx = src.getIndex()!.clone();
  const a = idx.array as Uint32Array | Uint16Array;
  for (let i = 0; i < a.length; i += 3) [a[i + 1], a[i + 2]] = [a[i + 2]!, a[i + 1]!];
  g.setIndex(idx);
  return g;
}

function exportGroup(): THREE.Group {
  const src = bridge.panelMesh?.parent;
  if (!src || !bridge.panelMesh) throw new Error('The 3D view is not ready yet');
  const { doc, build } = useStudio.getState();
  const out = new THREE.Group();
  out.name = 'garment';
  out.scale.copy(src.scale);
  out.position.copy(src.position);
  const panel = bridge.panelMesh.geometry;

  const outsideGeo = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv'] as const) outsideGeo.setAttribute(k, panel.getAttribute(k).clone());
  outsideGeo.setIndex(panel.getIndex()!.clone());
  const fabric = new THREE.MeshStandardMaterial({ name: 'fabric-outside', map: bakedTexture(), roughness: 0.85 });
  const outside = new THREE.Mesh(outsideGeo, fabric);
  outside.name = 'outside';
  out.add(outside);

  const insideMat = new THREE.MeshStandardMaterial({ name: 'fabric-inside', vertexColors: true, roughness: 0.95 });
  const inside = new THREE.Mesh(insideGeometry(panel), insideMat);
  inside.name = 'inside';
  out.add(inside);

  const trims = src.children.find((o) => o.name === 'garment-trims') as THREE.Mesh | undefined;
  if (trims && (trims.geometry.getAttribute('position')?.count ?? 0) > 0) {
    const tg = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv'] as const) if (trims.geometry.getAttribute(k)) tg.setAttribute(k, trims.geometry.getAttribute(k).clone());
    if (trims.geometry.getIndex()) tg.setIndex(trims.geometry.getIndex()!.clone());
    const tm = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ name: 'trims', color: doc.trimColorHex ?? doc.colorHex, roughness: 0.9, side: THREE.DoubleSide }));
    tm.name = 'trims';
    out.add(tm);
  }
  out.userData = { garmentTemplateId: doc.garmentTemplateId, fabricId: doc.fabricId, insideDefault: doc.insideColorHex ?? INSIDE_DEFAULT, bounds: build.bounds };
  return out;
}

/** Serialises the garment. GLB embeds the texture; GLTF embeds it as a data URI in the JSON. */
export async function exportGarment3D(format: 'glb' | 'gltf'): Promise<Blob> {
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const group = exportGroup();
  try {
    const result = await new GLTFExporter().parseAsync(group, { binary: format === 'glb', onlyVisible: true, maxTextureSize: PX });
    return format === 'glb'
      ? new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' })
      : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' });
  } finally {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        const m = o.material as THREE.MeshStandardMaterial;
        m.map?.dispose();
        m.dispose();
      }
    });
  }
}
