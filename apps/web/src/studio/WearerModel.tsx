/**
 * The 3D body model the garment is worn on (public/models/body-*.glb), drawn as a matte mannequin where
 * the drape worker placed it (garment cm space, scaled to the size).
 */
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { bodyFrame, readGlbMesh } from '@loomcad/garment-engine';
import { useStudio } from './store';

const geometries = new Map<string, Promise<THREE.BufferGeometry>>();

/** Body-frame geometry of a body model (same frame and reference height as the worker's bake). */
function bodyGeometry(which: 'male' | 'female'): Promise<THREE.BufferGeometry> {
  let p = geometries.get(which);
  if (!p) {
    p = fetch(`/models/body-${which}.glb`)
      .then((r) => r.arrayBuffer())
      .then((buf) => {
        const mesh = readGlbMesh(buf);
        const { vertices } = bodyFrame(mesh, which === 'male' ? 178 : 165);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
        g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
        g.computeVertexNormals();
        return g;
      });
    p.catch(() => geometries.delete(which));
    geometries.set(which, p);
  }
  return p;
}

export function WearerModel() {
  const wearer = useStudio((s) => s.wearer);
  const show = useStudio((s) => s.viewport.bodyModel && s.viewport.showBody && s.viewport.presentation === 'ghost');
  const [geo, setGeo] = useState<THREE.BufferGeometry | null>(null);
  const which = wearer?.body ?? null;

  useEffect(() => {
    if (!which) return;
    let live = true;
    bodyGeometry(which).then((g) => live && setGeo(g), () => {});
    return () => {
      live = false;
    };
  }, [which]);

  const material = useMemo(() => new THREE.MeshStandardMaterial({ color: '#d9d4cc', roughness: 0.85, metalness: 0 }), []);
  useEffect(() => () => material.dispose(), [material]);

  if (!show || !wearer || !geo) return null;
  return (
    <mesh
      name="wearer-model"
      geometry={geo}
      material={material}
      position={wearer.offset}
      scale={wearer.k}
      castShadow
      receiveShadow
      raycast={() => null}
    />
  );
}
