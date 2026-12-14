/**
 * Invisible human wearer for the worn drape: a smooth signed-distance body (cm, garment space; y up,
 * +z front, origin on the centre line) — neck, trapezius slope, deltoids, ribcage, waist, hips and arms.
 *
 * Primitives are blended with a smooth minimum so the shoulder rolls continuously from the neck over the
 * deltoid into the arm (no seams for the cloth to catch on). Arms swing in the frontal plane about the
 * shoulder joint (abduction from vertical), so the drape can start with the arms inside the sleeves
 * and lower them to a natural rest pose while gravity pulls the fabric down.
 */
import type { GarmentBuild } from './types';
import { bodyOffset, sampleArm, sampleBody, type BakedBody } from './bodyMesh';

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Ellipsoid distance (Inigo Quilez bound; exact on the surface, good near it). */
function sdEllipsoid(px: number, py: number, pz: number, rx: number, ry: number, rz: number) {
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
}

/** Capsule with linearly varying radius (round cone, approximate). */
function sdTaper(px: number, py: number, pz: number, a: V3, b: V3, ra: number, rb: number) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = px - a[0], pay = py - a[1], paz = pz - a[2];
  const L2 = bax * bax + bay * bay + baz * baz;
  const t = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / L2));
  return Math.hypot(pax - bax * t, pay - bay * t, paz - baz * t) - (ra + (rb - ra) * t);
}

function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export interface HumanPose {
  /** Arm abduction from vertical (deg). */
  armDeg: number;
  /** Arm tilt toward the front (deg). */
  armForwardDeg: number;
}

/** Build of the wearer: chest/shoulder width and depth relative to a slim average build. */
const BULK = 1.08;

export class HumanBody {
  /** HPS height (top of the shoulders beside the neck). */
  readonly y0: number;
  readonly scale: number;
  /** Shoulder joint (right side, x > 0), garment space. */
  joint: V3;
  /**
   * The wearer's body from a 3D model (see bodyMesh): set it before starting a worn drape; null = the
   * built-in average body. Torso, head and legs come from the model, the arms stay animated capsules
   * placed and sized from it.
   */
  static wearer: BakedBody | null = null;
  /** Uniform scale of the wearer model (its size; see bodyScale). */
  static wearerScale = 1;
  /** Model body in use, its scale and its offset into garment space. */
  private mesh: { b: BakedBody; k: number; off: V3 } | null = null;
  /** Bottoms: the model body without arms. */
  private noArms = false;
  /**
   * The model body starts slimmer by `inflate0` cm (so a garment smaller than it starts outside the
   * skin) and grows to full size over `growSeconds`; see `advance`.
   */
  private inflate0 = 0;
  private inflate = 0;
  /** Per-height start shrink (cm, 1 cm bands from `bandY0`), scaled by the growth left (`inflate`/`inflate0`). */
  private band: Float32Array | null = null;
  private bandY0 = 0;
  /** The same for the arms (they start inside the sleeves). */
  private armInflate0 = 0;
  private armInflate = 0;
  /** Model arm: rotation (row-major 3×3) taking the posed arm back to the model's own pose, per side. */
  private armRot: [number[], number[]] = [[1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, 1, 0, 0, 0, 1]];
  growSeconds = 0.7;
  private upper = { a: [0, 0, 0] as V3, b: [0, 0, 0] as V3 };
  private fore = { a: [0, 0, 0] as V3, b: [0, 0, 0] as V3 };
  /** The x < 0 arm, mirrored into x > 0 space (differs from the other while walking). */
  private upperB = { a: [0, 0, 0] as V3, b: [0, 0, 0] as V3 };
  private foreB = { a: [0, 0, 0] as V3, b: [0, 0, 0] as V3 };
  /**
   * Walking: opposite arm swing (deg, forward on the x > 0 side), stride (deg, legs) and the body's
   * vertical bob (cm). Applied by `setWalk`.
   */
  private walkState = { arm: 0, leg: 0, bob: 0, sway: 0 };
  /** Legs swung for walking (x ≥ 0 side, and the x < 0 side mirrored); `leg` is the rest pose. */
  private legA: { a: V3; b: V3; ra: number; rb: number }[] = [];
  private legB: { a: V3; b: V3; ra: number; rb: number }[] = [];
  pose: HumanPose = { armDeg: 20, armForwardDeg: 4 };
  /** Only the arms collide (invisible arms holding the sleeves of a shirt on a hanger). */
  readonly armsOnly: boolean;
  /** Straight arm (no forearm bend), for long sleeves. */
  straightArm = false;
  /** Arm radii (cm, before build scale): shoulder, elbow (upper arm) and elbow, wrist (forearm). */
  armR: [number, number, number, number] = [5.3, 4.4, 4.0, 2.9];
  /** Upper-arm and forearm lengths (cm, before build scale); long sleeves get a forearm that reaches the cuff. */
  upperLen = 31;
  foreLen = 27;

  constructor(y0: number, scale = 1, pose?: Partial<HumanPose>, armsOnly = false) {
    this.y0 = y0;
    this.armsOnly = armsOnly;
    this.scale = scale;
    // Hanger arms start lower and further in than a shoulder: the shirt's shoulders droop past the hanger ends.
    this.joint = armsOnly ? [15 * scale, y0 - 8.5 * scale, -0.3 * scale] : [18 * BULK * scale, y0 - 10.5 * scale, -0.3 * scale];
    this.setPose(pose ?? {});
  }

  /**
   * Lower body for bottoms (garment space, x ≥ 0): a pelvis section from the crotch up past the waist,
   * and one leg as a chain of tapered capsules. Set by `lower()`; replaces the upper body entirely.
   */
  private hips: { bottom: number; top: number; zc: number; at: (y: number) => [number, number] } | null = null;
  private leg: { a: V3; b: V3; ra: number; rb: number }[] = [];

