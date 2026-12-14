/// <reference lib="webworker" />
/**
 * Cloth drape worker: rebuilds the garment from the same inputs as the main thread (deterministic),
 * runs the DrapeSimulator off the UI thread and posts vertex buffers back.
 *
 * - `settle`: simulate until the cloth comes to rest, then post one frame and stop.
 * - `wind`: keep simulating and stream frames (~30 fps) for a live fabric animation.
 */
import { bakeBody, bodyOffset, bodyScale, buildGarment, seatOnWearer, DrapeSimulator, fabricDrape, HumanBody, readGlbMesh, type BakedBody, type BuildOptions, type GarmentForm } from '@loomcad/garment-engine';
import type { FabricPhysicalProperties, MeasurementValues } from '@loomcad/shared-types';

export type DrapeRequest =
  | {
      type: 'start'; id: number; templateId: string; measurements: MeasurementValues; form: GarmentForm; foldAmount: number; shape?: BuildOptions['shape']; fabric: FabricPhysicalProperties; wind: number; walk?: boolean;
      /** Worn on a 3D body model: which one and the size it is scaled to. */
      body?: { model: 'male' | 'female'; size: string; fit: 'mens' | 'womens' | 'unisex' } | null;
    }
  | { type: 'wind'; id: number; wind: number }
  /** Fabric changed but the geometry did not: retune the running simulation in place. */
  | { type: 'material'; id: number; fabric: FabricPhysicalProperties }
  /** Garment rotation about the hanger axis (rad/s, rad/s²) — from orbiting / turntable. */
  | { type: 'spin'; id: number; omega: number; alpha: number }
  | { type: 'grab'; id: number; at: [number, number, number] }
  | { type: 'drag'; id: number; to: [number, number, number] }
  | { type: 'release'; id: number }
  | { type: 'walk'; id: number; on: boolean }
  | { type: 'stop' };

export type DrapeResponse =
  | { type: 'frame'; id: number; panel: Float32Array; normals: Float32Array; trims: Float32Array; settled: boolean }
  | { type: 'error'; id: number; message: string }
  /** The body model this drape is worn on: its scale and offset into garment space (cm). */
  | { type: 'wearer'; id: number; body: 'male' | 'female'; k: number; offset: [number, number, number] };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

/**
 * Motion restraint: the cloth only hints at movement — a small lag and settle when the garment
 * turns, never a big swing. Scales the turning forces down and stiffens the return springs.
 */
const MOTION = 0.3;
const RETURN = 2.2;
const restrained = (fd: ReturnType<typeof fabricDrape>) => ({
  ...fd.sim,
  goal: { near: fd.sim.goal.near * 1.4, far: fd.sim.goal.far * RETURN },
  damping: Math.min(0.97, fd.sim.damping + 0.1),
});

interface Run {
  id: number;
  sim: DrapeSimulator;
  panelLen: number;
  trimLen: number;
  wind: number;
  /** Wind acceleration multiplier from fabric weight. */
  windScale: number;
  /** Initial settle finished (first frame posted). */
  settled: boolean;
  /** Consecutive quiet live frames; the loop sleeps once the cloth is at rest. */
  quiet: number;
  /** Worn by the invisible human: free drape under gravity first, then goal-shape motion. */
  worn?: boolean;
  fd: ReturnType<typeof fabricDrape>;
  /** Walk requested (starts once the drape has settled). */
  walk?: boolean;
}
let current: Run | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function post(settled: boolean) {
  if (!current) return;
  const panel = new Float32Array(current.panelLen);
  const normals = new Float32Array(current.panelLen);
  const trims = new Float32Array(current.trimLen);
  current.sim.writePanels(panel, normals);
  current.sim.writeTrims(trims);
  const msg: DrapeResponse = { type: 'frame', id: current.id, panel, normals, trims, settled };
  ctx.postMessage(msg, [panel.buffer, normals.buffer, trims.buffer]);
}

/** Walking moves the cloth fast: full solver quality while it lasts, the light live setting after. */
function walkQuality(c: Run, on: boolean) {
  c.sim.setWalking(on);
  c.sim.configure(on ? { substeps: 12, stretchIterations: 3 } : { substeps: 8, stretchIterations: 2 });
}

function applyWind(sim: DrapeSimulator, wind: number, scale: number) {
  sim.wind = wind > 0 ? { dir: [0.55, 0.05, -1], strength: 120 * wind * scale } : null;
}

function wake() {
  if (current) current.quiet = 0;
  if (!timer) timer = setTimeout(loop, 0);
}

function loop() {
  timer = null;
  const c = current;
  if (!c) return;
  const t0 = performance.now();
  if (!c.settled) {
    // Initial settle at full quality, in ~40 ms slices so new requests are picked up promptly.
    while (performance.now() - t0 < 40) {
      c.sim.step(1 / 60);
      const rest = c.sim.posed && (c.worn ? c.sim.time > 1.6 && c.sim.meanSpeed < 1.2 : c.sim.time > 1.2 && c.sim.meanSpeed < 2.2);
      if (rest || c.sim.time > 6) {
        c.settled = true;
        // Worn: the settled drape on the body becomes the rest pose the motion springs back to.
        c.sim.adoptRestPose(restrained(c.fd).goal);
        c.sim.configure({ ...restrained(c.fd), substeps: 8, stretchIterations: 2 });
        if (c.walk) walkQuality(c, true);
        post(true);
        break;
      }
    }
    // Stream the drape as it falls into place.
    if (!c.settled) post(false);
    timer = setTimeout(loop, 0);
    return;
  }
  // Live mode: real-time stepping while the garment moves, the wind blows or the cloth still swings.
  const spinning = Math.abs(c.sim.spin.omega) > 0.02 || Math.abs(c.sim.spin.alpha) > 0.05;
  c.sim.step(1 / 30);
  post(true);
  c.quiet = !spinning && !c.sim.grabbing && !c.sim.walkActive && c.wind <= 0 && c.sim.meanSpeed < 0.8 ? c.quiet + 1 : 0;
  if (c.quiet > 25) return; // at rest: sleep until the next spin / wind request
  timer = setTimeout(loop, Math.max(0, 33 - (performance.now() - t0)));
}

