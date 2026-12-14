/**
 * Photographic set: a backdrop wall and a key light that projects a soft light pattern (gobo) —
 * leaves or window blinds — across the wall and the garment, plus low fill light.
 *
 * The whole set rotates with the camera's azimuth, so orbiting feels like turning the garment on its
 * hanger in front of a fixed wall: the backdrop is always behind the garment and the key light keeps
 * its photographic angle.
 */
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import { useStudio, type ViewportSettings } from './store';

// ───────────────────────────── gobo textures ─────────────────────────────

/** Deterministic PRNG so the pattern is identical every session (and in exports). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function blurred(draw: (g: CanvasRenderingContext2D, size: number) => void, blurPx: number, size = 1024): HTMLCanvasElement {
  const raw = document.createElement('canvas');
  raw.width = raw.height = size;
  const g = raw.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#000';
  g.strokeStyle = '#000';
  draw(g, size);
  const out = document.createElement('canvas');
  out.width = out.height = size;
  const o = out.getContext('2d')!;
  o.fillStyle = '#fff';
  o.fillRect(0, 0, size, size);
  o.filter = `blur(${blurPx}px)`;
  o.drawImage(raw, 0, 0);
  // Radial falloff: a pool of light, darker toward the edges of the projected cone.
  o.filter = 'none';
  const v = o.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.52);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.85)');
  o.fillStyle = v;
  o.fillRect(0, 0, size, size);
  return out;
}

function drawLeaves(g: CanvasRenderingContext2D, size: number) {
  const r = rng(7);
  // A few branches entering from the upper-left / top edge, each with alternating leaves.
  for (let b = 0; b < 9; b++) {
    let x = r() * size * 0.9;
    let y = -20 + r() * size * 0.25;
    let ang = Math.PI * (0.25 + r() * 0.45);
    const len = size * (0.45 + r() * 0.5);
    g.lineWidth = 3 + r() * 3;
    const steps = 26;
    for (let k = 0; k < steps; k++) {
      const nx = x + Math.cos(ang) * (len / steps);
      const ny = y + Math.sin(ang) * (len / steps);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(nx, ny);
      g.stroke();
      ang += (r() - 0.5) * 0.18;
      x = nx;
      y = ny;
      if (k % 2 === 0) {
        const side = k % 4 === 0 ? 1 : -1;
        const la = ang + side * (0.7 + r() * 0.5);
        const L = size * (0.035 + r() * 0.035);
        g.save();
        g.translate(x + Math.cos(la) * L * 0.9, y + Math.sin(la) * L * 0.9);
        g.rotate(la);
        g.beginPath();
        g.ellipse(0, 0, L, L * (0.36 + r() * 0.14), 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
  }
}

function drawBlinds(g: CanvasRenderingContext2D, size: number) {
  g.save();
  g.translate(size / 2, size / 2);
  g.rotate(-0.38);
  const period = size / 13;
  for (let y = -size; y < size; y += period) g.fillRect(-size, y, size * 2, period * 0.46);
  // Window mullion
  g.fillRect(-size * 0.04, -size, size * 0.05, size * 2);
  g.restore();
}

const goboCache = new Map<string, THREE.Texture>();
function goboTexture(kind: ViewportSettings['gobo']): THREE.Texture | null {
  if (kind === 'none') return null;
  const hit = goboCache.get(kind);
  if (hit) return hit;
  const canvas = kind === 'leaves' ? blurred(drawLeaves, 9) : blurred(drawBlinds, 5);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  goboCache.set(kind, t);
  return t;
}

// ───────────────────────────── the set ─────────────────────────────

export function PhotoStage({ floorY }: { floorY: number }) {
  const vp = useStudio((s) => s.viewport);
  const transparent = useStudio((s) => s.captureTransparent);
  const camera = useThree((s) => s.camera);
  const group = useRef<THREE.Group>(null);
  const spot = useRef<THREE.SpotLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  const map = goboTexture(vp.gobo);

  useEffect(() => {
    const l = spot.current;
    if (!l) return;
    l.target = target;
    l.map = map;
    l.shadow.needsUpdate = true;
  }, [map, target]);

  // Follow the camera azimuth so the wall stays behind the garment.
  useFrame(() => {
    if (!group.current) return;
    group.current.rotation.y = Math.atan2(camera.position.x, camera.position.z);
  });

  const wallColor = useMemo(() => new THREE.Color(vp.backdrop), [vp.backdrop]);

  return (
    <>
      <group ref={group}>
        {!transparent && (
          <>
            {/* Backdrop wall with a soft cove into the floor */}
            <mesh position={[0, 0.2, -0.62]} receiveShadow>
              <planeGeometry args={[10, 8]} />
              <meshStandardMaterial color={wallColor} roughness={0.96} />
            </mesh>
          </>
        )}
        <primitive object={target} position={[0, -0.05, -0.3]} />
        <spotLight
          ref={spot}
          position={[-1.45, 1.55, 2.0]}
          angle={0.62}
          penumbra={0.35}
          decay={0}
          intensity={vp.gobo === 'none' ? 2.4 : 3.6}
          color="#fff4e6"
          castShadow={vp.shadows}
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.00012}
          shadow-normalBias={0.025}
          shadow-radius={9}
          shadow-blurSamples={16}
          shadow-camera-near={0.5}
          shadow-camera-far={6}
        />
        {/* Soft fill from the camera side and a faint cool rim from behind-right */}
        <directionalLight position={[1.4, 0.6, 2.2]} intensity={0.55} color="#eef3ff" />
        <directionalLight position={[1.6, 1.4, -1.6]} intensity={0.35} />
      </group>
      <hemisphereLight args={['#ffffff', '#8a8378', 0.55]} />
      <Environment resolution={128} environmentIntensity={0.42}>
        <Lightformer form="rect" intensity={2} position={[0, 3, 1.5]} scale={[4, 2, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.2} position={[-3, 0.5, 2]} scale={[2, 3, 1]} rotation-y={Math.PI / 2.5} />
        <Lightformer form="rect" intensity={0.8} position={[3, 0.5, 1.5]} scale={[2, 3, 1]} rotation-y={-Math.PI / 2.5} />
      </Environment>
    </>
  );
}

