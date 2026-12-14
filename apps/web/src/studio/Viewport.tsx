import { useEffect, useRef, useState } from 'react';
import { ViewportSkeleton } from '@/components/Skeleton';
import { mark } from '@/lib/perf';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { CameraControls, ContactShadows, Environment, Grid, Lightformer, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import type CameraControlsImpl from 'camera-controls';
import { EffectComposer, N8AO, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { PhotoStage } from './photoStage';
import { handleGeometry, hitTest, resizeFromCorner, rotateTowards, zoneAt, type HandleKind } from '@loomcad/design-engine';
import type { LayerTransform, PanelPoint } from '@loomcad/shared-types';
import { useStudio, type ViewName } from './store';
import { bridge } from './bridge';
import { GarmentModel } from './GarmentModel';

const VIEW_DIRS: Record<ViewName, [number, number, number]> = {
  front: [0, 0.05, 1],
  back: [0, 0.05, -1],
  left: [1, 0.05, 0],
  right: [-1, 0.05, 0],
  top: [0, 1, 0.0001],
  bottom: [0, -1, 0.0001],
  'three-quarter': [0.86, 0.26, 0.56],
};
const VIEW_DISTANCE = 1.55;

function ViewportBridge() {
  const { camera, gl, scene, controls } = useThree();
  useEffect(() => {
    bridge.camera = camera;
    bridge.gl = gl;
    bridge.scene = scene;
    bridge.controls = (controls as unknown as CameraControlsImpl) ?? null;
  }, [camera, gl, scene, controls]);
  return null;
}

function CameraRig() {
  const controls = useThree((s) => s.controls) as unknown as CameraControlsImpl | null;
  const request = useStudio((s) => s.cameraRequest);
  const autoRotate = useStudio((s) => s.viewport.autoRotate);
  // Long garments (trousers) step back so the whole piece fits the 32° view.
  const height = useStudio((s) => s.build.bounds.max[1] - s.build.bounds.min[1]);
  // Bottoms hang from the waistband (they stretch as they settle) under a clip hanger and hook.
  const bottoms = useStudio((s) => !!s.build.waist);
  const width = useStudio((s) => s.build.bounds.max[0] - s.build.bounds.min[0]);
  // A reference shown beside the garment: frame both (it sits one garment width + 12 cm to the right).
  const beside = useStudio((s) => !!s.doc.referenceModel && s.viewport.reference === 'beside');
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  useEffect(() => {
    if (!controls || !request) return;
    const v = request.view === 'reset' ? 'three-quarter' : request.view;
    const t = Math.tan((16 * Math.PI) / 180);
    const span = beside ? 2 * width + 12 : width;
    const dist = Math.max(VIEW_DISTANCE, (bottoms ? height * 0.0115 + 0.32 : height * 0.01 + 0.16) / (2 * t), (span * 0.01 + (beside ? 0.12 : 0.02)) / (2 * t * aspect));
    const cx = beside ? (width + 12) * 0.005 : 0;
    const d = new THREE.Vector3(...VIEW_DIRS[v]).normalize().multiplyScalar(dist);
    void controls.setLookAt(d.x + cx, d.y, d.z, cx, 0, 0, true);
    if (request.view === 'reset') void controls.zoomTo(1, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controls, request]);
  useFrame((_, dt) => {
    if (controls && autoRotate && !bridge.interacting) controls.azimuthAngle += dt * 0.35;
  });
  return null;
}

function Lights() {
  const shadows = useStudio((s) => s.viewport.shadows);
  const env = useStudio((s) => s.viewport.environment);
  const intensity = env === 'contrast' ? 0.6 : env === 'soft' ? 1.1 : 0.85;
  return (
    <>
      <ambientLight intensity={0.15} />
      <directionalLight
        position={[1.6, 2.6, 2.2]}
        intensity={env === 'contrast' ? 2.6 : 1.6}
        castShadow={shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0002}
        shadow-normalBias={0.015}
        shadow-camera-left={-1}
        shadow-camera-right={1}
        shadow-camera-top={1}
        shadow-camera-bottom={-1}
      />
      <directionalLight position={[-2.2, 1.2, -1.8]} intensity={env === 'contrast' ? 0.3 : 0.55} />
      <Environment resolution={256} environmentIntensity={intensity}>
        <Lightformer form="rect" intensity={3} position={[0, 3, 1]} scale={[4, 2, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.6} position={[-3, 0.5, 1.5]} scale={[1.5, 3, 1]} rotation-y={Math.PI / 2.5} />
        <Lightformer form="rect" intensity={1.2} position={[3, 0.5, 1]} scale={[1.5, 3, 1]} rotation-y={-Math.PI / 2.5} />
        <Lightformer form="rect" intensity={0.8} position={[0, 0.5, -3]} scale={[4, 2, 1]} />
        <Lightformer form="ring" intensity={0.6} position={[0, -2, 0]} scale={2} rotation-x={-Math.PI / 2} />
      </Environment>
    </>
  );
}

function PostFx() {
  const transparent = useStudio((s) => s.captureTransparent);
  if (transparent) return null;
  return (
    <EffectComposer multisampling={4}>
      <N8AO aoRadius={0.07} distanceFalloff={0.6} intensity={2.2} halfRes quality="medium" />
      <Vignette offset={0.32} darkness={0.42} />
      <ToneMapping mode={ToneMappingMode.AGX} />
    </EffectComposer>
  );
}

/** Staggered start: true after `frames` animation frames plus an idle slot (the UI paints first). */
function useAfterPaint(frames = 2, idleMs = 0) {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let raf = 0, t = 0, n = 0;
    const tick = () => {
      if (++n < frames) raf = requestAnimationFrame(tick);
      else t = window.setTimeout(() => setOk(true), idleMs);
    };
    raf = requestAnimationFrame(tick);
    return () => (cancelAnimationFrame(raf), clearTimeout(t));
  }, [frames, idleMs]);
  return ok;
}

function Scene() {
  const build = useStudio((s) => s.build);
  const vp = useStudio((s) => s.viewport);
  // Post-processing (ambient occlusion shader compile) waits until the garment is on screen.
  const fxReady = useAfterPaint(20, 300);
  const capturing = useStudio((s) => s.capturing);
  const floorY = -((build.bounds.max[1] - build.bounds.min[1]) / 2) * 0.01 - 0.04;
  const photo = vp.scene === 'photo';
  const startPos: [number, number, number] = photo ? [0.33, 0.06, 1.55] : [1.0, 0.38, 1.25];
  return (
    <>
      {vp.orthographic ? (
        <OrthographicCamera makeDefault position={startPos} zoom={340} near={-10} far={50} />
      ) : (
        <PerspectiveCamera makeDefault position={startPos} fov={32} near={0.05} far={50} />
      )}
      <CameraControls key={vp.orthographic ? 'o' : 'p'} makeDefault minDistance={0.45} maxDistance={6} dollyToCursor smoothTime={0.18} draggingSmoothTime={0.06} />
      <ViewportBridge />
      <CameraRig />
      {photo ? <PhotoStage floorY={floorY} /> : <Lights />}
      <GarmentModel build={build} />
      {!photo && vp.shadows && <ContactShadows position={[0, floorY, 0]} opacity={0.45} scale={2.2} blur={2.6} far={1.2} resolution={512} />}
      {photo && vp.postFx && fxReady && <PostFx />}
      {!photo && vp.grid && !capturing && (
        <Grid position={[0, floorY - 0.001, 0]} args={[10, 10]} cellSize={0.1} cellThickness={0.5} cellColor="#2a2e36" sectionSize={0.5} sectionThickness={0.9} sectionColor="#34463c" fadeDistance={6} fadeStrength={1.5} infiniteGrid />
      )}
    </>
  );
}

// ───────────────────────────── pointer interaction ─────────────────────────────

interface Manip {
  layerId: string;
  handle: HandleKind;
  start: LayerTransform;
  startPanel: string;
  startPointer: [number, number];
  offset: [number, number];
  pointerId: number;
  /** Planar screen→panel mapping for resizing past the piece edge. */
  virt: ((cx: number, cy: number) => PanelPoint) | null;
}

const CURSORS: Record<HandleKind, string> = { move: 'move', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', rotate: 'alias' };

/**
 * Local planar approximation of panel cm → client px around a point on the garment, inverted.
 * Lets handles that hang past a piece's edge (e.g. artwork wider than a sleeve) be grabbed and
 * dragged even though there is no fabric under the pointer to raycast against.
 */
function screenToPanel(at: PanelPoint): ((cx: number, cy: number) => PanelPoint) | null {
  const c = bridge.panelPointToClient(at);
  if (!c) return null;
  const axis = (dx: number, dy: number) => {
    for (const k of [1, -1, 3, -3]) {
      const q = bridge.panelPointToClient({ panelId: at.panelId, x: at.x + dx * k, y: at.y + dy * k });
      if (q) return [(q.x - c.x) / k, (q.y - c.y) / k] as const;
    }
    return null;
  };
  const ex = axis(1, 0), ey = axis(0, 1);
  if (!ex || !ey) return null;
  const det = ex[0] * ey[1] - ey[0] * ex[1];
  if (Math.abs(det) < 1e-6) return null;
  return (cx, cy) => {
    const dx = cx - c.x, dy = cy - c.y;
    return { panelId: at.panelId, x: at.x + (dx * ey[1] - ey[0] * dy) / det, y: at.y + (ex[0] * dy - dx * ex[1]) / det };
  };
}

function handleGeom(layerId: string) {
  const s = useStudio.getState();
  const l = s.doc.layers.find((x) => x.id === layerId);
  const panelH = s.build.panels.find((p) => p.id === l?.panelId)?.height ?? 70;
  return l ? handleGeometry(l.transform, bridge.cmPerPixel(), panelH) : { handleHalf: 0.6, rotateOffset: 2, rotateSide: -1 as const };
}

export function Viewport() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const manip = useRef<Manip | null>(null);
  const down = useRef<{ x: number; y: number; onGarment: boolean } | null>(null);
  const background = useStudio((s) => s.viewport.background);
  // The panels paint first; the WebGL scene (context, shaders, environment) mounts right after.
  const sceneReady = useAfterPaint(2);
  useEffect(() => {
    if (sceneReady) mark('viewport-mounted');
  }, [sceneReady]);
  const photo = useStudio((s) => s.viewport.scene === 'photo');
  const backdrop = useStudio((s) => s.viewport.backdrop);

  const setCursor = (c: string) => {
    if (wrapRef.current) wrapRef.current.style.cursor = c;
  };

  // Hand tool: the grabbed point follows the pointer on a plane facing the camera through it.
  const held = useRef<{ plane: THREE.Plane; pointerId: number } | null>(null);
  const clothPoint = (clientX: number, clientY: number, plane: THREE.Plane): [number, number, number] | null => {
    const r = bridge.canvasRect();
    if (!r || !bridge.camera || !bridge.panelMesh) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), bridge.camera);
    const p = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (!p) return null;
    const l = bridge.panelMesh.worldToLocal(p);
    return [l.x, l.y, l.z];
  };

  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const s = useStudio.getState();
    if (s.viewport.grabCloth && s.viewport.cloth && bridge.cloth) {
      const h = bridge.raycast(e.clientX, e.clientY);
      if (!h || !bridge.camera || !bridge.panelMesh) return; // off the garment: orbit as usual
      const n = new THREE.Vector3();
      bridge.camera.getWorldDirection(n);
      held.current = { plane: new THREE.Plane().setFromNormalAndCoplanarPoint(n, h.point), pointerId: e.pointerId };
      const l = bridge.panelMesh.worldToLocal(h.point.clone());
      bridge.cloth.grab([l.x, l.y, l.z]);
      if (bridge.controls) bridge.controls.enabled = false;
      bridge.interacting = true;
      e.stopPropagation();
      wrapRef.current?.setPointerCapture(e.pointerId);
      setCursor('grabbing');
      return;
    }
    let hit: PanelPoint | null = bridge.raycast(e.clientX, e.clientY);
    down.current = { x: e.clientX, y: e.clientY, onGarment: !!hit };
    const sel = s.selectedId ? s.doc.layers.find((l) => l.id === s.selectedId) : undefined;
    // Off the selected layer's piece: its handles may still be under the pointer (past the piece edge).
    const virt = sel ? screenToPanel({ panelId: sel.panelId, x: sel.transform.x, y: sel.transform.y }) : null;
    let res = hit ? hitTest(s.doc.layers, hit, s.selectedId, (l) => handleGeom(l.id)) : null;
    if ((!res || res.handle === 'move') && sel && virt && (!hit || hit.panelId !== sel.panelId)) {
      const vp = virt(e.clientX, e.clientY);
      const vr = hitTest([sel], vp, sel.id, (l) => handleGeom(l.id));
      if (vr && vr.handle !== 'move') {
        res = vr;
        hit = vp;
      }
    }
    if (!hit || !res) return;
    const layer = s.doc.layers.find((l) => l.id === res.layerId)!;
    // Claim the gesture: stop camera orbit before camera-controls sees the event.
    if (bridge.controls) bridge.controls.enabled = false;
    bridge.interacting = true;
    e.stopPropagation();
    wrapRef.current?.setPointerCapture(e.pointerId);
    s.select(layer.id);
    s.beginTx(res.handle === 'move' ? 'Move artwork' : res.handle === 'rotate' ? 'Rotate artwork' : 'Resize artwork');
    manip.current = {
      layerId: layer.id,
      handle: res.handle,
      start: { ...layer.transform },
      startPanel: layer.panelId,
      startPointer: [hit.x, hit.y],
      offset: [layer.transform.x - hit.x, layer.transform.y - hit.y],
      pointerId: e.pointerId,
      virt: res.handle === 'move' ? null : screenToPanel({ panelId: layer.panelId, x: layer.transform.x, y: layer.transform.y }),
    };
    setCursor(CURSORS[res.handle]);
  };

  const pendingMove = useRef<{ x: number; y: number; shift: boolean } | null>(null);
  const rafId = useRef(0);

  const processMove = () => {
    rafId.current = 0;
    const pm = pendingMove.current;
    if (!pm) return;
    pendingMove.current = null;
    const s = useStudio.getState();
    const m = manip.current;
    const hit = bridge.raycast(pm.x, pm.y);
    if (!m) {
      // Hover feedback
      if (bridge.interacting) return;
      if (!hit) return setCursor('grab');
      const res = hitTest(s.doc.layers, hit, s.selectedId, (l) => handleGeom(l.id));
      setCursor(res ? CURSORS[res.handle] : 'grab');
      return;
    }
    const layerId = m.layerId;
    if (m.handle === 'move') {
      if (!hit) return; // keep last valid placement when the pointer leaves the garment
      if (hit.panelId !== m.startPanel) {
        // Moving across a seam onto another panel (e.g. chest → sleeve): re-home the layer if the new spot is printable.
        const zone = zoneAt(s.build.zones, hit);
        if (!zone) return;
        m.startPanel = hit.panelId;
        m.offset = [0, 0];
        s.updateTx((d) => ({ ...d, layers: d.layers.map((l) => (l.id === layerId ? { ...l, panelId: hit.panelId, zoneId: zone.id, transform: { ...l.transform, x: r2(hit.x), y: r2(hit.y) } } : l)) }));
        return;
      }
      const x = r2(hit.x + m.offset[0]);
      const y = r2(hit.y + m.offset[1]);
      const zone = zoneAt(s.build.zones, { panelId: hit.panelId, x, y });
      s.updateTx((d) => ({ ...d, layers: d.layers.map((l) => (l.id === layerId ? { ...l, zoneId: zone?.id ?? l.zoneId, transform: { ...l.transform, x, y } } : l)) }));
      return;
    }
    // Resizing/rotating past the piece edge (narrow sleeves): extrapolate on the piece's plane.
    const p: PanelPoint | null = hit && hit.panelId === m.startPanel ? hit : m.virt ? m.virt(pm.x, pm.y) : null;
    if (!p) return;
    const layer = s.doc.layers.find((l) => l.id === layerId);
    if (!layer) return;
    let t: LayerTransform;
    if (m.handle === 'rotate') t = rotateTowards(m.start, m.startPointer, p.x, p.y, pm.shift ? 15 : 0);
    else t = resizeFromCorner(m.start, m.handle, p.x, p.y, pm.shift ? !layer.lockAspect : layer.lockAspect);
    s.updateTx((d) => ({ ...d, layers: d.layers.map((l) => (l.id === layerId ? { ...l, transform: t } : l)) }));
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (held.current) {
      const to = clothPoint(e.clientX, e.clientY, held.current.plane);
      if (to) bridge.cloth?.drag(to);
      return;
    }
    if (useStudio.getState().drag) return; // library drag controller owns the pointer
    if (!manip.current && e.buttons !== 0) return; // orbiting
    pendingMove.current = { x: e.clientX, y: e.clientY, shift: e.shiftKey };
    if (!rafId.current) rafId.current = requestAnimationFrame(processMove);
  };

  const finish = (e: React.PointerEvent) => {
    if (held.current) {
      bridge.cloth?.release();
      try {
        wrapRef.current?.releasePointerCapture(held.current.pointerId);
      } catch {
        /* noop */
      }
      held.current = null;
      setCursor('grab');
      if (bridge.controls) bridge.controls.enabled = true;
      bridge.interacting = false;
      down.current = null;
      return;
    }
    const m = manip.current;
    if (m) {
      if (rafId.current) {
        cancelAnimationFrame(rafId.current);
        processMove();
      }
      useStudio.getState().endTx();
      manip.current = null;
      try {
        wrapRef.current?.releasePointerCapture(m.pointerId);
      } catch {
        /* noop */
      }
    } else if (down.current && Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) < 4) {
      // A click (not an orbit drag) on empty fabric or background clears the selection.
      useStudio.getState().select(null);
    }
    if (bridge.controls) bridge.controls.enabled = true;
    bridge.interacting = false;
    down.current = null;
  };

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full touch-none select-none"
      style={{ background: photo ? backdrop : `radial-gradient(ellipse at 50% 40%, ${lighten(background)} 0%, ${background} 70%)`, cursor: 'grab' }}
      onPointerDownCapture={onPointerDownCapture}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onContextMenu={(e) => e.preventDefault()}
    >
      {!sceneReady && <ViewportSkeleton className="absolute inset-0" />}
      {sceneReady && <Canvas
        shadows={photo ? 'variance' : 'soft'}
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: 1.0 }}
        onCreated={({ gl }) => gl.setClearColor(0x000000, 0)}
      >
        <Scene />
      </Canvas>}
    </div>
  );
}

function r2(v: number) {
  return Math.round(v * 100) / 100;
}

function lighten(hex: string) {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, 0.06);
  return `#${c.getHexString()}`;
}