  /** Hanger paddle capsules (armsOnly), garment space for x ≥ 0. */
  private paddle: { a: V3; b: V3; ra: number; rb: number }[] = [];
  /** Per-capsule bounds (min x,y,z, max x,y,z; radius included) for cheap rejection, built lazily. */
  private paddleBox: Float32Array | null = null;

  /**
   * Invisible hanger arms for a built garment: a flat paddle inside each sleeve, measured from the built
   * sleeve itself (width and front-back depth at each station along it), so it holds the sleeve out as
   * built without starting inside the cloth or stretching it.
   */
  static hanger(build: GarmentBuild): HumanBody {
    const hps = build.anchors?.hps ?? [9, 70, 0];
    const scale = Math.max(0.85, Math.min(1.1, Math.abs(hps[0]) / 9.2));
    const body = new HumanBody(hps[1], scale, {}, true);
    const dbg = build.debug ?? {};
    const A0 = dbg.sleeveAxisStart as V3 | undefined, cuff = dbg.cuffCenter as V3 | undefined;
    if (!A0 || !cuff) return body;
    const pts: number[] = [];
    for (const part of build.parts) {
      if (part.kind !== 'panel' || !part.panelId?.startsWith('sleeve')) continue;
      const P = part.positions;
      for (let i = 0; i < P.length; i += 3) if (P[i]! > 0) pts.push(P[i]!, P[i + 1]!, P[i + 2]!);
    }
    if (!pts.length) return body;
    const dir = sub(cuff, A0);
    const L = Math.hypot(...dir);
    const D: V3 = [dir[0] / L, dir[1] / L, dir[2] / L];
    // e: across the sleeve in its (nearly vertical) flat plane; f: front-back.
    let e: V3 = [-D[0] * D[1], 1 - D[1] * D[1], -D[2] * D[1]];
    const el = Math.hypot(...e) || 1;
    e = [e[0] / el, e[1] / el, e[2] / el];
    const f: V3 = [D[1] * e[2] - D[2] * e[1], D[2] * e[0] - D[0] * e[2], D[0] * e[1] - D[1] * e[0]];
    type Station = { c: V3; half: number; r: number };
    const stations: Station[] = [];
    const N = 9;
    for (let k = 0; k < N; k++) {
      const t = 0.18 + ((0.78 - 0.18) * k) / (N - 1);
      let eMin = Infinity, eMax = -Infinity;
      const sel: [number, number][] = [];
      for (let i = 0; i < pts.length; i += 3) {
        const q: V3 = [pts[i]! - A0[0], pts[i + 1]! - A0[1], pts[i + 2]! - A0[2]];
        if (Math.abs(dot(q, D) / L - t) > 0.05) continue;
        const pe = dot(q, e), pf = dot(q, f);
        eMin = Math.min(eMin, pe);
        eMax = Math.max(eMax, pe);
        sel.push([pe, pf]);
      }
      if (sel.length < 6) continue;
      const ec = (eMin + eMax) / 2, ew = (eMax - eMin) / 2;
      // Front-back gap in the middle half of the width: the narrowest opening there limits the paddle.
      let fMin = Infinity, fMax = -Infinity;
      const front: number[] = [], back: number[] = [];
      for (const [pe, pf] of sel) {
        if (Math.abs(pe - ec) > ew * 0.5) continue;
        fMin = Math.min(fMin, pf);
        fMax = Math.max(fMax, pf);
      }
      const fc = (fMin + fMax) / 2;
      for (const [pe, pf] of sel) if (Math.abs(pe - ec) <= ew * 0.5) (pf > fc ? front : back).push(pf);
      if (!front.length || !back.length) continue;
      const gap = Math.min(...front) - Math.max(...back);
      // Rounder with the sleeve's own width (bigger sizes, fuller sleeves), never filling the opening.
      const r = Math.min(Math.max(2.8, ew * 0.3), gap * 0.4);
      if (r < 0.35) continue;
      const half = Math.max(0, ew * 0.6 - r);
      // Sat a little low: the sleeve settles onto the paddle as the shoulder relaxes over the hanger end.
      const eo = ec - ew * 0.2;
      const c: V3 = [A0[0] + D[0] * t * L + e[0] * eo + f[0] * fc, A0[1] + D[1] * t * L + e[1] * eo + f[1] * fc, A0[2] + D[2] * t * L + e[2] * eo + f[2] * fc];
      stations.push({ c, half, r });
    }
    for (let k = 0; k + 1 < stations.length; k++) {
      const s0 = stations[k]!, s1 = stations[k + 1]!;
      // Teardrop section: round along the top fold, thinning to a crease at the underarm, the way a hung
      // sleeve falls (a round tube reads as a hole from the side; a flat blade reads as paper).
      for (const [o, rk] of [[-1, 0.2], [-1 / 3, 0.4], [1 / 3, 0.68], [1, 1]] as const) {
        const p0: V3 = [s0.c[0] + e[0] * o * s0.half, s0.c[1] + e[1] * o * s0.half, s0.c[2] + e[2] * o * s0.half];
        const p1: V3 = [s1.c[0] + e[0] * o * s1.half, s1.c[1] + e[1] * o * s1.half, s1.c[2] + e[2] * o * s1.half];
        body.paddle.push({ a: p0, b: p1, ra: Math.max(0.3, s0.r * rk), rb: Math.max(0.3, s1.r * rk) });
      }
    }
    return body;
  }

