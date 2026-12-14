import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { GarmentBuild, GarmentMeshPart } from '@loomcad/garment-engine';
import { resolveFabric } from '@loomcad/material-engine';
import { handleGeometry, zoneAt, defaultSizeFor } from '@loomcad/design-engine';
import type { DesignLayer } from '@loomcad/shared-types';
import { useStudio } from './store';
import { bridge } from './bridge';
import { AtlasBaker } from './atlasBaker';
import { createGarmentUniforms, patchGarmentMaterial, TECHNIQUE_INDEX } from './garmentMaterial';
import { stitchTexture } from './stitches';
import { ClipHanger, Hanger } from './photoStage';
import { ReferenceOverlay } from './ReferenceOverlay';
import { WearerModel } from './WearerModel';
import { fabricAlphaMap, fabricNormalMap, heatherTexture } from './fabricTextures';
import { layerRaster } from './rasters';
import { useDrape } from './useDrape';
import { customMapsFor, isCustomBuild } from './customModel';
import { createEdgeRim, INSIDE_DEFAULT, rimThicknessFor } from './clothThickness';

/** Merge mesh parts into one indexed BufferGeometry (cm units). */
function mergeParts(parts: GarmentMeshPart[]): THREE.BufferGeometry {
  let vCount = 0;
  let iCount = 0;
  for (const p of parts) {
    vCount += p.positions.length / 3;
    iCount += p.indices.length;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const idx = new Uint32Array(iCount);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    pos.set(p.positions, vo * 3);
    nor.set(p.normals, vo * 3);
    uv.set(p.uvs, vo * 2);
    for (let i = 0; i < p.indices.length; i++) idx[io + i] = p.indices[i]! + vo;
    vo += p.positions.length / 3;
    io += p.indices.length;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  // Which piece each vertex belongs to (for per-piece colours).
  g.userData.ranges = parts.reduce<Array<{ panelId: string; start: number; count: number }>>((acc, p) => {
    const start = acc.length ? acc[acc.length - 1]!.start + acc[acc.length - 1]!.count : 0;
    acc.push({ panelId: p.panelId ?? '', start, count: p.positions.length / 3 });
    return acc;
  }, []);
  const pc = new THREE.BufferAttribute(new Float32Array(vCount * 3).fill(1), 3);
  g.setAttribute('panelColor', pc);
  g.setAttribute('color', pc);
  g.setAttribute('insideColor', new THREE.BufferAttribute(new Float32Array(vCount * 3).fill(1), 3));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** Write piece colours into the vertex attribute; returns the key written (skip when unchanged). */
function writePanelColors(g: THREE.BufferGeometry, base: string, overrides: Record<string, string> | undefined, lastKey: string, attribute = 'panelColor') {
  const key = `${base}|${JSON.stringify(overrides ?? {})}`;
  if (key === lastKey) return key;
  const attr = g.getAttribute(attribute) as THREE.BufferAttribute;
  const arr = attr.array as Float32Array;
  const c = new THREE.Color();
  for (const r of g.userData.ranges as Array<{ panelId: string; start: number; count: number }>) {
    c.set(overrides?.[r.panelId] ?? base);
    for (let v = r.start; v < r.start + r.count; v++) {
      arr[v * 3] = c.r;
      arr[v * 3 + 1] = c.g;
      arr[v * 3 + 2] = c.b;
    }
  }
  attr.needsUpdate = true;
  return key;
}

const tmpVec = new THREE.Vector3();

export function GarmentModel({ build }: { build: GarmentBuild }) {
  const outerRef = useRef<THREE.Mesh>(null);
  const groupRef = useRef<THREE.Group>(null);

  const panelGeo = useMemo(() => mergeParts(build.parts.filter((p) => p.kind === 'panel')), [build]);
  const trimGeo = useMemo(() => mergeParts(build.parts.filter((p) => p.kind === 'trim')), [build]);
  // Bottoms on the hanger: clips pinch the waistband's (pinned) top edge near each side.
  const clip = useMemo(() => {
    const band = build.waist && build.parts.find((p) => p.panelId === 'waistband');
    if (!band || !build.waist) return null;
    const P = band.positions;
    let hw = 0;
    for (let i = 0; i < P.length; i += 3) if (P[i + 1]! > build.waist.topY - 0.3) hw = Math.max(hw, Math.abs(P[i]!));
    const clipX = hw * 0.8;
    let depth = 0;
    for (let i = 0; i < P.length; i += 3) if (P[i + 1]! > build.waist.topY - 0.3 && Math.abs(Math.abs(P[i]!) - clipX) < 2) depth = Math.max(depth, 2 * Math.abs(P[i + 2]!));
    return { topY: build.waist.topY, clipX, clipDepth: depth };
  }, [build]);
  useEffect(() => () => panelGeo.dispose(), [panelGeo]);
  useEffect(() => () => trimGeo.dispose(), [trimGeo]);
  useDrape(build, panelGeo, trimGeo);
  const measurements = useStudio((s) => s.doc.measurements);
  const presentation = useStudio((s) => s.viewport.presentation);
  // Stitch rows are drawn from the parametric pattern; an imported model has its own seams.
  const stitches = useMemo(() => (isCustomBuild(build) ? new THREE.DataTexture(new Uint8Array(4), 1, 1) : stitchTexture(build, measurements)), [build, measurements]);
  useEffect(() => () => stitches.dispose(), [stitches]);

  const offsetY = -(build.bounds.min[1] + build.bounds.max[1]) / 2;

  const baker = useMemo(() => new AtlasBaker(), []);
  const uniforms = useMemo(() => createGarmentUniforms(), []);

  const outer = useMemo(() => {
    const m = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.85, sheen: 0.6, sheenRoughness: 0.6, sheenColor: new THREE.Color('#ffffff'), side: THREE.FrontSide });
    m.map = baker.below.texture;
    uniforms.uSurface.value = baker.surface.texture;
    // Layers above the one being edited stay visible (baked; the edited layer is drawn live between).
    uniforms.uAbove.value = baker.above.texture;
    patchGarmentMaterial(m, uniforms);
    return m;
  }, [baker, uniforms]);
  // Inside of the shirt: the back of the same sheet (one layer of cloth); cut edges get the thickness band.
  const inner = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, side: THREE.BackSide, vertexColors: true });
    // Per-piece inside colours come from their own attribute, never from the outside colours.
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 insideColor;')
        .replace('#include <color_vertex>', 'vColor = insideColor;');
    };
    m.customProgramCacheKey = () => 'loomcad-inside-v1';
    return m;
  }, []);
  const insideKey = useRef('');
  // Cut edges (hem, cuffs, neckline) show the fabric's thickness.
  // Folded hem: about two fabric layers, from the fabric's thickness (Shape → Thickness).
  const thicknessMm = useStudio((s) => resolveFabric(s.doc.fabricId, s.doc.fabricOverrides).physical.thicknessMm);
  const rim = useMemo(() => createEdgeRim(panelGeo, trimGeo, rimThicknessFor(thicknessMm)), [panelGeo, trimGeo, thicknessMm]);
  const rimMat = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.FrontSide, vertexColors: true }), []);
  const rimVersion = useRef(-1);
  useEffect(() => () => rim.geometry.dispose(), [rim]);
  useEffect(() => () => rimMat.dispose(), [rimMat]);
  const colorKey = useRef('');
  useEffect(() => {
    colorKey.current = '';
    insideKey.current = '';
  }, [panelGeo]);
  const trim = useMemo(() => new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.9, sheen: 0.5, sheenRoughness: 0.6 }), []);
  useEffect(() => () => {
    outer.dispose();
    inner.dispose();
    trim.dispose();
    baker.dispose();
  }, [outer, inner, trim, baker]);

  useEffect(() => {
    bridge.panelMesh = outerRef.current;
    return () => {
      if (bridge.panelMesh === outerRef.current) bridge.panelMesh = null;
    };
  }, [panelGeo]);

  // ── fabric (visual properties only) ──
  const fabricId = useStudio((s) => s.doc.fabricId);
  const overrides = useStudio((s) => s.doc.fabricOverrides);
  const wireframe = useStudio((s) => s.viewport.wireframe);
  const knitScale = useStudio((s) => s.viewport.knitScale);
  useEffect(() => {
    const f = resolveFabric(fabricId, overrides).visual;
    const repeat = build.atlas.sizeCm / (f.textureScaleCm * knitScale);
    // Imported model: its baked wrinkle normal map (if any) replaces the knit normal map.
    const baked = customMapsFor(build);
    const normal = baked?.normal ?? fabricNormalMap(f.textureKind).clone();
    if (!baked?.normal) normal.repeat.set(repeat, repeat);
    normal.needsUpdate = true;
    const alpha = fabricAlphaMap(f.textureKind)?.clone() ?? null;
    if (alpha) {
      alpha.repeat.set(repeat, repeat);
      alpha.needsUpdate = true;
    }
    for (const m of [outer, inner]) {
      m.normalMap = normal;
      m.normalScale.set(f.normalStrength, f.normalStrength);
      m.alphaMap = alpha;
      m.alphaTest = alpha ? 0.5 : 0;
      m.transparent = f.transparency > 0 && !alpha;
      m.opacity = alpha ? 1 : 1 - f.transparency;
      m.roughness = Math.min(1, f.roughness + (m === inner ? 0.05 : 0));
      m.wireframe = wireframe;
      m.needsUpdate = true;
    }
    outer.aoMap = baked?.ao ?? null;
    outer.aoMapIntensity = 1;
    outer.sheen = f.sheen;
    outer.sheenRoughness = f.sheenRoughness;
    outer.specularIntensity = f.specular;
    const rib = fabricNormalMap('rib').clone();
    rib.repeat.set(build.atlas.sizeCm / 0.3, build.atlas.sizeCm / 1.2);
    rib.needsUpdate = true;
    trim.normalMap = rib;
    trim.normalScale.set(0.8, 0.8);
    trim.roughness = Math.min(1, f.roughness + 0.04);
    trim.sheen = f.sheen;
    trim.wireframe = wireframe;
    trim.needsUpdate = true;
    return () => {
      if (normal !== baked?.normal) normal.dispose();
      alpha?.dispose();
      rib.dispose();
    };
  }, [fabricId, overrides, wireframe, knitScale, build, outer, inner, trim]);

  // ── per-frame: bake when needed, push active layer / preview uniforms ──
  useFrame(() => {
    const s = useStudio.getState();
    const { doc } = s;
    const atlas = s.build.atlas;
    uniforms.uAtlasSize.value = atlas.sizeCm;
    uniforms.uHeather.value = heatherTexture();
    uniforms.uStitch.value = stitches;
    uniforms.uHeatherAmt.value = s.viewport.fabricTexture;
    uniforms.uKnitScale.value = s.viewport.knitScale;

    // Garment colour (uniform: instant, no rebake)
    uniforms.uBaseColor.value.set(doc.colorHex);
    // The neck rib is sewn-on fabric in the panel mesh; it takes the trim colour.
    colorKey.current = writePanelColors(panelGeo, doc.colorHex, { ...doc.panelColors, rib: doc.trimColorHex ?? doc.colorHex }, colorKey.current);
    // The inside keeps its own colours: outside colour changes never touch it.
    insideKey.current = writePanelColors(panelGeo, doc.insideColorHex ?? INSIDE_DEFAULT, doc.insidePanelColors, insideKey.current, 'insideColor');
    const pv = (panelGeo.getAttribute('position') as THREE.BufferAttribute).version + (panelGeo.getAttribute('color') as THREE.BufferAttribute).version * 1e6;
    if (pv !== rimVersion.current) {
      rimVersion.current = pv;
      rim.update();
    }
    trim.color.set(doc.trimColorHex ?? doc.colorHex);

    // Active layer: drag preview of a new asset takes priority over the selection.
    let active: DesignLayer | null = null;
    let previewState: 'none' | 'valid' | 'invalid' = 'none';
    const drag = s.drag;
    if (drag?.hit && drag.assetId) {
      const asset = doc.assets.find((a) => a.id === drag.assetId);
      if (asset) {
        const zone = drag.hit.zone ?? zoneAt(s.build.zones, drag.hit);
        const size = defaultSizeFor(asset.width / Math.max(1, asset.height), zone);
        active = {
          id: '__preview__',
          kind: 'image',
          assetId: asset.id,
          name: asset.name,
          panelId: drag.hit.panelId,
          zoneId: zone?.id ?? null,
          transform: { x: drag.hit.x, y: drag.hit.y, width: size.width, height: size.height, rotation: 0 },
          opacity: zone || drag.hit.onPattern ? 0.92 : 0.45,
          visible: true,
          locked: false,
          lockAspect: true,
          technique: 'screen-print',
        };
        previewState = zone || drag.hit.onPattern ? 'valid' : 'invalid';
      }
    }
    const selected = !active && s.selectedId ? doc.layers.find((l) => l.id === s.selectedId) ?? null : null;
    if (!active) active = selected && selected.visible ? selected : null;

    baker.update(doc, s.build, active && active.id !== '__preview__' ? active.id : null, s.textRevision);

    const raster = active ? layerRaster(active, doc.assets) : null;
    const isl = active ? atlas.islands.find((i) => i.panelId === active!.panelId) : undefined;
    if (active && raster && isl) {
      const t = active.transform;
      uniforms.uSelOn.value = 1;
      uniforms.uSelTex.value = raster.texture;
      uniforms.uSelCenter.value.set(isl.left + isl.originX + t.x, isl.top + t.y);
      uniforms.uSelSize.value.set(t.width, t.height);
      uniforms.uSelRot.value = THREE.MathUtils.degToRad(t.rotation);
      uniforms.uSelOpacity.value = active.opacity;
      uniforms.uSelIsland.value.set(isl.left, isl.top, isl.width, isl.height);
      uniforms.uSelTechnique.value = TECHNIQUE_INDEX[active.technique];
      const panelH = s.build.panels.find((p) => p.id === active!.panelId)?.height ?? 70;
      const g = handleGeometry(t, bridge.cmPerPixel(groupRef.current?.getWorldPosition(tmpVec)), panelH);
      uniforms.uHandleHalf.value = g.handleHalf;
      uniforms.uRotOffset.value = g.rotateOffset;
      uniforms.uRotSide.value = g.rotateSide;
      uniforms.uShowHandles.value = s.capturing ? 0 : previewState === 'none' && !active.locked ? 1 : previewState !== 'none' ? 1 : 0;
      uniforms.uOutlineColor.value.set(previewState === 'invalid' ? '#f26d6d' : previewState === 'valid' ? '#4fd1a5' : '#a3c2b0');
      if (previewState !== 'none') {
        // Drop preview: outline only (no corner handles, no rotation knob/stem).
        uniforms.uHandleHalf.value = 0;
        uniforms.uRotOffset.value = 0;
      }
    } else {
      uniforms.uSelOn.value = 0;
    }

    // Print-zone highlight while dragging artwork, or always if "show zones" is enabled.
    const zone = drag?.hit ? drag.hit.zone : null;
    const zoneToShow = s.capturing ? null : zone ?? (s.viewport.showZones && selected ? s.build.zones.find((z) => z.id === selected.zoneId) ?? null : null);
    const zIsl = zoneToShow ? atlas.islands.find((i) => i.panelId === zoneToShow.panelId) : undefined;
    if (zoneToShow && zIsl) {
      const b = zoneToShow.bounds;
      uniforms.uZoneOn.value = 1;
      uniforms.uZoneRect.value.set(zIsl.left + zIsl.originX + b.x0, zIsl.top + b.y0, zIsl.left + zIsl.originX + b.x1, zIsl.top + b.y1);
      uniforms.uZoneColor.value.set('#4fd1a5');
    } else uniforms.uZoneOn.value = 0;
  });

  return (
    <group ref={groupRef} scale={0.01} position={[0, offsetY * 0.01, 0]}>
      {presentation === 'hanger' && build.anchors && <Hanger hps={build.anchors.hps} shoulderTip={build.anchors.hangerTip ?? build.anchors.shoulderTip} />}
      {presentation === 'hanger' && clip && <ClipHanger {...clip} />}
      <mesh ref={outerRef} geometry={panelGeo} material={outer} castShadow receiveShadow name="garment-outer" />
      <mesh geometry={panelGeo} material={inner} receiveShadow name="garment-inner" raycast={() => null} />
      <mesh geometry={rim.geometry} material={rimMat} name="garment-edges" raycast={() => null} />
      <mesh geometry={trimGeo} material={trim} castShadow receiveShadow name="garment-trims" raycast={() => null} />
      <ReferenceOverlay build={build} />
      <WearerModel />
    </group>
  );
}
