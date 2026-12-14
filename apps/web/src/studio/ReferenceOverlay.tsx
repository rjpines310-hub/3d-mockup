/** The reference model in the 3D view (garment space, cm): see-through over the garment or beside it. */
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import type { GarmentBuild } from '@loomcad/garment-engine';
import { useStudio } from './store';
import { loadReference, referenceFit, referenceMeshFor, type ReferenceMesh } from './reference';

export function ReferenceOverlay({ build }: { build: GarmentBuild }) {
  const ref = useStudio((s) => s.doc.referenceModel);
  const mode = useStudio((s) => s.viewport.reference);
  const measurements = useStudio((s) => s.doc.measurements);
  const [mesh, setMesh] = useState<ReferenceMesh | null>(() => (ref ? referenceMeshFor(ref) ?? null : null));
  useEffect(() => {
    if (!ref) return setMesh(null);
    let alive = true;
    loadReference(ref).then((m) => alive && setMesh(m)).catch(() => alive && setMesh(null));
    return () => {
      alive = false;
    };
  }, [ref]);
  const fit = useMemo(
    () => (mesh && build.templateId !== 'custom-model' ? referenceFit(build.templateId, measurements, mesh, build.bounds.min[1], build.bounds.max[1]) : null),
    // Refit when the garment type or measurements change (not on every drape frame).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mesh, build.templateId, measurements],
  );
  const material = useMemo(() => {
    const beside = mode === 'beside';
    return new THREE.MeshStandardMaterial({
      map: mesh?.map ?? null,
      color: mesh?.map ? '#ffffff' : mesh?.colorHex ?? '#cfd8d1',
      roughness: 0.85,
      transparent: !beside,
      opacity: beside ? 1 : 0.38,
      depthWrite: beside,
      side: THREE.DoubleSide,
    });
  }, [mesh, mode]);
  useEffect(() => () => material.dispose(), [material]);
  if (!mesh || !fit || mode === 'off') return null;
  const width = build.bounds.max[0] - build.bounds.min[0];
  const x = mode === 'beside' ? width / 2 + 12 + width / 2 : 0;
  return (
    <mesh name="reference-model" geometry={mesh.geometry} material={material} position={[x, fit.y, 0]} scale={fit.scale} renderOrder={mode === 'overlay' ? 2 : 0} castShadow={mode === 'beside'} raycast={() => null} />
  );
}