  /**
   * Wearer for bottoms, measured from the built garment so the cloth starts just outside the skin:
   * pelvis at ~90 % of the built hip section narrowing to the waist under the waistband, and legs along
   * the built leg centres, sized like a slim average body but never wider than ~85 % of the leg tube.
   */
  static lower(build: GarmentBuild): HumanBody {
    const W = build.waist!;
    const body = new HumanBody(W.topY + 60, 1, {}, false);
    if (HumanBody.wearer) {
      // The model's own hips and legs, crotch just above the garment's.
      const k = HumanBody.wearerScale;
      body.useWearer(HumanBody.wearer, bodyOffset(HumanBody.wearer, undefined, W, k), k);
      body.noArms = true;
      body.startInside(build);
      return body;
    }
    const pts: number[] = [];
    for (const part of build.parts) {
      if (part.kind !== 'panel' || !/^(front|back)-left$/.test(part.panelId ?? '')) continue;
      const P = part.positions;
      for (let i = 0; i < P.length; i += 3) pts.push(P[i]!, P[i + 1]!, P[i + 2]!);
    }
    const minY = Math.min(...pts.filter((_, i) => i % 3 === 1));
    /** Leg section at height y (x > 0 side): centre and half extents. */
    const section = (y: number, band = 1.5) => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < pts.length; i += 3) {
        if (Math.abs(pts[i + 1]! - y) > band) continue;
        x0 = Math.min(x0, pts[i]!); x1 = Math.max(x1, pts[i]!);
        z0 = Math.min(z0, pts[i + 2]!); z1 = Math.max(z1, pts[i + 2]!);
      }
      return { c: [(x0 + x1) / 2, y, (z0 + z1) / 2] as V3, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, xMax: x1, zMax: Math.max(-z0, z1) };
    };
    const rise = W.seamY - W.crotchY;
    const hip = section(W.seamY - rise * 0.45);
    const hipX = hip.xMax * 0.9, hipZ = hip.zMax * 0.9;
    const waistK = 0.74;
    body.hips = {
      bottom: W.crotchY + 1,
      top: W.topY + 6,
      zc: 0,
      at: (y) => {
        const t = Math.max(0, Math.min(1, (y - (W.seamY - rise * 0.35)) / Math.max(W.topY - (W.seamY - rise * 0.35), 1)));
        const k = 1 - (1 - waistK) * t * t * (3 - 2 * t);
        // Rounded toward the crotch: the rises curve in under the body, where the legs take over.
        const u = Math.max(0, Math.min(1, (y - W.crotchY) / (rise * 0.6)));
        const low = Math.sqrt(1 - (1 - u) * (1 - u));
        return [hipX * k * (0.8 + 0.2 * low), hipZ * k * (0.35 + 0.65 * low)];
      },
    };
    // Leg stations: top of the thigh, knee, ankle (clamped to the garment's length).
    const ys = [W.crotchY - 3, W.crotchY - 36, W.crotchY - 76].map((y) => Math.max(y, minY + 1));
    const radii = [8.6, 5.6, 4.0];
    const st = ys.map((y, k) => {
      const s = section(y);
      const r = Math.min(radii[k]!, 0.85 * Math.min(s.hx, s.hz));
      return { c: s.c, r };
    });
    // Thigh root up inside the pelvis so the crotch blends.
    body.leg.push({ a: [st[0]!.c[0] * 0.9, W.crotchY + 8, st[0]!.c[2]], b: st[0]!.c, ra: st[0]!.r, rb: st[0]!.r });
    for (let k = 0; k + 1 < st.length; k++) if (ys[k + 1]! < ys[k]! - 1) body.leg.push({ a: st[k]!.c, b: st[k + 1]!.c, ra: st[k]!.r, rb: st[k + 1]!.r });
    return body;
  }

  /** Fit a wearer to a built garment: HPS on the neckline corner, arms along the sleeves. */
  static fit(build: GarmentBuild, restArmDeg = 30, armsOnly = false): { body: HumanBody; startArmDeg: number } {
    const hps = build.anchors?.hps ?? [9, 70, 0];
    const scale = Math.max(0.85, Math.min(1.1, Math.abs(hps[0]) / 9.2));
    const W = armsOnly ? null : HumanBody.wearer;
    const k = HumanBody.wearerScale;
    const off = W ? bodyOffset(W, build.anchors, undefined, k) : null;
    const meshJoint: V3 | null = W && off ? [W.joint[0] * k + off[0], W.joint[1] * k + off[1], W.joint[2] * k + off[2]] : null;
    // A wide body (hoodie, oversized) hangs past a relaxed arm: lift the arms until the sleeve, around the
    // upper arm, clears the side of the body at elbow height.
    const c0 = build.debug?.armholeCentroid as V3 | undefined;
    if (c0 && !armsOnly) {
      let side = 0;
      for (const part of build.parts) {
        if (part.panelId !== 'front') continue;
        const P = part.positions;
        for (let i = 0; i < P.length; i += 3) if (P[i + 1]! < c0[1] - 4) side = Math.max(side, Math.abs(P[i]!));
      }
      const jx = meshJoint ? meshJoint[0] : 18 * 1.08 * scale;
      const r0 = W ? W.armR[0] * k : 5.8 * scale, ul = W ? W.upperLen * k : 31 * scale;
      const need = (Math.asin(Math.min(0.9, Math.max(0, (side + r0 - jx) / ul))) * 180) / Math.PI;
      restArmDeg = Math.min(38, Math.max(restArmDeg, need));
    }
    const body = new HumanBody(hps[1], scale, { armDeg: restArmDeg }, armsOnly);
    if (W && off) body.useWearer(W, off, k);
    const cuff = build.debug?.cuffCenter as V3 | undefined;
    // The arm fills the sleeve, never stretches it: each radius at most ~92 % of the sleeve tube there
    // (a roomy tee sleeve gets the full arm, a fitted hoodie sleeve and its rib cuff a slimmer one).
    const A0 = build.debug?.sleeveAxisStart as V3 | undefined;
    if (A0 && cuff && !armsOnly) {
      const D = sub(cuff, A0);
      const L = Math.hypot(...D);
      const tube = (t: number) => {
        let sum = 0, cnt = 0;
        for (const part of build.parts) {
          if (part.kind !== 'panel' || !part.panelId?.startsWith('sleeve')) continue;
          const P = part.positions;
          for (let i = 0; i < P.length; i += 3) {
            if (P[i]! <= 0) continue;
            const q: V3 = [P[i]! - A0[0], P[i + 1]! - A0[1], P[i + 2]! - A0[2]];
            const a = dot(q, D) / (L * L);
            if (Math.abs(a - t) > 0.04) continue;
            sum += Math.hypot(q[0] - D[0] * a, q[1] - D[1] * a, q[2] - D[2] * a);
            cnt++;
          }
        }
        return cnt > 8 ? sum / cnt : Infinity;
      };
      const k = 0.92 / (BULK * scale);
      const rUp = tube(0.3) * k, rMid = tube(0.55) * k;
      let rEnd = tube(0.92) * k;
      // A rib cuff (its own piece) is narrower than the sleeve: the wrist slips inside it.
      let cuffR = 0, cuffN = 0;
      for (const part of build.parts) {
        if (part.kind !== 'panel' || !part.panelId?.startsWith('cuff')) continue;
        const P = part.positions;
        for (let i = 0; i < P.length; i += 3) {
          if (P[i]! <= 0) continue;
          const q: V3 = [P[i]! - A0[0], P[i + 1]! - A0[1], P[i + 2]! - A0[2]];
          const a = dot(q, D) / (L * L);
          cuffR += Math.hypot(q[0] - D[0] * a, q[1] - D[1] * a, q[2] - D[2] * a);
          cuffN++;
        }
      }
      if (cuffN > 8) rEnd = Math.min(rEnd, ((cuffR / cuffN) * 0.78) / (BULK * scale));
      const R = body.armR;
      body.armR = [Math.min(R[0], rUp), Math.min(R[1], rMid), Math.min(R[2], rMid), Math.min(R[3], rEnd)];
    }
    if (cuff && Math.hypot(cuff[0] - body.joint[0], cuff[1] - body.joint[1]) > 36 * scale) {
      body.straightArm = true;
      // Long sleeve: the arm lies along the sleeve, aimed at the end of the cuff, and runs the full
      // length (to just inside the rib's edge). An arm off the sleeve's line, or ending at the wrist
      // seam, leaves the cuff hanging off its end and pulls it out of shape.
      const J = body.joint;
      let end: V3 = cuff, far = 0;
      const cuffPts: number[] = [];
      for (const part of build.parts) {
        if (part.kind !== 'panel' || !part.panelId?.startsWith('cuff')) continue;
        const P = part.positions;
        for (let i = 0; i < P.length; i += 3) if (P[i]! > 0) cuffPts.push(P[i]!, P[i + 1]!, P[i + 2]!);
      }
      if (cuffPts.length) {
        // Centre of the rib's far edge: the cuff points farthest from the shoulder.
        const d = (i: number) => Math.hypot(cuffPts[i]! - J[0], cuffPts[i + 1]! - J[1], cuffPts[i + 2]! - J[2]);
        for (let i = 0; i < cuffPts.length; i += 3) far = Math.max(far, d(i));
        let sx = 0, sy = 0, sz = 0, c = 0;
        for (let i = 0; i < cuffPts.length; i += 3)
          if (d(i) > far - 1.5) (sx += cuffPts[i]!), (sy += cuffPts[i + 1]!), (sz += cuffPts[i + 2]!), c++;
        if (c) end = [sx / c, sy / c, sz / c];
      }
      const v = sub(end, J);
      const len = Math.hypot(...v);
      restArmDeg = Math.max(12, Math.min(45, (Math.atan2(v[0], -v[1]) * 180) / Math.PI));
      const forward = (Math.atan2(v[2], Math.hypot(v[0], v[1])) * 180) / Math.PI;
      // A rib cuff grips the wrist, so the arm runs to just inside its edge. A plain turned hem (long-
      // sleeve tee) hangs past the wrist: an arm reaching the hem pushes it out and buckles the sleeve.
      const inset = cuffPts.length ? 1.2 : 6;
      body.foreLen = Math.max(W ? (W.foreLen * k) / scale : 27, Math.min(42, len / scale - body.upperLen - inset));
      body.setPose({ armDeg: restArmDeg, armForwardDeg: forward });
    }
    if (W) {
      // A model body's arms rest where the model holds them (it is shown as is).
      const D = W.armDir;
      restArmDeg = (Math.atan2(D[0], -D[1]) * 180) / Math.PI;
      body.setPose({ armDeg: restArmDeg, armForwardDeg: (Math.atan2(D[2], Math.hypot(D[0], D[1])) * 180) / Math.PI });
    }
    let start = restArmDeg;
    if (cuff) {
      const [jx, jy] = body.joint;
      start = (Math.atan2(cuff[0] - jx, Math.max(jy - cuff[1], 1)) * 180) / Math.PI;
      // The model's arm starts along the sleeve (above or below its own pose) and moves into its pose.
      start = W ? Math.max(5, Math.min(70, start)) : Math.max(restArmDeg, Math.min(70, start));
    }
    if (body.mesh) {
      body.setPose({ armDeg: start });
      body.startInside(build);
      body.setPose({ armDeg: restArmDeg });
    }
    return { body, startArmDeg: start };
  }

  /** Wear the model body: its joint, arm lengths and girths replace the average ones. */
  private useWearer(b: BakedBody, off: V3, k: number) {
    const s = this.scale;
    this.mesh = { b, k, off };
    this.joint = [b.joint[0] * k + off[0], b.joint[1] * k + off[1], b.joint[2] * k + off[2]];
    this.upperLen = (b.upperLen * k) / s;
    this.foreLen = (b.foreLen * k) / s;
    this.armR = b.armR.map((r) => (r * k) / (BULK * s)) as [number, number, number, number];
    this.setPose({});
  }

  /** Start the model body slim enough that the built garment begins outside it (it grows back in `advance`). */
  private startInside(build: GarmentBuild) {
    // Only the heights the garment starts inside shrink (a bust or chest into a top): the shoulders, which
    // hold a top up, keep their size so it cannot slip down while the body grows back.
    let y0 = Infinity, y1 = -Infinity;
    for (const part of build.parts) for (let i = 1; i < part.positions.length; i += 3) (y0 = Math.min(y0, part.positions[i]!)), (y1 = Math.max(y1, part.positions[i]!));
    const nb = Math.max(1, Math.ceil(y1 - y0) + 1);
    const need = new Float32Array(nb);
    let min = Infinity, armMin = Infinity;
    for (const part of build.parts) {
      const P = part.positions;
      for (let i = 0; i < P.length; i += 3) {
        const d = this.sdf(P[i]!, P[i + 1]!, P[i + 2]!, true);
        min = Math.min(min, d);
        const j = Math.round(P[i + 1]! - y0);
        need[j] = Math.max(need[j]!, Math.min(12, 0.9 - d));
        if (!this.noArms && /^(sleeve|cuff)/.test(part.panelId ?? '')) armMin = Math.min(armMin, this.armSdf(P[i]!, P[i + 1]!, P[i + 2]!));
      }
    }
    this.inflate0 = this.inflate = Math.max(0, Math.min(12, 0.9 - min));
    if (this.inflate0 > 0) {
      // Widened ±4 cm and softened, so the body grows smoothly between bands.
      const wide = need.map((_, j) => Math.max(...need.subarray(Math.max(0, j - 4), Math.min(nb, j + 5))));
      this.band = wide.map((_, j) => {
        let sum = 0, c = 0;
        for (let k = Math.max(0, j - 3); k <= Math.min(nb - 1, j + 3); k++) (sum += wide[k]!), c++;
        return sum / c;
      });
      this.bandY0 = y0;
    }
    this.armInflate0 = this.armInflate = Number.isFinite(armMin) ? Math.max(0, Math.min(2, 0.9 - armMin)) : 0;
  }

  /**
   * Tops on the model body: move the cloth (x, every particle) smoothly out of the body before the drape,
   * instead of growing a slimmed body back into it (which shoves the loose hem into crumples). The push is
   * radial from the body's axis, per height band and angle sector, smoothed so the cloth is not torn apart;
   * whatever is still inside (sleeves on the arms) falls back to the slim start. Returns whether it moved.
   */
  placeOutside(x: Float32Array, sleeve: Uint8Array): boolean {
    if (!this.mesh || this.noArms) return false;
    const n = x.length / 3;
    let y0 = Infinity, y1 = -Infinity;
    for (let p = 0; p < n; p++) (y0 = Math.min(y0, x[p * 3 + 1]!)), (y1 = Math.max(y1, x[p * 3 + 1]!));
    const NB = Math.max(1, Math.ceil(y1 - y0) + 1), NA = 36, M = 1.2;
    // Body axis (z) per band: the centre of the cloth there.
    const zs = new Float32Array(NB), zc = new Float32Array(NB);
    for (let p = 0; p < n; p++) if (!sleeve[p]) {
      const j = Math.round(x[p * 3 + 1]! - y0);
      (zs[j] = zs[j]! + x[p * 3 + 2]!), (zc[j] = zc[j]! + 1);
    }
    const axisZ = (j: number) => (zc[j]! ? zs[j]! / zc[j]! : 0);
    const inflate = this.inflate, inflate0 = this.inflate0;
    this.inflate = this.inflate0 = 0;
    let moved = false;
    for (let it = 0; it < 4; it++) {
      const push = new Float32Array(NB * NA);
      const cell = (p: number) => {
        const j = Math.round(x[p * 3 + 1]! - y0);
        const a = Math.floor(((Math.atan2(x[p * 3 + 2]! - axisZ(j), x[p * 3]!) + Math.PI) / (2 * Math.PI)) * NA) % NA;
        return j * NA + a;
      };
      let any = false;
      for (let p = 0; p < n; p++) {
        if (sleeve[p]) continue;
        const d = this.sdf(x[p * 3]!, x[p * 3 + 1]!, x[p * 3 + 2]!, true);
        if (d >= M) continue;
        const c = cell(p);
        push[c] = Math.max(push[c]!, Math.min(10, M - d));
        any = true;
      }
      if (!any) break;
      // Spread (max) then soften across neighbouring sectors and bands.
      const sm = new Float32Array(NB * NA);
      for (let j = 0; j < NB; j++)
        for (let a = 0; a < NA; a++) {
          let mx = 0, s = 0, c = 0;
          for (let dj = -3; dj <= 3; dj++)
            for (let da = -2; da <= 2; da++) {
              const jj = j + dj;
              if (jj < 0 || jj >= NB) continue;
              const v = push[jj * NA + ((a + da + NA) % NA)]!;
              if (Math.abs(dj) <= 1 && Math.abs(da) <= 1) mx = Math.max(mx, v);
              (s += v), c++;
            }
          sm[j * NA + a] = Math.max(mx, s / c);
        }
      for (let p = 0; p < n; p++) {
        const s = sm[cell(p)]!;
        if (s <= 0) continue;
        const j = Math.round(x[p * 3 + 1]! - y0);
        const dx = x[p * 3]!, dz = x[p * 3 + 2]! - axisZ(j), r = Math.hypot(dx, dz) || 1;
        x[p * 3] = dx + (dx / r) * s;
        x[p * 3 + 2] = x[p * 3 + 2]! + (dz / r) * s;
        moved = true;
      }
    }
    if (!moved) {
      this.inflate = inflate;
      this.inflate0 = inflate0;
      return false;
    }
    // The slim start now only covers what is still inside.
    const pts: number[] = [], sl: number[] = [];
    for (let p = 0; p < n; p++) (sleeve[p] ? sl : pts).push(x[p * 3]!, x[p * 3 + 1]!, x[p * 3 + 2]!);
    this.startInside({ parts: [{ positions: pts }, { positions: sl, panelId: 'sleeve' }] } as unknown as GarmentBuild);
    return true;
  }

  /** Simulation time (s): the model body grows from its slim start to full size. */
  advance(time: number) {
    if (!this.inflate0 && !this.armInflate0) return;
    const u = Math.min(1, time / this.growSeconds);
    const g = 1 - u * u * (3 - 2 * u);
    this.inflate = this.inflate0 * g;
    this.armInflate = this.armInflate0 * g;
    if (u >= 1) this.inflate0 = this.armInflate0 = 0;
  }

  /** The model's own arm (x mirrored), turned about the shoulder joint into the current pose. */
  private armSdf(x: number, y: number, z: number): number {
    const m = this.mesh!;
    const { off: o, k } = m;
    const R = this.armRot[x >= 0 ? 0 : 1], J = m.b.joint;
    const px = Math.abs(x) / k - J[0], py = (y - o[1]) / k - J[1], pz = (z - o[2]) / k - J[2];
    return k * sampleArm(m.b, J[0] + R[0]! * px + R[1]! * py + R[2]! * pz, J[1] + R[3]! * px + R[4]! * py + R[5]! * pz, J[2] + R[6]! * px + R[7]! * py + R[8]! * pz);
  }

  setPose(p: Partial<HumanPose>) {
    this.pose = { ...this.pose, ...p };
    const A = this.armSegments(this.pose.armForwardDeg + this.walkState.arm);
    const B = this.armSegments(this.pose.armForwardDeg - this.walkState.arm);
    this.upper = A.upper;
    this.fore = A.fore;
    this.upperB = B.upper;
    this.foreB = B.fore;
    if (this.mesh) {
      // Rotation taking the current upper-arm direction back to the model's (Rodrigues; the transpose of
      // the one turning the model's arm into the pose).
      const D = this.mesh.b.armDir;
      this.armRot = [A.upper, B.upper].map((u) => {
        const v = sub(u.b, u.a);
        const l = Math.hypot(...v);
        const a: V3 = [v[0] / l, v[1] / l, v[2] / l];
        // Axis a × D, angle between them: rotates a onto D.
        const k: V3 = [a[1] * D[2] - a[2] * D[1], a[2] * D[0] - a[0] * D[2], a[0] * D[1] - a[1] * D[0]];
        const sn = Math.hypot(...k), c = dot(a, D);
        if (sn < 1e-9) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
        const [x, y, z] = [k[0] / sn, k[1] / sn, k[2] / sn];
        const t = 1 - c;
        return [t * x * x + c, t * x * y - sn * z, t * x * z + sn * y, t * x * y + sn * z, t * y * y + c, t * y * z - sn * x, t * x * z - sn * y, t * y * z + sn * x, t * z * z + c];
      }) as [number[], number[]];
    }
  }

  /**
   * Walking pose: arms swing in opposition (`armDeg` forward on one side, back on the other), legs
   * stride (`legDeg`, opposite to the arm on the same side) and the body bobs by `bob` cm.
   */
  /** Current walking pose and its pivots (shoulder joint; hip joint for bottoms). */
  get walk() {
    return { ...this.walkState, shoulder: this.joint, hip: this.hips ? (this.leg[0]?.a ?? null) : null };
  }

  setWalk(armDeg: number, legDeg: number, bob: number, sway = 0) {
    this.walkState = { arm: armDeg, leg: legDeg, bob, sway };
    if (!this.hips) this.setPose({});
    else {
      const swing = (deg: number) => {
        const t = (deg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
        // About the hip joint (top of the thigh), in the y–z plane: forward is +z.
        const P = this.leg[0]?.a ?? [0, 0, 0];
        const rot = (q: V3): V3 => {
          const dy = q[1] - P[1], dz = q[2] - P[2];
          return [q[0], P[1] + dy * c - dz * sn, P[2] + dy * sn + dz * c];
        };
        return this.leg.map((g) => ({ ...g, a: rot(g.a), b: rot(g.b) }));
      };
      this.legA = swing(-legDeg);
      this.legB = swing(legDeg);
    }
  }

  private armSegments(forwardDeg: number) {
    const s = this.scale;
    const a = (this.pose.armDeg * Math.PI) / 180;
    const f = (forwardDeg * Math.PI) / 180;
    const dir: V3 = [Math.sin(a) * Math.cos(f), -Math.cos(a) * Math.cos(f), Math.sin(f)];
    const J = this.joint;
    const ul = this.upperLen * s;
    const elbow: V3 = [J[0] + dir[0] * ul, J[1] + dir[1] * ul, J[2] + dir[2] * ul];
    // Forearm: slightly flexed forward and back toward the hip.
    // Long sleeves are built straight: a bent forearm would push out through the sleeve wall.
    const fa = this.straightArm ? a : a * 0.6;
    const fdir: V3 = this.straightArm ? dir : [Math.sin(fa) * 0.96, -Math.cos(fa) * 0.96, 0.26 + Math.sin(f) * 0.9];
    const fl = this.foreLen * s;
    return { upper: { a: J, b: elbow }, fore: { a: elbow, b: [elbow[0] + fdir[0] * fl, elbow[1] + fdir[1] * fl, elbow[2] + fdir[2] * fl] as V3 } };
  }

  /**
   * Hanger arms: nearest paddle capsule and its normal straight from the closest axis point (one pass;
   * no finite-difference gradient — this runs for every sleeve particle on every substep).
   */
  private resolvePaddle(p: Float32Array, i: number, thick: number, n: Float32Array | number[]): boolean {
    const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
    const sg = x < 0 ? -1 : 1, ax = Math.abs(x);
    const B = this.paddleBounds();
    let best = Infinity, cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < this.paddle.length; k++) {
      const o = k * 6;
      const ex = Math.max(B[o]! - ax, 0, ax - B[o + 3]!), ey = Math.max(B[o + 1]! - y, 0, y - B[o + 4]!), ez = Math.max(B[o + 2]! - z, 0, z - B[o + 5]!);
      const lim = Math.max(best, thick);
      if (best < Infinity && ex * ex + ey * ey + ez * ez >= lim * lim) continue;
      const c = this.paddle[k]!;
      const bx = c.b[0] - c.a[0], by = c.b[1] - c.a[1], bz = c.b[2] - c.a[2];
      const px = ax - c.a[0], py = y - c.a[1], pz = z - c.a[2];
      const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
      const qx = px - bx * t, qy = py - by * t, qz = pz - bz * t;
      const len = Math.hypot(qx, qy, qz);
      const d = len - (c.ra + (c.rb - c.ra) * t);
      if (d < best && len > 1e-6) (best = d), (cx = qx / len), (cy = qy / len), (cz = qz / len);
    }
    if (best >= thick) return false;
    const push = thick - best;
    p[i] = x + sg * cx * push;
    p[i + 1] = y + cy * push;
    p[i + 2] = z + cz * push;
    n[0] = sg * cx;
    n[1] = cy;
    n[2] = cz;
    return true;
  }

  private paddleBounds(): Float32Array {
    let B = this.paddleBox;
    if (B) return B;
    B = new Float32Array(this.paddle.length * 6);
    this.paddle.forEach((c, k) => {
      const r = Math.max(c.ra, c.rb);
      for (let i = 0; i < 3; i++) {
        B![k * 6 + i] = Math.min(c.a[i]!, c.b[i]!) - r;
        B![k * 6 + 3 + i] = Math.max(c.a[i]!, c.b[i]!) + r;
      }
    });
    return (this.paddleBox = B);
  }

  /** Signed distance (cm) from a point to the skin. */
  sdf(x: number, y: number, z: number, torsoOnly = false): number {
    const s = this.scale;
    y -= this.walkState.bob;
    x -= this.walkState.sway;
    if (this.hips) {
      const ax = Math.abs(x);
      const h = this.hips;
      const [rx, rz] = h.at(y);
      const qx = ax / rx, qz = (z - h.zc) / rz;
      const k0 = Math.hypot(qx, qz), k1 = Math.hypot(qx / rx, qz / rz);
      const dxz = k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, rz);
      let d = Math.max(dxz, h.bottom - y, y - h.top);
      const legs = this.walkState.leg === 0 ? this.leg : x >= 0 ? this.legA : this.legB;
      for (const c of legs) d = smin(d, sdTaper(ax, y, z, c.a, c.b, c.ra, c.rb), 3);
      return d;
    }
    if (this.mesh) {
      const ax = Math.abs(x), { off: o, k } = this.mesh;
      let t = k * sampleBody(this.mesh.b, ax / k, (y - o[1]) / k, (z - o[2]) / k);
      if (this.inflate > 0) {
        const B = this.band;
        const j = Math.round(y - this.bandY0);
        t += B ? ((j >= 0 && j < B.length ? B[j]! : 0) * this.inflate) / this.inflate0 : this.inflate;
      }
      if (this.noArms) {
        // Bottoms: a thin gap between the thighs under the crotch for the inner legs of the garment (on
        // a body whose thighs touch, cloth squeezed between them would be pushed both ways at once).
        const below = this.mesh.b.crotchY * k + o[1] - y;
        if (below > 0) t = Math.max(t, Math.min(1.3, below * 0.4) - ax);
        return t;
      }
      if (torsoOnly) return t;
      return Math.min(t, this.armSdf(x, y, z) + this.armInflate);
    }
    if (torsoOnly && !this.armsOnly) return this.torsoCached(Math.abs(x), y, z);
    const ax = Math.abs(x);
    // Arms (garment space; mirrored).
    const upper = x >= 0 ? this.upper : this.upperB, fore = x >= 0 ? this.fore : this.foreB;
    if (this.armsOnly) {
      // Hanger: a flat paddle (row of thin capsules across the sleeve) holds the sleeve out and flat, the
      // way a hung shirt's sleeve lies: front and back layers close together, spread to full width.
      // Cheap rejection: a capsule's bounding box is a lower bound on its distance (most cloth points
      // are far from most capsules, and this runs several times per particle per substep).
      const B = this.paddleBounds();
      let d = Infinity;
      for (let k = 0; k < this.paddle.length; k++) {
        const o = k * 6;
        const ex = Math.max(B[o]! - ax, 0, ax - B[o + 3]!), ey = Math.max(B[o + 1]! - y, 0, y - B[o + 4]!), ez = Math.max(B[o + 2]! - z, 0, z - B[o + 5]!);
        if (ex * ex + ey * ey + ez * ez >= d * d) continue;
        const c = this.paddle[k]!;
        d = Math.min(d, sdTaper(ax, y, z, c.a, c.b, c.ra, c.rb));
      }
      return d;
    }
    const r = BULK * s;
    const arm = Math.min(sdTaper(ax, y, z, upper.a, upper.b, this.armR[0] * r, this.armR[1] * r), sdTaper(ax, y, z, fore.a, fore.b, this.armR[2] * r, this.armR[3] * r));
    return smin(this.torsoCached(ax, y, z), arm, 2.5 * s);
  }

  // Torso distance is static: sampled once on a 1 cm grid (|x| ≥ 0 only) and interpolated.
  private grid: Float32Array | null = null;
  private static readonly G = { nx: 46, ny: 126, nz: 56, yTop: 18, z0: -28 };

  private torsoCached(ax: number, y: number, z: number): number {
    const G = HumanBody.G;
    const gx = ax, gy = this.y0 + G.yTop - y, gz = z - G.z0;
    if (gy < 0 || gz < 0 || gx >= G.nx - 1 || gy >= G.ny - 1 || gz >= G.nz - 1) return this.torso(ax, y, z);
    if (!this.grid) {
      const g = new Float32Array(G.nx * G.ny * G.nz);
      for (let k = 0; k < G.nz; k++)
        for (let j = 0; j < G.ny; j++)
          for (let i = 0; i < G.nx; i++) g[(k * G.ny + j) * G.nx + i] = this.torso(i, this.y0 + G.yTop - j, G.z0 + k);
      this.grid = g;
    }
    const g = this.grid;
    const i = Math.floor(gx), j = Math.floor(gy), k = Math.floor(gz);
    const fx = gx - i, fy = gy - j, fz = gz - k;
    const o = (k * G.ny + j) * G.nx + i;
    const sy = G.nx, sz = G.nx * G.ny;
    const c00 = g[o]! + (g[o + 1]! - g[o]!) * fx;
    const c10 = g[o + sy]! + (g[o + sy + 1]! - g[o + sy]!) * fx;
    const c01 = g[o + sz]! + (g[o + sz + 1]! - g[o + sz]!) * fx;
    const c11 = g[o + sz + sy]! + (g[o + sz + sy + 1]! - g[o + sz + sy]!) * fx;
    const c0 = c00 + (c10 - c00) * fy, c1 = c01 + (c11 - c01) * fy;
    return c0 + (c1 - c0) * fz;
  }

  /** Torso, neck and shoulders (analytic). */
  private torso(ax: number, y: number, z: number): number {
    const s = this.scale;
    const ly = (y - this.y0) / s, lx = ax / s, lz = z / s;
    // Torso and shoulders are widened/deepened by BULK (the neck keeps its size).
    const bx = lx / BULK, bz = lz / BULK;
    // Torso: athletic V taper — broad upper chest and lats → narrow waist → hips, blended.
    let d = sdEllipsoid(bx, ly + 13.5, bz - 0.3, 16.4, 9, 10.4);
    d = smin(d, sdEllipsoid(bx, ly + 24, bz - 0.8, 17.4, 12, 11.6), 5);
    d = smin(d, sdEllipsoid(bx, ly + 43, bz, 13.4, 14, 9.8), 6);
    d = smin(d, sdEllipsoid(bx, ly + 61, bz + 0.5, 15.4, 14, 10.8), 6);
    d = smin(d, sdEllipsoid(bx, ly + 80, bz + 0.5, 16, 14, 10.6), 5);
    // Neck and trapezius slope (≈ 20°) into the deltoid.
    d = smin(d, sdTaper(lx, ly, lz, [0, -8, 2.2], [0, 12, 2.8], 5.0, 4.7), 3);
    // Square, built shoulders: fuller trapezius and a rounder deltoid cap set further out.
    d = smin(d, sdTaper(bx, ly, bz, [4.5, -4.6, -1.8], [16.2, -8.2, -1.0], 4.6, 4.4), 3.5);
    d = smin(d, sdEllipsoid(bx - 18.8, ly + 10.2, bz + 0.3, 5.9, 5.9, 6.1), 3);
    // Head (holds a hood up).
    d = smin(d, sdEllipsoid(lx, ly - 18, lz - 1.5, 8.6, 11, 9.8), 3);
    return d * s;
  }

  /**
   * Push a point out of the body to `thick` cm above the skin. Returns the outward normal of the
   * contact (written to `n`) or false when there was no contact.
   */
  resolve(p: Float32Array, i: number, thick: number, n: Float32Array | number[], torsoOnly = false): boolean {
    const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
    if (this.armsOnly && !this.hips) return this.resolvePaddle(p, i, thick, n);
    const d = this.sdf(x, y, z, torsoOnly);
    if (d >= thick) return false;
    const e = 0.15;
    let gx = this.sdf(x + e, y, z, torsoOnly) - this.sdf(x - e, y, z, torsoOnly);
    let gy = this.sdf(x, y + e, z, torsoOnly) - this.sdf(x, y - e, z, torsoOnly);
    let gz = this.sdf(x, y, z + e, torsoOnly) - this.sdf(x, y, z - e, torsoOnly);
    const gl = Math.hypot(gx, gy, gz);
    if (gl < 1e-9) return false;
    gx /= gl;
    gy /= gl;
    gz /= gl;
    const push = thick - d;
    p[i] = x + gx * push;
    p[i + 1] = y + gy * push;
    p[i + 2] = z + gz * push;
    n[0] = gx;
    n[1] = gy;
    n[2] = gz;
    return true;
  }
}
