/**
 * Connects the garment meshes to the cloth-drape worker.
 *
 * - Starts a simulation whenever the garment is rebuilt in hanger presentation (and cloth sim is on).
 * - Turns camera orbiting / turntable into hanger rotation: the cloth is simulated in the hanger's frame
 *   and receives the inertial forces of that rotation, so it swings and lags when you move the shirt.
 * - Blends incoming 30 Hz frames into the GPU buffers every render frame for smooth motion.
 */
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { garmentFamily, type GarmentBuild } from '@loomcad/garment-engine';
import { resolveFabric } from '@loomcad/material-engine';
import { buildOptionsFor, useStudio } from './store';
import type { DrapeRequest, DrapeResponse } from './drapeWorker';
import { isCustomBuild } from './customModel';
import { bridge } from './bridge';
import { mark } from '@/lib/perf';

let nextId = 1;

export function useDrape(build: GarmentBuild, panelGeo: THREE.BufferGeometry, trimGeo: THREE.BufferGeometry) {
  const presentation = useStudio((s) => s.viewport.presentation);
  const cloth = useStudio((s) => s.viewport.cloth);
  const wind = useStudio((s) => s.viewport.wind);
  // Walking: T-shirts only, worn.
  const walk = useStudio((s) => s.viewport.walk && s.viewport.presentation === 'ghost' && garmentFamily(s.doc.garmentTemplateId) === 'tshirt-classic');
  const nonce = useStudio((s) => s.drapeNonce);
  const bodyModel = useStudio((s) => s.viewport.bodyModel);
  const setWearer = useStudio((s) => s.setWearer);
  const setDrapeStatus = useStudio((s) => s.setDrapeStatus);
  const camera = useThree((s) => s.camera);
  // Imported models keep the drape they were exported with.
  const active = cloth && !isCustomBuild(build);
  const fabricId = useStudio((s) => s.doc.fabricId);
  const overrides = useStudio((s) => s.doc.fabricOverrides);

  const worker = useMemo(() => new Worker(new URL('./drapeWorker.ts', import.meta.url), { type: 'module' }), []);
  useEffect(() => () => worker.terminate(), [worker]);

  const run = useRef({ id: 0, target: null as null | { panel: Float32Array; normals: Float32Array; trims: Float32Array }, first: true });
  const spin = useRef({ lastAz: NaN, omega: 0, alpha: 0, sentOmega: 0, sentAlpha: 0, lastSend: 0 });

  // Start / stop a simulation for this build.
  useEffect(() => {
    const r = run.current;
    r.target = null;
    r.first = true;
    setWearer(null);
    if (!active) {
      worker.postMessage({ type: 'stop' } satisfies DrapeRequest);
      setDrapeStatus('off');
      return;
    }
    r.id = nextId++;
    const { doc } = useStudio.getState();
    // Worn on the body model of the fit (women's: female), scaled to the size.
    const body = bodyModel && presentation === 'ghost' ? { model: doc.fit === 'womens' ? ('female' as const) : ('male' as const), size: doc.size === 'custom' ? 'M' : doc.size, fit: doc.fit } : null;
    worker.postMessage({ type: 'start', id: r.id, templateId: doc.garmentTemplateId, measurements: doc.measurements, ...buildOptionsFor(doc, presentation), fabric: resolveFabric(doc.fabricId, doc.fabricOverrides).physical, wind: useStudio.getState().viewport.wind, walk: walk, body } satisfies DrapeRequest);
    setDrapeStatus('draping');
    // `nonce`: Reset drape re-runs the simulation from the built garment.
  }, [build, active, presentation, worker, setDrapeStatus, setWearer, nonce, bodyModel]);

  useEffect(() => {
    if (active) worker.postMessage({ type: 'walk', id: run.current.id, on: walk } satisfies DrapeRequest);
  }, [walk, active, worker]);

  // Fabric changes that keep the geometry retune the live simulation (no restart, no pause).
  useEffect(() => {
    if (!active) return;
    const { doc } = useStudio.getState();
    worker.postMessage({ type: 'material', id: run.current.id, fabric: resolveFabric(doc.fabricId, doc.fabricOverrides).physical } satisfies DrapeRequest);
  }, [fabricId, overrides, active, worker]);

  useEffect(() => {
    if (active) worker.postMessage({ type: 'wind', id: run.current.id, wind } satisfies DrapeRequest);
  }, [wind, active, worker]);

  // Hand tool: grab / drag / release the live cloth (positions in garment cm, the simulation's frame).
  useEffect(() => {
    if (!active) return;
    bridge.cloth = {
      grab: (at) => worker.postMessage({ type: 'grab', id: run.current.id, at } satisfies DrapeRequest),
      drag: (to) => worker.postMessage({ type: 'drag', id: run.current.id, to } satisfies DrapeRequest),
      release: () => worker.postMessage({ type: 'release', id: run.current.id } satisfies DrapeRequest),
    };
    return () => {
      bridge.cloth = null;
    };
  }, [active, worker]);

  useEffect(() => {
    worker.onmessage = (e: MessageEvent<DrapeResponse>) => {
      const m = e.data;
      if (m.id !== run.current.id) return;
      if (m.type === 'error') {
        console.warn('Cloth simulation failed:', m.message);
        setDrapeStatus('off');
        return;
      }
      if (m.type === 'wearer') {
        useStudio.getState().setWearer({ body: m.body, k: m.k, offset: m.offset });
        return;
      }
      if (m.panel.length !== panelGeo.getAttribute('position').array.length) return; // geometry changed meanwhile
      run.current.target = { panel: m.panel, normals: m.normals, trims: m.trims };
      const status = m.settled ? 'live' : 'draping';
      if (status === 'live' && useStudio.getState().drapeStatus !== 'live') mark('drape-live');
      if (useStudio.getState().drapeStatus !== status) setDrapeStatus(status);
    };
  }, [worker, panelGeo, setDrapeStatus]);

  useFrame((_, dt) => {
    // ── hanger spin from camera azimuth (the set follows the camera, so the garment turns relative to it) ──
    const sp = spin.current;
    const az = Math.atan2(camera.position.x, camera.position.z);
    if (Number.isFinite(sp.lastAz) && dt > 0) {
      let d = az - sp.lastAz;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      const omega = THREE.MathUtils.clamp(-d / dt, -12, 12);
      const k = 1 - Math.exp(-dt * 14);
      const prevOmega = sp.omega;
      sp.omega += (omega - sp.omega) * k;
      sp.alpha += ((sp.omega - prevOmega) / dt - sp.alpha) * k;
    }
    sp.lastAz = az;
    const now = performance.now();
    if (active && run.current.id && now - sp.lastSend > 45) {
      const omega = Math.abs(sp.omega) < 0.03 ? 0 : sp.omega;
      const alpha = Math.abs(sp.alpha) < 0.08 ? 0 : sp.alpha;
      if (omega !== sp.sentOmega || alpha !== sp.sentAlpha) {
        worker.postMessage({ type: 'spin', id: run.current.id, omega, alpha } satisfies DrapeRequest);
        sp.sentOmega = omega;
        sp.sentAlpha = alpha;
        sp.lastSend = now;
      }
    }

    // ── blend the latest simulated frame into the GPU buffers ──
    const t = run.current.target;
    if (!t) return;
    const pos = panelGeo.getAttribute('position') as THREE.BufferAttribute;
    const nor = panelGeo.getAttribute('normal') as THREE.BufferAttribute;
    const trimPos = trimGeo.getAttribute('position') as THREE.BufferAttribute;
    const k = run.current.first ? 1 - Math.exp(-dt * 5) : 1 - Math.exp(-dt * 22);
    let maxDelta = 0;
    const blend = (dst: Float32Array, src: Float32Array) => {
      for (let i = 0; i < dst.length; i++) {
        const d = src[i]! - dst[i]!;
        if (Math.abs(d) > maxDelta) maxDelta = Math.abs(d);
        dst[i] = dst[i]! + d * k;
      }
    };
    blend(pos.array as Float32Array, t.panel);
    if (maxDelta < 1e-4 && !run.current.first) return; // already at the simulated pose
    const na = nor.array as Float32Array;
    for (let i = 0; i < na.length; i++) na[i] = na[i]! + (t.normals[i]! - na[i]!) * k;
    if (trimPos.array.length === t.trims.length) blend(trimPos.array as Float32Array, t.trims);
    pos.needsUpdate = true;
    nor.needsUpdate = true;
    trimPos.needsUpdate = true;
    if (maxDelta < 0.01) {
      run.current.first = false;
      trimGeo.computeVertexNormals();
    } else if (Math.random() < 0.25) trimGeo.computeVertexNormals();
    panelGeo.computeBoundingSphere();
  });
}