// ───────────────────────────── hanger ─────────────────────────────

/**
 * A lacquered wooden hanger with a chrome hook, fitted to the garment's actual shoulder line
 * (from the garment build anchors, in cm — rendered inside the garment group).
 */
export function Hanger({ hps, shoulderTip }: { hps: [number, number, number]; shoulderTip: [number, number, number] }) {
  const { arms, stem, hook, caps } = useMemo(() => {
    const cY = hps[1] - 1.3;
    const tip = new THREE.Vector3(shoulderTip[0] - 1.6, shoulderTip[1] - 1.9, 0);
    const mid = new THREE.Vector3(hps[0] + (tip.x - hps[0]) * 0.35, hps[1] - 1.55 - (hps[1] - shoulderTip[1]) * 0.25, 0);
    const center = new THREE.Vector3(0, cY, 0);
    const mirror = (v: THREE.Vector3) => new THREE.Vector3(-v.x, v.y, v.z);
    const armCurve = new THREE.CatmullRomCurve3([mirror(tip), mirror(mid), center, mid, tip], false, 'centripetal');
    const arms = new THREE.TubeGeometry(armCurve, 64, 0.62, 12, false);
    const stemCurve = new THREE.LineCurve3(new THREE.Vector3(0, cY, 0.4), new THREE.Vector3(0, cY + 3.4, 0.4));
    const stem = new THREE.TubeGeometry(stemCurve, 4, 0.5, 12, false);
    const hookPts: THREE.Vector3[] = [new THREE.Vector3(0, cY + 2.6, 0.4), new THREE.Vector3(0, cY + 5.0, 0.4)];
    const R = 2.3;
    const O = new THREE.Vector3(-R, cY + 5.0, 0.4);
    for (let k = 1; k <= 14; k++) {
      const a = (k / 14) * (Math.PI * 1.12);
      hookPts.push(new THREE.Vector3(O.x + R * Math.cos(a), O.y + R * Math.sin(a), 0.4));
    }
    const hook = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hookPts), 64, 0.2, 10, false);
    const caps = [tip, mirror(tip)];
    return { arms, stem, hook, caps };
  }, [hps, shoulderTip]);

  useEffect(() => () => [arms, stem, hook].forEach((g) => g.dispose()), [arms, stem, hook]);

  const wood = useMemo(() => new THREE.MeshPhysicalMaterial({ color: '#1c1a18', roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.25 }), []);
  const chrome = useMemo(() => new THREE.MeshStandardMaterial({ color: '#d4d4d4', metalness: 1, roughness: 0.22 }), []);
  useEffect(() => () => [wood, chrome].forEach((m) => m.dispose()), [wood, chrome]);

  return (
    <group name="hanger">
      <mesh geometry={arms} material={wood} castShadow raycast={() => null} />
      <mesh geometry={stem} material={chrome} castShadow raycast={() => null} />
      <mesh geometry={hook} material={chrome} castShadow raycast={() => null} />
      {caps.map((c, i) => (
        <mesh key={i} position={c} material={wood} raycast={() => null}>
          <sphereGeometry args={[0.62, 12, 10]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Clip hanger for bottoms: a chrome bar with a hook and two clips pinching the waistband's top edge
 * (garment space, cm). `clipX`: clip centres (±), `clipDepth`: front-back thickness of the band there.
 */
export function ClipHanger({ topY, clipX, clipDepth }: { topY: number; clipX: number; clipDepth: number }) {
  const { bar, hook } = useMemo(() => {
    const y = topY + 3.2;
    const bar = new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(-clipX - 3, y, 0), new THREE.Vector3(clipX + 3, y, 0)), 4, 0.35, 10, false);
    const R = 2.3;
    const pts = [new THREE.Vector3(0, y, 0), new THREE.Vector3(0, y + 3.5, 0)];
    for (let k = 1; k <= 14; k++) {
      const a = (k / 14) * (Math.PI * 1.12);
      pts.push(new THREE.Vector3(-R + R * Math.cos(a), y + 3.5 + R * Math.sin(a), 0));
    }
    return { bar, hook: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.2, 10, false) };
  }, [topY, clipX]);
  useEffect(() => () => [bar, hook].forEach((g) => g.dispose()), [bar, hook]);
  const chrome = useMemo(() => new THREE.MeshStandardMaterial({ color: '#d4d4d4', metalness: 1, roughness: 0.22 }), []);
  useEffect(() => () => chrome.dispose(), [chrome]);
  const d = clipDepth + 0.5;
  return (
    <group name="hanger">
      <mesh geometry={bar} material={chrome} castShadow raycast={() => null} />
      <mesh geometry={hook} material={chrome} castShadow raycast={() => null} />
      {[-clipX, clipX].map((x) => (
        <group key={x} position={[x, topY, 0]}>
          {/* Jaws either side of the band, and the spring block joining them to the bar. */}
          {[-1, 1].map((k) => (
            <mesh key={k} position={[0, -0.6, k * (d / 2 + 0.2)]} material={chrome} castShadow raycast={() => null}>
              <boxGeometry args={[2.6, 2.4, 0.4]} />
            </mesh>
          ))}
          <mesh position={[0, 1.7, 0]} material={chrome} castShadow raycast={() => null}>
            <boxGeometry args={[2.6, 2.2, d + 0.8]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