/** Body models (public/models), baked once per worker: ~1–2 s each. */
const BODY_HEIGHT = { male: 178, female: 165 };
const bodies = new Map<'male' | 'female', Promise<BakedBody>>();
function bodyModel(which: 'male' | 'female'): Promise<BakedBody> {
  let p = bodies.get(which);
  if (!p) {
    p = fetch(`/models/body-${which}.glb`)
      .then((r) => {
        if (!r.ok) throw new Error(`body model ${which}: HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => bakeBody(readGlbMesh(buf), BODY_HEIGHT[which]));
    p.catch(() => bodies.delete(which));
    bodies.set(which, p);
  }
  return p;
}
/** Latest start request: a slower body load must not start an outdated drape. */
let latestStart = 0;

ctx.onmessage = async (e: MessageEvent<DrapeRequest>) => {
  const m = e.data;
  if (m.type === 'stop') {
    current = null;
    latestStart = -1;
    return;
  }
  if (m.type === 'material') {
    if (!current || current.id !== m.id) return;
    const fd = fabricDrape(m.fabric);
    current.fd = fd;
    if (current.settled) current.sim.configure(restrained(fd));
    current.windScale = fd.windScale;
    applyWind(current.sim, current.wind, fd.windScale);
    wake();
    return;
  }
  if (m.type === 'walk') {
    if (!current || current.id !== m.id) return;
    current.walk = m.on;
    if (current.settled) walkQuality(current, m.on);
    wake();
    return;
  }
  if (m.type === 'grab' || m.type === 'drag' || m.type === 'release') {
    // Hand adjustments on the live (settled) drape only.
    if (!current || current.id !== m.id || !current.settled) return;
    if (m.type === 'grab') current.sim.grab(m.at);
    else if (m.type === 'drag') current.sim.dragTo(m.to);
    else current.sim.release(true);
    wake();
    return;
  }
  if (m.type === 'wind' || m.type === 'spin') {
    if (!current || current.id !== m.id) return;
    if (m.type === 'wind') {
      current.wind = m.wind;
      applyWind(current.sim, m.wind, current.windScale);
    } else current.sim.spin = { omega: m.omega * MOTION, alpha: m.alpha * MOTION };
    if (current.settled) wake();
    return;
  }
  latestStart = m.id;
  try {
    let build = buildGarment(m.templateId, m.measurements, { form: m.form, foldAmount: m.foldAmount, shape: m.shape });
    HumanBody.wearer = null;
    HumanBody.wearerScale = 1;
    if (m.body && m.form === 'ghost') {
      const b = await bodyModel(m.body.model).catch((err) => {
        console.warn('Body model unavailable, using the built-in wearer:', err);
        return null;
      });
      if (latestStart !== m.id) return;
      if (b) {
        HumanBody.wearer = b;
        HumanBody.wearerScale = bodyScale(b, m.body.size, m.body.fit);
        // Bottoms: legs lined up on the model's legs before the drape starts.
        if (build.waist) build = seatOnWearer(build, b, HumanBody.wearerScale);
        const offset = bodyOffset(b, build.anchors, build.waist, HumanBody.wearerScale);
        ctx.postMessage({ type: 'wearer', id: m.id, body: m.body.model, k: HumanBody.wearerScale, offset } satisfies DrapeResponse);
      }
    }
    // Real drape first: worn by an invisible human (arms lower into place) or pinned on the hanger,
    // the cloth falls under gravity until it rests. That pose then becomes the goal shape, so turning
    // the garment or wind make the fabric lag, flare and settle back.
    const fd = fabricDrape(m.fabric);
    const worn = m.form === 'ghost';
    const sim = new DrapeSimulator(build, {
      ...fd.sim,
      goal: null,
      gravity: 981,
      support: worn ? 'human' : 'hanger',
      friction: 0.45 + 0.4 * m.fabric.friction,
      substeps: 12,
      stretchIterations: 4,
      damping: Math.max(0.9, fd.sim.damping),
      // Body cloth keeps its cut volume (stiffer fabric: more), so it stands off the wearer and every
      // measurement change shows instead of collapsing onto the same body.
      // On the 3D body model the cloth rests on a real body, so it keeps little of the built shape (made
      // for the generic body) and drapes onto the model's back and chest instead.
      memory: HumanBody.wearer && worn ? 20 + 100 * m.fabric.stiffness : (worn ? 70 : 35) + (worn ? 520 : 260) * m.fabric.stiffness,
    });
    applyWind(sim, m.wind, fd.windScale);
    const panelLen = build.parts.filter((p) => p.kind === 'panel').reduce((s, p) => s + p.positions.length, 0);
    const trimLen = build.parts.filter((p) => p.kind === 'trim').reduce((s, p) => s + p.positions.length, 0);
    // Frames stream while the cloth falls into place.
    current = { id: m.id, sim, panelLen, trimLen, wind: m.wind, windScale: fd.windScale, settled: false, quiet: 0, worn, fd, walk: !!m.walk && worn };
    post(false);
    wake();
  } catch (err) {
    ctx.postMessage({ type: 'error', id: m.id, message: String((err as Error).message) } satisfies DrapeResponse);
  }
};
