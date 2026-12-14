import {
  SuperellipseSection,
  buildGrid,
  computeNormals,
  sweepTube,
  smoothstep,
  valueNoise1D,
  v3,
  clamp,
  lerp,
  type Vec3,
} from '@loomcad/geometry-engine';
import {
  PLACKET,
  collarSplit,
  hoodShape,
  hoodieRib,
  hoodiePatternPieces,
  hoodieShellMeasurements,
  placketLength,
  pocketShape,
  teeUsesPieces,
  tshirtBodyShape,
  tshirtPatternPieces,
  tshirtSleeveShape,
  type PatternPiece,
  type TopStyle,
  type TshirtBodyShape,
} from '@loomcad/pattern-engine';
import type { AtlasIsland, DesignZone, MeasurementValues, UvAtlas } from '@loomcad/shared-types';
import type { GarmentBuild, GarmentMeshPart, PanelInfo } from './types';

const ATLAS_MARGIN = 2;

/**
 * How the garment is presented. Both forms are built from the same pattern (identical UVs and print
 * coordinates); they differ in body cross-section, sleeve hang and drape.
 * - `ghost`: filled "invisible mannequin" volume, sleeves out at ~42 deg.
 * - `hanger`: flatter body hanging from the shoulders, sleeves drooping, deeper hanging folds.
 */
export type GarmentForm = 'ghost' | 'hanger';

interface FormSpec {
  section: SuperellipseSection;
  sleeveDropDeg: number;
  /** Forward (z) tilt of the sleeve axis. */
  sleeveForward: number;
  /** Cuff cross-section flattening (minor/major radius). */
  cuffAspect: number;
  foldScale: number;
  /** Diagonal drag folds from the shoulders toward the centre (fabric sagging between hanger tips). */
  dragFolds: number;
  /** Shoulder roll-over radius as a fraction of the chest half-depth (smaller = squarer shoulders). */
  roundK: number;
  /** Front-to-back depth relative to the chest: at the shoulder line and at the hem (side profile). */
  depthTop: number;
  depthHem: number;
  /** How far the sleeve underside bows away from the body (fraction of the cuff radius). */
  underarmBow: number;
}

const FORMS: Record<GarmentForm, FormSpec> = {
  // Worn by an invisible body: wide, shallow torso (≈2:1), squarer shoulders, chest fuller than the hanging hem.
  // Side profile matches a worn tee: full depth from shoulder to hem (no capsule taper), sleeves hanging
  // ~60° and tilted slightly forward so they read as tubes, not holes, from the side.
  ghost: { section: new SuperellipseSection(0.58, 2.25), sleeveDropDeg: 64, sleeveForward: 0.16, cuffAspect: 1, foldScale: 1, dragFolds: 0, roundK: 0.78, depthTop: 0.9, depthHem: 1, underarmBow: 0.5 },
  // On a hanger: rounded, filled shoulders over a contoured hanger (depth ∝ chest, so it follows the size),
  // sleeves as open tubes, the body flattening toward the hem.
  hanger: { section: new SuperellipseSection(0.34, 2.6), sleeveDropDeg: 71, sleeveForward: 0.06, cuffAspect: 0.62, foldScale: 1.4, dragFolds: 1, roundK: 0.58, depthTop: 0.78, depthHem: 0.72, underarmBow: 0 },
};

export interface TshirtBuildOptions {
  /** Grid resolution multiplier (1 = default). */
  resolution?: number;
  /** Adds procedural hanging folds (continuous across seams). */
  drapeFolds?: boolean;
  form?: GarmentForm;
  /** Fold depth multiplier from the fabric (1 = mid-weight cotton jersey; fluid fabrics fold more). */
  foldAmount?: number;
  /** Shape controls that act on the 3D geometry (not the flat pattern). */
  shape?: GarmentShapeOptions;
  /**
   * Which top: crew-neck T-shirt (default), pullover hoodie (hood, pocket, rib cuffs and waistband) or
   * crew sweatshirt (rib neckband, cuffs and waistband).
   */
  kind?: 'tshirt' | 'hoodie' | 'sweatshirt';
  /** Construction details: sleeveless, collar, centre-front placket / closure, no pocket. */
  style?: TopStyle;
}

export interface GarmentShapeOptions {
  /** Sleeve angle below horizontal (deg). Omit for automatic (steeper for dropped shoulders). */
  sleeveAngle?: number | null;
  /** How far the shoulder corner bends down over the arm (cm). Omit for automatic. */
  shoulderDrop?: number | null;
  /** Fold depth multiplier on top of the fabric's (1 = as the fabric dictates). */
  drapeIntensity?: number;
  /** Fabric bending stiffness 0..1 (fuller, rounder sleeves and softer folds when stiff). */
  stiffness?: number;
  /** Fabric thickness (mm): rib, hem and cuff edges. */
  thicknessMm?: number;
}

/** Values actually used for the automatic shape controls (shown as slider defaults). */
export interface GarmentShapeResolved {
  sleeveAngle: number;
  shoulderDrop: number;
}

/** Ramanujan ellipse perimeter for radii (1, k). */
function unitEllipsePerimeter(k: number) {
  return Math.PI * (3 * (1 + k) - Math.sqrt((3 + k) * (1 + 3 * k)));
}

export function buildTshirt(m: MeasurementValues, opts: TshirtBuildOptions = {}): GarmentBuild {
  // Rib-trimmed tops (hoodie, crew sweatshirt): T-shirt-shaped body and sleeves ending above the waistband
  // and cuffs. Only the hoodie has the hood and pocket; the sweatshirt has a rib neckband instead.
  const hoodie = opts.kind === 'hoodie' || opts.kind === 'sweatshirt';
  const hooded = opts.kind === 'hoodie';
  // Style details (sleeveless, collar, placket, no pocket): each is a pattern piece of its own.
  const style: TopStyle = opts.style ?? {};
  const sleeved = style.sleeves !== false;
  const pocketed = hooded && style.pocket !== false;
  const mo = m;
  if (hoodie) m = hoodieShellMeasurements(m);
  // Pieces-based atlas and panels for every top except the plain T-shirt (classic trim-island layout).
  const hoodiePieces = hoodie ? hoodiePatternPieces(mo, { ...style, hood: hooded }) : teeUsesPieces(style) ? tshirtPatternPieces(m, style) : null;
  const res = opts.resolution ?? 1;
  const folds = opts.drapeFolds ?? true;
  const form = FORMS[opts.form ?? 'ghost'];
  const shape = opts.shape ?? {};
  const drapeK = clamp(shape.drapeIntensity ?? 1, 0, 3);
  const stiff = clamp(shape.stiffness ?? 0.3, 0, 1);
  const thick = clamp(shape.thicknessMm ?? 0.8, 0.2, 4);
  // Stiff fabric resists folding; fluid fabric folds more.
  const foldK = form.foldScale * (opts.foldAmount ?? 1) * drapeK * (1.12 - 0.4 * stiff);
  const dragK = form.dragFolds * (opts.foldAmount ?? 1) * drapeK;
  const SECTION = form.section;
  const neckDepth = m.neckDepth ?? 9;
  const body = tshirtBodyShape(m);
  const sleeve = tshirtSleeveShape(m);
  const atlas = hoodiePieces ? atlasFromPieces(hoodiePieces) : layoutAtlas(body, sleeve);
  const island = (id: string) => atlas.islands.find((i) => i.panelId === id)!;
  const toUv = (isl: AtlasIsland, x: number, y: number): [number, number] => [
    (isl.left + isl.originX + x) / atlas.sizeCm,
    1 - (isl.top + y) / atlas.sizeCm,
  ];

  // Dropped shoulder: the part of the shoulder beyond the natural shoulder point bends down over the arm.
  const naturalShoulder = Math.min(body.shoulderHalf, (m.chestWidth ?? 52) * 0.43);
  const dropSpan = Math.max(body.shoulderHalf - naturalShoulder, 0);
  // Hung: the shoulder rounds down over the hanger end into the falling sleeve (one smooth curve).
  const autoShoulderDrop = round1(opts.form === 'hanger' ? clamp(1.3 * dropSpan + 1.6, 1.6, 9) : clamp(0.9 * dropSpan + 0.6, 0.6, 8));
  // On a hanger the part past the hanger end falls over it even more than when worn.
  const shoulderBend = clamp(shape.shoulderDrop ?? (autoShoulderDrop), 0, 15);
  // Worn form: depth grows fastest just below the shoulder roll and eases into the chest (one convex curve, no bump).
  const easeOutProfile = opts.form !== 'hanger';
  const chestA = SECTION.semiAxisForHalfPerimeter(2 * body.chestHalf);
  const roundR = chestA * SECTION.aspect * form.roundK;
  /** Arc (cm) between the side line and the front/back armhole edge at mid armhole (worn). Small: the
   * armhole seam of a worn tee sits near the side of the silhouette, not deep on the front. */
  const armGap = Math.min(body.chestHalf * 0.15, (m.armholeDepth ?? 24) * 0.2);
  // Worn V taper: below the chest the same girth wraps a narrowing waist — rounder, so narrower from the
  // front (the pattern is unchanged). Loose hoodies keep most of their boxy hang.
  const vTaper = opts.form === 'hanger' ? 0 : hoodie ? 0.35 : 1;
  const WAIST_SECTION = new SuperellipseSection(Math.min(0.95, SECTION.aspect + 0.28 * vTaper), SECTION.exponent);
  const waistY = body.chestY + (body.length - body.chestY) * 0.55;
  const hemFlare = opts.form === 'hanger' ? 0 : 0.07 - 0.045 * vTaper;
  const topHeight = body.length; // 3D height of the HPS line before rounding (hem ends up near y ≈ R(π/2-1))

  /**
   * Outward displacement (cm) of the hanging drape at angle th around the body and pattern point (x, y).
   * Zero along the neckline and armholes, where the rib and sleeves attach to unfolded edges.
   */
  const foldField = (th: number, x: number, y: number): number => {
    const L = body.length;
    const top = body.topY(clamp(x, -body.shoulderHalf, body.shoulderHalf), 'front');
    const topMask = smoothstep(top + 1, top + 6, y);
    const armMask = y > body.armholeY + 2 ? 1 : 1 - smoothstep(0.6, 0.86, Math.abs(x) / Math.max(body.halfExtent(y), 1e-6));
    // Long vertical hanging folds, growing toward the hem and drifting slightly diagonal.
    const vAmp = foldK * (0.5 * Math.pow(smoothstep(body.chestY - 4, L, y), 0.85) + 0.1 * smoothstep(body.armholeY - 3, body.chestY + 3, y) + hemFlare * 6 * Math.pow(smoothstep(body.waistY, L, y), 1.6));
    const mod = 0.72 + 0.28 * Math.sin(3 * th + 0.07 * y + 0.6);
    const vertical =
      vAmp * mod * (0.55 * Math.sin(5 * th + 0.9 * Math.sin(0.045 * y + 1.3)) + 0.33 * Math.sin(9 * th - 0.05 * y + 2.1) + 0.16 * Math.sin(15 * th + 0.11 * y + 0.4));
    // Drag folds: fabric sags between the shoulder points, forming soft diagonals below the neckline.
    let drag = 0;
    if (dragK > 0) {
      const u = Math.abs(x) / Math.max(body.shoulderHalf, 1e-6);
      const band = smoothstep(neckDepth * 0.6, neckDepth + 5, y) * (1 - smoothstep(body.chestY - 2, body.chestY + 10, y));
      drag = dragK * 0.42 * band * Math.sin(u * 7.5 + y * 0.32 + 0.8) * (1 - smoothstep(0.55, 0.95, u));
    }
    // Hem: gentle wave so the bottom edge isn't ruler-straight.
    const hemWave = 0.35 * foldK * smoothstep(L - 7, L, y) * Math.sin(7 * th + 1.7);
    return (vertical + drag + hemWave) * topMask * armMask;
  };

  /** Map a body-panel pattern point to 3D (cm). Back panels mirror X and Z. */
  const bodyPoint = (side: 'front' | 'back', x: number, y: number, withFolds = folds): Vec3 => {
    const Q = body.sectionHalfWidth(y);
    const a = SECTION.semiAxisForHalfPerimeter(2 * Q);
    // Worn: the armhole is an open oval on the side of the body (the sleeve wraps the arm), not a slit
    // along the side line. Pull the outer part of the panel forward/back by an arc gap g(y).
    let xa = x;
    // (On a hanger too, a little less: a slit armhole pinches the sleeve to a cone at the shoulder.)
    if (y < body.armholeY) {
      const t = clamp((y - body.shoulderDrop) / Math.max(body.armholeY - body.shoulderDrop, 1), 0, 1);
      const g = armGap * (opts.form === 'hanger' ? 0.75 : 1) * Math.pow(Math.sin(Math.PI * t), 0.55);
      const he = Math.max(body.halfExtent(y), 1e-6);
      const x0 = 0.45 * Q;
      const ax = Math.abs(x);
      if (ax > x0 && g > 0) xa = Math.sign(x) * (x0 + ((ax - x0) * (Math.min(he, Q) - g - x0)) / Math.max(he - x0, 1e-6));
    }
    let sp = SECTION.pointAtArc(a, xa);
    const tv = vTaper > 0 ? smoothstep(body.chestY - 2, waistY, y) * (1 - 0.25 * smoothstep(waistY, body.length, y)) : 0;
    if (tv > 0) {
      const w = WAIST_SECTION.pointAtArc(WAIST_SECTION.semiAxisForHalfPerimeter(2 * Q), xa);
      const nx = sp.nx + (w.nx - sp.nx) * tv, nz = sp.nz + (w.nz - sp.nz) * tv, nl = Math.hypot(nx, nz) || 1;
      sp = { x: sp.x + (w.x - sp.x) * tv, z: sp.z + (w.z - sp.z) * tv, nx: nx / nl, nz: nz / nl };
    }
    const d = Math.max(0, y - body.shoulderLineY(x));
    const quarter = (roundR * Math.PI) / 2;
    let zf: number;
    let h: number;
    const top = topHeight - body.shoulderLineY(x);
    if (d < quarter) {
      const psi = d / roundR;
      zf = Math.sin(psi);
      h = top - roundR * (1 - Math.cos(psi));
    } else {
      zf = 1;
      h = top - roundR - (d - quarter);
    }
    if (shoulderBend > 0) {
      // Quadratic fall-off past the natural shoulder, fading out toward the underarm.
      const u = clamp((Math.abs(x) - naturalShoulder) / Math.max(body.shoulderHalf - naturalShoulder + 2, 2), 0, 1);
      const fade = 1 - smoothstep(0, Math.max(body.armholeY - body.shoulderLineY(x), 4) * 1.4, d);
      h -= shoulderBend * u * u * fade;
    }
    let X = sp.x;
    // Side profile: shallow over the shoulders, fullest at the chest, flatter where the fabric hangs.
    const chestD = Math.max(body.chestY - body.shoulderLineY(x), 1);
    const depthK =
      d < chestD
        ? form.depthTop + (1 - form.depthTop) * (easeOutProfile ? 1 - Math.pow(1 - clamp(d / (chestD + 4), 0, 1), 2.2) : smoothstep(0, chestD, d))
        : 1 + (form.depthHem - 1) * smoothstep(chestD, body.length - body.shoulderLineY(x), d);
    const flare = 1 + hemFlare * Math.pow(smoothstep(body.chestY, body.length, y), 1.4);
    X *= flare;
    let Z = sp.z * zf * depthK * flare;
    if (withFolds) {
      // Folds are a function of the 3D position (angle around the body + pattern height), so coincident
      // points on the front and back side seams get identical displacement and the seams stay closed.
      const th = Math.atan2(side === 'front' ? X : -X, side === 'front' ? Z : -Z);
      const fold = foldField(th, x, y);
      X += sp.nx * fold;
      Z += sp.nz * fold * zf;
    }
    return side === 'front' ? [X, h, Z] : [-X, h, -Z];
  };

  const parts: GarmentMeshPart[] = [];

  // ───────── sleeves ─────────
  // Body rows (top → hem), denser near the top. Row `ra` lies exactly on the underarm at the side edge,
  // so the armhole edge is made of body vertices and the sleeve cap is sewn onto exactly those points.
  const rows = Math.round(70 * res);
  const ttArm = (body.armholeY - body.shoulderDrop) / Math.max(body.length - body.shoulderDrop, 1e-6);
  const ra = clamp(Math.round(((-0.65 + Math.sqrt(0.4225 + 1.4 * ttArm)) / 0.7) * (rows - 1)), 4, rows - 4);
  const rowTT = (j: number) => {
    if (j <= ra) {
      const u = j / ra;
      return ttArm * (0.35 * u * u + 0.65 * u);
    }
    return ttArm + (1 - ttArm) * ((j - ra) / (rows - 1 - ra));
  };
  const rowY = (yTop: number, j: number) => yTop + (body.length - yTop) * rowTT(j);
  const edgeY = (j: number) => rowY(body.topY(body.shoulderHalf, 'front'), j);
  const frontEdge: Vec3[] = [], backEdge: Vec3[] = [];
  for (let j = 0; j <= ra; j++) {
    const y = edgeY(j);
    frontEdge.push(bodyPoint('front', body.halfExtent(y), y));
    backEdge.push(bodyPoint('back', -body.halfExtent(y), y));
  }
  // c: 0 (underarm, front) → shoulder → 1 (underarm, back); parameterised by arc length.
  const armLoop: Vec3[] = [...frontEdge.reverse(), ...backEdge.slice(1)];
  const armC: number[] = [0];
  for (let i = 1; i < armLoop.length; i++) armC.push(armC[i - 1]! + v3.dist(armLoop[i]!, armLoop[i - 1]!));
  const armLen = armC[armC.length - 1]!;
  for (let i = 0; i < armC.length; i++) armC[i] = armC[i]! / armLen;
  const loopAt = (c: number): Vec3 => {
    const t = clamp(c, 0, 1);
    let i = 0;
    while (i < armLoop.length - 2 && armC[i + 1]! < t) i++;
    const f = (t - armC[i]!) / Math.max(armC[i + 1]! - armC[i]!, 1e-9);
    return f <= 0 ? armLoop[i]! : f >= 1 ? armLoop[i + 1]! : v3.lerp(armLoop[i]!, armLoop[i + 1]!, f);
  };
  const c0 = v3.scale(armLoop.reduce((acc, p) => v3.add(acc, p), [0, 0, 0] as Vec3), 1 / armLoop.length);
  // Dropped shoulders (shoulder seam past the natural shoulder) let the sleeve hang closer to the body.
  const shoulderDrop = Math.max(0, (m.shoulderWidth ?? 45) / 2 - (m.chestWidth ?? 52) * 0.43);
  // Dropped shoulders let the sleeve hang almost straight down (oversized tees: ~80 deg).
  // Worn hoodie: the long sleeve is built along the (raised) arm, so the arm does not swing it out and
  // crumple the underarm; on a hanger it hangs.
  const autoAngle = hoodie || sleeve.length > 40 ? (opts.form === 'hanger' ? 72 : 61) : Math.round(Math.min(opts.form === 'hanger' ? 80 : 76, form.sleeveDropDeg + Math.min(opts.form === 'hanger' ? 10 : 12, shoulderDrop * (opts.form === 'hanger' ? 1.6 : 2.5))));
  const wantDeg = clamp(shape.sleeveAngle ?? autoAngle, 0, 88);
  const shoulderPt = loopAt(0.5);
  const dirAt = (deg: number): Vec3 => {
    const a = (deg * Math.PI) / 180;
    const steep = smoothstep(55, 85, deg);
    return v3.normalize([Math.cos(a), -Math.sin(a), form.sleeveForward * (1 - 0.75 * steep)]);
  };
  /**
   * Sleeve axis for a hang angle `deg` (direction at the cuff) leaving the armhole at `startDeg`.
   * A wide sleeve on a dropped shoulder leaves the body outward, then bends and hangs: the axis is a
   * quadratic curve c0 → c0 + D0·L/2 → cuff, so the opening faces down even though the sleeve clears the body.
   */
  const worn = opts.form !== 'hanger';
  const sleeveAxis = (deg: number, startDeg = deg) => {
    // Steep sleeves hang close to the side: little forward tilt, cross-section flattened side-to-side.
    const steep = smoothstep(55, 85, deg);
    const D = dirAt(deg);
    const D0 = dirAt(startDeg);
    const Dm = v3.normalize(v3.add(D, D0));
    const up: Vec3 = [0, 1, 0];
    const e1 = v3.normalize(v3.sub(up, v3.scale(D, v3.dot(up, D))));
    const e2 = v3.cross(e1, D);
    // Cuff cross-section: an ellipse with the opening's perimeter (e1 = toward the shoulder/outside, e2 = front-back).
    // Hung sleeves fall beside the body as open tubes, deeper front-to-back than side-to-side.
    // (On a hanger the tube stays as flat as the armhole it is sewn to, so it does not pinch and flare.)
    const aspect = form.cuffAspect < 1 ? form.cuffAspect : lerp(form.cuffAspect, 1.3, steep);
    const cuffR = sleeve.openingWidth / unitEllipsePerimeter(aspect);
    const cuffR2 = cuffR * aspect;
    // Worn: a hanging sleeve is a bag beside the body, not a tube through the armhole centre. Its axis
    // starts one radius outside the armhole, so the inner wall runs down along the body side.
    const rx = Math.abs(e1[0]) * cuffR + Math.abs(e2[0]) * cuffR2;
    const A0: Vec3 = v3.add(c0, [(rx * (worn ? 0.15 : 0.3) + 0.4) * steep, 0, 0]);
    // Length along the mean direction so the top of the sleeve (shoulder → cuff) matches the pattern.
    const q = v3.add(v3.sub(A0, shoulderPt), v3.scale(e1, cuffR));
    const qd = v3.dot(q, Dm);
    const disc = qd * qd - v3.dot(q, q) + sleeve.length * sleeve.length;
    const Ls = Math.max(sleeve.length * 0.5, -qd + Math.sqrt(Math.max(disc, 0)));
    const ctrl = v3.add(A0, v3.scale(D0, Ls * 0.5));
    const cuffCenter = v3.add(ctrl, v3.scale(D, Ls * 0.5));
    return { D, D0, e1, e2, cuffR, cuffR2, Ls, A0, ctrl, cuffCenter };
  };
  // Keep the hanging sleeve clear of the body: its inner side may touch the side seam, not pass through it.
  // First bend the sleeve (shallower start, same hang); only if that is not enough, lift the whole sleeve.
  let sleeveDeg = wantDeg;
  // Straight from the shoulder to the cuff (bent only if it would cut into the body).
  let startDeg = wantDeg;
  let ax = sleeveAxis(sleeveDeg, startDeg);
  const clearance = () => ax.cuffCenter[0] - Math.abs(ax.e1[0]) * ax.cuffR - Math.abs(ax.e2[0]) * ax.cuffR2 - (c0[0] + (opts.form === 'hanger' ? 0.6 : 0.3));
  // Hanger: bend a little, then lift the whole sleeve until it clears the body.
  // Worn: the sleeve axis already starts outside the body (see A0), so it hangs at the angle asked for.
  while (!worn && clearance() < 0 && startDeg > Math.max(15, sleeveDeg - 30)) ax = sleeveAxis(sleeveDeg, --startDeg);
  while (!worn && clearance() < 0 && sleeveDeg > 20) {
    sleeveDeg--;
        ax = sleeveAxis(sleeveDeg, Math.max(15, sleeveDeg - 24));
  }
  const { D, D0, e1, e2, cuffR, cuffR2, Ls, A0, ctrl, cuffCenter } = ax;
  /** Point on the (curved) sleeve axis, lam 0 = axis start (A0), 1 = cuff centre. */
  const axisAt = (lam: number): Vec3 => v3.add(v3.add(v3.scale(A0, (1 - lam) * (1 - lam)), v3.scale(ctrl, 2 * lam * (1 - lam))), v3.scale(cuffCenter, lam * lam));
  const shapeResolved: GarmentShapeResolved = { sleeveAngle: sleeveDeg, shoulderDrop: shoulderBend };
  /** 0..1: how much the sleeve hangs (steep angle) rather than sticks out. */
  const hangK = opts.form === 'hanger' ? 0 : smoothstep(62, 80, sleeveDeg);

  // ───────── body panels ─────────
  const nNeck = Math.round(14 * res);
  const nShoulder = Math.round(10 * res);
  const cols = nNeck + 2 * nShoulder + 1;
  // Column parameter s ∈ [-1, 1] spaced so the neck corners fall exactly on columns.
  const sForCol = (i: number) => {
    const nr = body.neckHalf / body.shoulderHalf;
    if (i < nShoulder) return -1 + (i / nShoulder) * (1 - nr);
    if (i <= nShoulder + nNeck) return -nr + ((i - nShoulder) / nNeck) * 2 * nr;
    return nr + ((i - nShoulder - nNeck) / nShoulder) * (1 - nr);
  };
  const bodyGrids: Record<string, Float32Array> = {};
  for (const side of ['front', 'back'] as const) {
    const isl = island(side);
    const grid = buildGrid(cols, rows, (i, j) => {
      const s = sForCol(i);
      const yTop = body.topY(s * body.shoulderHalf, side);
      const y = rowY(yTop, j);
      const x = s * body.halfExtent(y);
      return { p: bodyPoint(side, x, y), uv: toUv(isl, x, y) };
    });
    parts.push({ id: side, kind: 'panel', panelId: side, ...grid, normals: new Float32Array(0) });
    bodyGrids[side] = grid.positions;
  }

  const cuffAt = (c: number): Vec3 => {
    const phi = (c - 0.5) * Math.PI * 2;
    return v3.add(cuffCenter, v3.add(v3.scale(e1, Math.cos(phi) * cuffR), v3.scale(e2, Math.sin(phi) * cuffR2)));
  };
  const sCols = armLoop.length;
  const sRows = Math.max(8, Math.round((sleeve.length / 1.4) * res));
  const sleeveSurface = (c: number, y: number): Vec3 => {
    const x = (c - 0.5) * sleeve.capWidth;
    const yTop = sleeve.topY(x);
    const lam = clamp((y - yTop) / Math.max(sleeve.length - yTop, 1e-6), 0, 1);
    const T = loopAt(c);
    const B = cuffAt(c);
    // Underarm: the sleeve leaves the body side instead of running flat along it. The underside bows
    // outward (and slightly up) between the armhole and the cuff; both sides of the underarm seam
    // (c = 0 and c = 1) get the same offset, so the seam stays closed.
    const under = Math.pow((1 + Math.cos(2 * Math.PI * c)) / 2, 2);
    // Monotonic: the underside eases away from the body and stays out through the cuff (no S-bend).
    const bow = smoothstep(0, 0.7, lam) * under * cuffR * 0.55;
    // Each sleeve line follows the bent axis: a quadratic curve leaving the armhole along D0.
    const Tc = v3.add(T, v3.scale(D0, Ls * 0.5));
    const curved = v3.add(v3.add(v3.scale(T, (1 - lam) * (1 - lam)), v3.scale(Tc, 2 * lam * (1 - lam))), v3.scale(B, lam * lam));
    const axis = axisAt(lam);
    // Hanging sleeves take their tube shape just below the armhole seam (not a cone from the shoulder):
    // the cross-section (offset from the axis) reaches the cuff shape early while the length follows the axis.
    let base = curved;
    if (worn) {
      // Bag beside the body: the cross-section around the axis morphs from the armhole outline (on the
      // body side) to the opening; the inner wall stays along the body, the outer wall rounds out.
      const w = lam * (2 - lam) * 0.5 + lam * 0.5;
      base = v3.add(axis, v3.lerp(v3.sub(T, A0), v3.sub(B, cuffCenter), w));
    }
    const P = v3.add(base, [bow * form.underarmBow, bow * form.underarmBow * 0.33, 0]);
    const radial = v3.normalize(v3.sub(P, axis));
    const bulge = (0.6 + stiff) * (1 + 0.6 * hangK) * (worn ? 1 - 0.9 * under * hangK : 1) * Math.sin(Math.PI * Math.pow(lam, 0.8)) * (1 - lam * 0.3) * (form.cuffAspect < 1 ? 0.6 : 1);
    // Sleeve folds: periodic around the sleeve (closed underarm seam), zero at the armhole seam.
    const sFold = folds
      ? foldK * 0.3 * smoothstep(0.05, 0.45, lam) * (1 - smoothstep(0.8, 1, lam)) * (Math.sin(2 * Math.PI * 3 * c + lam * 2.2) * 0.7 + Math.sin(2 * Math.PI * 5 * c - lam * 3.1 + 1) * 0.3)
      : 0;
    return v3.add(P, v3.scale(radial, bulge + sFold));
  };
  const sleeveGrids: Record<string, Float32Array> = {};
  // Sleeveless tops (tank, basketball jersey, sports bra) keep open armholes.
  for (const wearer of sleeved ? (['left', 'right'] as const) : []) {
    const id = `sleeve-${wearer}`;
    const isl = island(id);
    const mirror = wearer === 'right';
    const grid = buildGrid(sCols, sRows, (i, j) => {
      const c = armC[i]!;
      const xPat = (c - 0.5) * sleeve.capWidth;
      const yTop = sleeve.topY(xPat);
      const y = lerp(yTop, sleeve.length, j / (sRows - 1));
      const p = sleeveSurface(c, y);
      // Width shrinks toward the cuff: the pattern x for this column at this row.
      const xRow = (c - 0.5) * 2 * sleeve.halfWidth(y);
      const pos: Vec3 = mirror ? [-p[0], p[1], p[2]] : p;
      return { p: pos, uv: toUv(isl, mirror ? -xRow : xRow, y) };
    });
    if (mirror) flipWinding(grid.indices);
    parts.push({ id, kind: 'panel', panelId: id, ...grid, grid: { cols: sCols, rows: sRows }, normals: new Float32Array(0) });
    sleeveGrids[wearer] = grid.positions;
  }

  const neckVertex = (side: 'front' | 'back', i: number, below = 2) => {
    const sc = sForCol(i);
    const y = body.topY(sc * body.shoulderHalf, side);
    const x = sc * body.halfExtent(y);
    return { p: bodyPoint(side, x, y), below: bodyPoint(side, x, y + Math.max(below, 1.5), false) };
  };
  if (!hooded) {
  // ───────── trims (neck rib, hems) ─────────
  // The plain T-shirt's rib maps onto its trim island; other tops cut the neck finish as a printable piece:
  // a rib neckband, or a collar (stand, plus a fall folded down over it for polo and shirt collars).
  const ribPanel = style.collar ? 'collar' : hoodiePieces ? 'neckband' : 'rib';
  const trimIsl = island(ribPanel === 'rib' ? 'trim' : ribPanel);
  const trimUv = { u0: (trimIsl.left + 0.5) / atlas.sizeCm, v0: 1 - (trimIsl.top + 0.5) / atlas.sizeCm, u1: (trimIsl.left + trimIsl.width - 0.5) / atlas.sizeCm, v1: 1 - (trimIsl.top + trimIsl.height - 0.5) / atlas.sizeCm };
  const collarH = (hoodie ? mo : m).collarHeight ?? 2;
  const split = style.collar ? collarSplit(style.collar, collarH) : { stand: collarH, fall: 0 };
  // Tall collars (turtleneck) and collar stands stand up around the neck instead of lying against its base.
  const lean = style.collar ? 0.1 : clamp(0.55 - (collarH - 3) * 0.06, 0.12, 0.55);
  /** Body surface point `d` cm below the neckline at neck column `i` (where a collar's fall lies). */
  const neckBelow = (side: 'front' | 'back', i: number, d: number): Vec3 => {
    const sc = sForCol(i);
    const y = body.topY(sc * body.shoulderHalf, side) + d;
    return bodyPoint(side, sc * body.halfExtent(y), y, false);
  };
  const ringCols: ['front' | 'back', number][] = [];
  for (let i = nShoulder; i <= nShoulder + nNeck; i++) ringCols.push(['front', i]);
  for (let i = nShoulder + 1; i < nShoulder + nNeck; i++) ringCols.push(['back', i]);
  // ── neck rib: real fabric sewn edge to edge onto the neckline ──
  // Its bottom row IS the neckline (the exact top-row vertices of the front and back neck columns), so
  // the cloth simulation welds it to the body like any other seam. It continues the garment surface up
  // around the neck for the collar height.
  const ring: { p: Vec3; below: Vec3 }[] = [];
  for (let i = nShoulder; i <= nShoulder + nNeck; i++) ring.push(neckVertex('front', i, collarH));
  for (let i = nShoulder + 1; i < nShoulder + nNeck; i++) ring.push(neckVertex('back', i, collarH));
  const nR = ring.length;
  // Shoulder corners are shared by front and back: average both slopes there.
  const back0 = neckVertex('back', nShoulder, collarH), backN = neckVertex('back', nShoulder + nNeck, collarH);
  let ext: Vec3[] = ring.map((r, i) => {
    let e = v3.sub(r.p, r.below);
    if (i === 0) e = v3.add(e, v3.sub(backN.p, backN.below));
    if (i === nNeck) e = v3.add(e, v3.sub(back0.p, back0.below));
    return v3.normalize(e);
  });
  for (let pass = 0; pass < 6; pass++)
    ext = ext.map((e, i) => v3.normalize(v3.add(v3.scale(e, 0.5), v3.scale(v3.add(ext[(i - 1 + nR) % nR]!, ext[(i + 1) % nR]!), 0.25))));
  // A crew-neck rib lies against the base of the neck rather than standing up: lean the band inward
  // (toward the neck axis) from the body's slope, and curve it so its top edge hugs the neck.
  const neckZ = (ring[0]!.p[2] + ring[nNeck]!.p[2]) / 2;
  const inward = ring.map((r) => v3.normalize([-r.p[0], 0, neckZ - r.p[2]]));
  ext = ext.map((e, i) => v3.normalize(v3.add(v3.scale(e, 1 - lean), v3.scale(inward[i]!, lean))));
  const RIB_ROWS = Math.max(4, Math.round(split.stand / 1.2));
  const FALL_ROWS = split.fall > 0 ? Math.max(4, Math.round(split.fall / 0.9)) : 0;
  const standDir = (k: number, t: number) => v3.normalize(v3.add(ext[k]!, v3.scale(inward[k]!, 0.35 * (lean / 0.55) * t)));
  // Polo and shirt collars are open at centre front: the band starts and ends there, and the fall runs
  // out into two points that spread apart over the chest (a crew rib or a stand collar is a closed ring).
  const open = style.collar === 'polo' || style.collar === 'shirt';
  const k0 = open ? Math.round(nNeck / 2) : 0;
  const along = [0];
  for (let c = 1; c <= nR; c++) along.push(along[c - 1]! + v3.dist(ring[(k0 + c) % nR]!.p, ring[(k0 + c - 1) % nR]!.p));
  const ringLen = along[nR]!;
  const firstSide = Math.sign(ring[(k0 + 1) % nR]!.p[0]) || 1;
  /** 1 at a collar end (centre front), falling straight to 0 at 6 cm along the neckline: straight point edges. */
  const tipW = (c: number) => (open ? Math.max(0, 1 - Math.min(along[c]!, ringLen - along[c]!) / 6) : 0);
  const POINT = style.collar === 'polo' ? 0.6 : 0.8, SPREAD = style.collar === 'polo' ? 3.2 : 4.2;
  const rib = buildGrid(nR + 1, RIB_ROWS + FALL_ROWS, (i, r) => {
    const k = (i + k0) % nR;
    const q = ring[k]!;
    const w = tipW(i);
    const sx = i <= nR / 2 ? firstSide : -firstSide;
    const uv = (d: number): [number, number] => [lerp(trimUv.u0, trimUv.u1, i / nR), lerp(trimUv.v0, trimUv.v1, Math.min(1, d / collarH))];
    if (r < RIB_ROWS) {
      // Rows bend gently toward the neck (more inward near the top edge).
      const t = r / (RIB_ROWS - 1);
      let p = r === 0 ? q.p : v3.add(q.p, v3.scale(standDir(k, t), split.stand * t));
      // The two ends of an open collar part slightly as the stand rises (they meet at the neckline).
      if (open && r > 0) p = v3.add(p, [sx * 0.35 * w * t, 0, 0]);
      return { p, uv: uv(split.stand * t) };
    }
    // Fall: folded over at the top of the stand, back down outside it and onto the body below the neckline.
    const f = (r - RIB_ROWS + 1) / FALL_ROWS;
    const s = split.fall * f * (1 + POINT * w);
    const d = standDir(k, 1);
    const top = v3.add(q.p, v3.scale(d, split.stand));
    const out = v3.scale(inward[k]!, -1);
    let p: Vec3;
    if (s <= split.stand) p = v3.add(v3.sub(top, v3.scale(d, s)), v3.scale(out, 0.45 + 0.12 * s));
    else {
      const [side, col] = ringCols[k]!;
      const b = neckBelow(side, col, s - split.stand);
      p = v3.add(b, v3.scale(v3.normalize(v3.add(v3.normalize([b[0], 0, b[2] - neckZ]), [0, 0.7, 0])), 0.45 + 0.12 * split.stand));
    }
    if (open) p = v3.add(p, [sx * (0.35 + SPREAD * f) * w, 0, 0]);
    return { p, uv: uv(split.stand + s) };
  });
  if (FALL_ROWS) {
    // The fall is placed on the body front and back separately: smooth it along the neckline so it has no
    // kink over the shoulders (the points of an open collar stay as cut).
    const C = nR + 1, P = rib.positions;
    for (let r = RIB_ROWS; r < RIB_ROWS + FALL_ROWS; r++)
      for (let pass = 0; pass < 6; pass++) {
        const row = P.slice(r * C * 3, (r + 1) * C * 3);
        for (let c = 0; c < C; c++) {
          if (open && (c === 0 || c === C - 1)) continue;
          const l = open ? c - 1 : (c - 1 + nR) % nR, rr = open ? c + 1 : (c + 1) % nR;
          const keep = open ? Math.max(tipW(c), 0) : 0;
          for (let a = 0; a < 3; a++) {
            const sm = 0.5 * row[c * 3 + a]! + 0.25 * (row[l * 3 + a]! + row[rr * 3 + a]!);
            P[(r * C + c) * 3 + a] = keep * row[c * 3 + a]! + (1 - keep) * sm;
          }
        }
        if (!open) for (let a = 0; a < 3; a++) P[(r * C + nR) * 3 + a] = P[r * C * 3 + a]!;
      }
  }
  {
    // Face outward (away from the neck) like the body panels.
    const [a, b, c] = [rib.indices[0]!, rib.indices[1]!, rib.indices[2]!];
    const P = (v: number): Vec3 => [rib.positions[v * 3]!, rib.positions[v * 3 + 1]!, rib.positions[v * 3 + 2]!];
    const nrm = v3.cross(v3.sub(P(b), P(a)), v3.sub(P(c), P(a)));
    const out = v3.sub(P(a), [0, P(a)[1], (ring[0]!.p[2] + ring[nNeck]!.p[2]) / 2]);
    if (v3.dot(nrm, out) < 0) flipWinding(rib.indices);
  }
  parts.push({ id: ribPanel === 'rib' ? 'neck-rib' : ribPanel, kind: 'panel', panelId: ribPanel, ...rib, normals: new Float32Array(0) });

  }

  if (hoodie) {
    const rib = hoodieRib(mo);
    /** Band continuing a closed ring of edge vertices (exact positions, so the seam welds), drawn in like rib. */
    const ribBand = (id: string, ring: Vec3[], along: (t: number, p: Vec3) => Vec3, halfW: number, mirror: boolean) => {
      const isl = island(id);
      const arc = [0];
      for (let k = 1; k < ring.length; k++) arc.push(arc[k - 1]! + v3.dist(ring[k]!, ring[k - 1]!));
      const total = arc[arc.length - 1]!;
      const c = centroid(ring.slice(0, -1));
      // Relaxed rib is shorter than the edge it is sewn to: the band draws the fabric in.
      const shrink = clamp((((2 * halfW) / Math.max(total, 1e-6)) * 0.5 + 0.5), 0.62, 1);
      const R = 5;
      const g = buildGrid(ring.length, R, (k, r) => {
        const t = r / (R - 1);
        const q = ring[k]!;
        const f = lerp(1, shrink, smoothstep(0, 0.45, t));
        const p = r === 0 ? q : along(t, v3.add(c, v3.scale(v3.sub(q, c), f)));
        const x = -halfW + (2 * halfW * arc[k]!) / total;
        return { p, uv: toUv(isl, mirror ? -x : x, rib * t) };
      });
      orientOutward(g, c);
      parts.push({ id, kind: 'panel', panelId: id, ...g, normals: new Float32Array(0) });
    };

    // ── rib cuffs: continue each sleeve past its last row ──
    for (const wearer of sleeved ? (['left', 'right'] as const) : []) {
      const P = sleeveGrids[wearer]!;
      const at = (i: number, j: number): Vec3 => [P[(j * sCols + i) * 3]!, P[(j * sCols + i) * 3 + 1]!, P[(j * sCols + i) * 3 + 2]!];
      const last = Array.from({ length: sCols }, (_, i) => at(i, sRows - 1));
      const prev = Array.from({ length: sCols }, (_, i) => at(i, sRows - 3));
      const dir = v3.normalize(v3.sub(centroid(last), centroid(prev)));
      ribBand(`cuff-${wearer}`, last, (t, p) => v3.add(p, v3.scale(dir, rib * t)), mo.cuffWidth ?? 8.5, wearer === 'right');
    }

    // ── rib waistband: below the body hem, centred on the front ──
    {
      const F = bodyGrids.front!, B = bodyGrids.back!;
      const bottom = (G: Float32Array, i: number): Vec3 => [G[((rows - 1) * cols + i) * 3]!, G[((rows - 1) * cols + i) * 3 + 1]!, G[((rows - 1) * cols + i) * 3 + 2]!];
      const ring0: Vec3[] = [];
      for (let i = 0; i < cols; i++) ring0.push(bottom(F, i));
      for (let i = 1; i < cols - 1; i++) ring0.push(bottom(B, i));
      // Start at centre back so the band's centre line (x = 0) is centre front.
      const start = cols - 1 + (cols - 1) / 2;
      const ring = Array.from({ length: ring0.length + 1 }, (_, k) => ring0[(start + k) % ring0.length]!);
      ribBand('waistband', ring, (t, p) => [p[0], p[1] - rib * t, p[2]], mo.hemWidth ?? 49, false);
    }

    // ── kangaroo pocket: lies on the front above the waistband; top, bottom and lower sides sewn on ──
    if (pocketed) {
      const pk = pocketShape(mo);
      const isl = island('pocket');
      const PC = 21, PR = Math.max(8, Math.round(pk.height / 1.4));
      const y0 = body.length - pk.height;
      const nrmAt = (x: number, y: number): Vec3 => {
        const dx = v3.sub(bodyPoint('front', x + 0.5, y), bodyPoint('front', x - 0.5, y));
        const dy = v3.sub(bodyPoint('front', x, y + 0.5), bodyPoint('front', x, y - 0.5));
        const n = v3.normalize(v3.cross(dy, dx));
        return n[2] < 0 ? v3.scale(n, -1) : n;
      };
      const g = buildGrid(PC, PR, (i, j) => {
        const py = (pk.height * j) / (PR - 1);
        const hw = pk.halfWidth(py);
        const px = -hw + (2 * hw * i) / (PC - 1);
        const p = v3.add(bodyPoint('front', px, y0 + py), v3.scale(nrmAt(px, y0 + py), POCKET_LIFT));
        return { p, uv: toUv(isl, px, py) };
      });
      orientOutward(g, v3.sub(bodyPoint('front', 0, y0 + pk.height / 2), [0, 0, 20]));
      const tack: number[] = [];
      const sewnFrom = Math.ceil(((pk.height - pk.sideSewn) / pk.height) * (PR - 1));
      for (let i = 0; i < PC; i++) tack.push(i, (PR - 1) * PC + i);
      for (let j = sewnFrom; j < PR - 1; j++) tack.push(j * PC, j * PC + PC - 1);
      parts.push({ id: 'pocket', kind: 'panel', panelId: 'pocket', ...g, normals: new Float32Array(0), tack: { vertices: Uint32Array.from(tack), to: 'front' } });
    }

    // ── hood (up): two halves sewn along the centre seam and onto the neckline ──
    if (hooded) {
      const hs = hoodShape(mo, body);
      const { W, H, xRight } = hs;
      const half = nNeck / 2;
      const iCF = nShoulder + half;
      const ringFor = (wearer: 'left' | 'right'): Vec3[] => {
        const out: Vec3[] = [];
        if (wearer === 'left') {
          for (let i = iCF; i <= nShoulder + nNeck; i++) out.push(neckVertex('front', i).p);
          for (let i = nShoulder + 1; i <= iCF; i++) out.push(neckVertex('back', i).p);
        } else {
          for (let i = iCF; i >= nShoulder; i--) out.push(neckVertex('front', i).p);
          for (let i = nShoulder + nNeck - 1; i >= iCF; i--) out.push(neckVertex('back', i).p);
        }
        return out;
      };
      const yHps = bodyPoint('front', body.neckHalf, body.shoulderLineY(body.neckHalf), false)[1];
      const zNeck = (bodyPoint('front', 0, body.topY(0, 'front'), false)[2] + bodyPoint('back', 0, body.topY(0, 'back'), false)[2]) / 2;
      const Ytop = yHps + H - 4;
      const Zface = zNeck + 11;
      const Xmax = 11, Dw = 8.5;
      const HR = Math.max(16, Math.round(H / 1.3));
      // On a hanger the hood is down: the hood-up shell flipped back over the neck onto the back and
      // flattened against it (back of the hood on the body, face opening outermost).
      const down = !worn;
      const backTop = body.topY(0, 'back');
      const neckBack = bodyPoint('back', 0, backTop, false);
      const yP = yHps - 1;
      const zBodyAt = (x: number, y: number) => {
        const py = Math.min(body.length - 2, Math.max(backTop, backTop + (neckBack[1] - y)));
        return bodyPoint('back', Math.min(Math.abs(x), body.halfExtent(py) - 2), py, false)[2];
      };
      for (const wearer of ['left', 'right'] as const) {
        const id = `hood-${wearer}`;
        const isl = island(id);
        const ring = ringFor(wearer);
        const sx = wearer === 'left' ? 1 : -1;
        const arc = [0];
        for (let k = 1; k < ring.length; k++) arc.push(arc[k - 1]! + v3.dist(ring[k]!, ring[k - 1]!));
        const total = arc[arc.length - 1]!;
        const g = buildGrid(ring.length, HR, (i, j) => {
          const u = arc[i]! / total;
          const py = (H * j) / (HR - 1);
          const xr = xRight(py);
          const px = -W / 2 + (xr + W / 2) * u;
          // Distance to the centre seam (top and back edges): the shell closes to x = 0 there.
          const dc = Math.min(py, Math.max(0, xr - px));
          const X = Xmax * Math.sin((Math.PI / 2) * Math.min(1, dc / Dw));
          let shell: Vec3 = [sx * X, Ytop - py, Zface - (px + W / 2)];
          if (down) {
            const y = 2 * yP - shell[1];
            const d = Math.max(0, W - (px + W / 2));
            shell = [sx * X, y, zBodyAt(X, y) - 1.2 - d * 0.34 * Math.sin((Math.PI * Math.min(py, H - 4)) / (H - 4)) ** 0.5];
          }
          // Near the neck the hood runs down into the neckline seam (exact ring vertices on the last row).
          const wr = smoothstep(H - 11, H, py);
          const target = v3.add(ring[i]!, down ? [0, (H - py) * 0.35, -(H - py) * 0.35] : [0, (H - py) * 0.8, 0]);
          const p = j === HR - 1 ? ring[i]! : v3.lerp(shell, target, wr);
          return { p, uv: toUv(isl, sx > 0 ? px : -px, py) };
        });
        orientOutward(g, down ? [0, yP - H * 0.45, zBodyAt(0, yP - H * 0.45) - 3] : [0, Ytop - H * 0.45, Zface - W * 0.55]);
        parts.push({ id, kind: 'panel', panelId: id, ...g, normals: new Float32Array(0) });
      }
    }
  }

  // No separate hem or cuff bands: like the pattern, the body and sleeves end in their own turned-and-
  // stitched hems (drawn by the stitch texture); the renderer gives those edges the fabric's thickness.

  // ── centre-front placket / zipper strip: sewn flat onto the front from the neckline down ──
  if (style.placket) {
    const zip = style.closure === 'zip';
    const id = zip ? 'zipper' : 'placket';
    const isl = island(id);
    const hw = PLACKET[style.closure ?? 'buttons'] / 2;
    const L = placketLength(body, style);
    const y0 = body.topY(0, 'front');
    const PC = 5, PR = Math.max(6, Math.round(L / 1.5));
    const nrmAt = (x: number, y: number): Vec3 => {
      const dx = v3.sub(bodyPoint('front', x + 0.5, y), bodyPoint('front', x - 0.5, y));
      const dy = v3.sub(bodyPoint('front', x, y + 0.5), bodyPoint('front', x, y - 0.5));
      const n = v3.normalize(v3.cross(dy, dx));
      return n[2] < 0 ? v3.scale(n, -1) : n;
    };
    const onFront = (x: number, py: number, lift: number) => v3.add(bodyPoint('front', x, y0 + py), v3.scale(nrmAt(x, y0 + py), lift));
    const g = buildGrid(PC, PR, (i, j) => {
      const py = (L * j) / (PR - 1);
      const px = -hw + (2 * hw * i) / (PC - 1);
      return { p: onFront(px, py, POCKET_LIFT * 0.7), uv: toUv(isl, px, py) };
    });
    orientOutward(g, v3.sub(bodyPoint('front', 0, y0 + L / 2), [0, 0, 20]));
    // Stitched down along both long edges and across the bottom: the whole strip is tacked to the front.
    parts.push({ id, kind: 'panel', panelId: id, ...g, normals: new Float32Array(0), tack: { vertices: Uint32Array.from({ length: PC * PR }, (_, k) => k), to: 'front' } });

    // Buttons / snaps on the strip (hardware, coloured with the trims). A zip has none. A button is a real
    // little shape: side wall, raised rim, dished face and four thread holes, so it catches light like one.
    if (!zip) {
      const R = style.closure === 'snaps' ? 0.75 : 0.58;
      const n = style.placket === 'short' ? 3 : Math.max(4, Math.round(L / 10));
      const SEG = 20, H = 0.2;
      for (let b = 0; b < n; b++) {
        const py = style.placket === 'short' ? 2 + ((L - 4) * b) / (n - 1) : 3 + ((L - 6) * b) / (n - 1);
        const c = onFront(0, py, POCKET_LIFT * 0.7 + 0.12);
        const nn = nrmAt(0, y0 + py);
        const t1 = v3.normalize(v3.cross(nn, [0, 1, 0]));
        const t2 = v3.cross(t1, nn);
        const at = (rad: number, a: number, h: number, ox = 0, oy = 0): Vec3 =>
          v3.add(c, v3.add(v3.add(v3.scale(t1, Math.cos(a) * rad + ox), v3.scale(t2, Math.sin(a) * rad + oy)), v3.scale(nn, h)));
        const pos: number[] = [], idx: number[] = [];
        // Rings from the base edge over the rim into the dish (radius, height above the placket).
        const rings: [number, number][] = style.closure === 'snaps'
          ? [[R, -0.05], [R, 0.16], [0.9 * R, 0.24], [0.55 * R, 0.27]]
          : [[R, -0.05], [R, H], [0.96 * R, H + 0.04], [0.8 * R, H + 0.05], [0.64 * R, H - 0.02], [0.5 * R, H - 0.05]];
        for (const [rad, h] of rings) for (let k = 0; k < SEG; k++) pos.push(...at(rad, (2 * Math.PI * k) / SEG, h));
        for (let r = 0; r + 1 < rings.length; r++)
          for (let k = 0; k < SEG; k++) {
            const a = r * SEG + k, a1 = r * SEG + ((k + 1) % SEG), d = (r + 1) * SEG + k, d1 = (r + 1) * SEG + ((k + 1) % SEG);
            idx.push(a, a1, d1, a, d1, d);
          }
        const last = (rings.length - 1) * SEG, ci = pos.length / 3;
        pos.push(...at(0, 0, rings[rings.length - 1]![1] - 0.01));
        for (let k = 0; k < SEG; k++) idx.push(last + k, last + ((k + 1) % SEG), ci);
        if (style.closure !== 'snaps')
          for (const [hx, hy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
            const o = 0.2 * R, hr = 0.085, HS = 8, base = pos.length / 3;
            for (let k = 0; k < HS; k++) pos.push(...at(hr, (2 * Math.PI * k) / HS, H - 0.045, hx * o, hy * o));
            pos.push(...at(0, 0, H - 0.2, hx * o, hy * o));
            for (let k = 0; k < HS; k++) idx.push(base + k, base + ((k + 1) % HS), base + HS);
          }
        const disc = { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
        orientOutward(disc, v3.sub(c, v3.scale(nn, 3)));
        parts.push({ id: `button-${b}`, kind: 'trim', panelId: null, ...disc, uvs: new Float32Array((pos.length / 3) * 2), normals: new Float32Array(0) });
      }
    }
  }

  // Normals: panels welded together (smooth across seams); trims separately.
  const panelParts = parts.filter((p) => p.kind === 'panel');
  weldSeams(panelParts);
  computeNormals(panelParts).forEach((n, i) => (panelParts[i]!.normals = n));
  for (const t of parts.filter((p) => p.kind === 'trim')) t.normals = computeNormals([t])[0]!;

  // Bounds
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of parts) {
    for (let k = 0; k < p.positions.length; k += 3) {
      minX = Math.min(minX, p.positions[k]!); maxX = Math.max(maxX, p.positions[k]!);
      minY = Math.min(minY, p.positions[k + 1]!); maxY = Math.max(maxY, p.positions[k + 1]!);
      minZ = Math.min(minZ, p.positions[k + 2]!); maxZ = Math.max(maxZ, p.positions[k + 2]!);
    }
  }

  const panels: PanelInfo[] = hoodiePieces
    ? panelsFromPieces(hoodiePieces)
    : [
    { id: 'front', name: 'Front', width: island('front').width, height: body.length, minX: -island('front').originX, maxX: island('front').width - island('front').originX },
    { id: 'back', name: 'Back', width: island('back').width, height: body.length, minX: -island('back').originX, maxX: island('back').width - island('back').originX },
    { id: 'sleeve-left', name: 'Left sleeve', width: sleeve.capWidth, height: sleeve.length, minX: -sleeve.capWidth / 2, maxX: sleeve.capWidth / 2 },
    { id: 'sleeve-right', name: 'Right sleeve', width: sleeve.capWidth, height: sleeve.length, minX: -sleeve.capWidth / 2, maxX: sleeve.capWidth / 2 },
  ];

  return {
    templateId: hooded ? 'hoodie-pullover' : hoodie ? 'sweatshirt' : 'tshirt-classic',
    parts,
    atlas,
    panels,
    // Sleeveless tops have no sleeve print areas.
    zones: (hoodie ? hoodieZones(mo, body, sleeve, hooded, pocketed) : tshirtZones(m, body, sleeve)).filter((z) => sleeved || !z.panelId.startsWith('sleeve')),
    bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
    anchors: {
      hps: bodyPoint('front', body.neckHalf, body.shoulderLineY(body.neckHalf), false),
      shoulderTip: bodyPoint('front', body.shoulderHalf, body.shoulderLineY(body.shoulderHalf), false),
      hangerTip: (() => {
        const hx = Math.min(body.shoulderHalf, Math.max(body.neckHalf + 8, HANGER_HALF_CM));
        return bodyPoint('front', hx, body.shoulderLineY(hx), false);
      })(),
      neckFront: bodyPoint('front', 0, body.topY(0, 'front'), false),
      neckBack: bodyPoint('back', 0, body.topY(0, 'back'), false),
    },
    debug: { sleeveAxis: D, sleeveStart: D0, sleeveAxisLength: Ls, armholeCentroid: c0, sleeveAxisStart: A0, cuffCenter, cuffRadii: [cuffR, cuffR2] },
    shape: shapeResolved,
  };
}

/** How far the kangaroo pocket sits off the front (cm): two fabric layers. */
const POCKET_LIFT = 0.45;

/** Printable panels from pattern pieces (same ids and panel-local cm). */
export function panelsFromPieces(pieces: PatternPiece[]): PanelInfo[] {
  return pieces.map((p) => ({ id: p.id, name: p.name, width: p.bounds.maxX - p.bounds.minX, height: p.bounds.maxY - p.bounds.minY, minX: p.bounds.minX, maxX: p.bounds.maxX }));
}

/** UV atlas packing every piece on shelves (pieces keep their panel-local cm, y from 0 at the top). */
export function atlasFromPieces(pieces: PatternPiece[]): UvAtlas {
  const M = ATLAS_MARGIN;
  const area = pieces.reduce((a, p) => a + (p.bounds.maxX - p.bounds.minX + M) * (p.bounds.maxY + M), 0);
  const maxW = Math.max(Math.sqrt(area) * 1.15, ...pieces.map((p) => p.bounds.maxX - p.bounds.minX + 2 * M));
  const islands: AtlasIsland[] = [];
  let x = M, y = M, shelf = 0;
  for (const p of [...pieces].sort((a, b) => b.bounds.maxY - a.bounds.maxY)) {
    const w = p.bounds.maxX - p.bounds.minX, h = p.bounds.maxY;
    if (x + w + M > maxW && x > M) {
      x = M;
      y += shelf + M;
      shelf = 0;
    }
    islands.push({ panelId: p.id, left: x, top: y, width: w, height: h, originX: -p.bounds.minX });
    x += w + M;
    shelf = Math.max(shelf, h);
  }
  const size = Math.ceil(Math.max(maxW, y + shelf + M));
  return { sizeCm: size, islands };
}

/** Flip a grid's winding if its first triangle faces toward `inside`. */
export function orientOutward(g: { positions: Float32Array; indices: Uint32Array }, inside: Vec3) {
  const P = (v: number): Vec3 => [g.positions[v * 3]!, g.positions[v * 3 + 1]!, g.positions[v * 3 + 2]!];
  let score = 0;
  // Vote over a few triangles (the first one can be degenerate at a seam).
  for (let t = 0; t < g.indices.length; t += Math.max(3, Math.floor(g.indices.length / 60 / 3) * 3)) {
    const a = g.indices[t]!, b = g.indices[t + 1]!, c = g.indices[t + 2]!;
    const n = v3.cross(v3.sub(P(b), P(a)), v3.sub(P(c), P(a)));
    score += Math.sign(v3.dot(n, v3.sub(P(a), inside)));
  }
  if (score < 0) flipWinding(g.indices);
}

function hoodieZones(m: MeasurementValues, body: TshirtBodyShape, sleeve: ReturnType<typeof tshirtSleeveShape>, hooded = true, pocketed = hooded): DesignZone[] {
  const fn = m.neckDepth ?? 9.5;
  const bn = m.backNeckDepth ?? 2.5;
  const L = body.length;
  const pk = pocketShape(m);
  const maxPrintHalf = Math.min(body.chestHalf - 4, 18);
  const sx = sleeve.openingWidth / 2 - 1;
  const W = m.hoodWidth ?? 24.5, H = m.hoodHeight ?? 35.5;
  // Without the pocket the front print area runs down to just above the waistband.
  const pocketTop = pocketed ? L - pk.height : L - 3;
  const zones: DesignZone[] = [
    { id: 'front-center', name: 'Front centre', panelId: 'front', bounds: { x0: -maxPrintHalf, x1: maxPrintHalf, y0: fn + 2, y1: pocketTop - 1 }, defaultWidth: 24, anchor: { x: 0, y: (fn + pocketTop) / 2 } },
    { id: 'left-chest', name: 'Left chest', panelId: 'front', bounds: { x0: 3, x1: maxPrintHalf, y0: fn + 2, y1: fn + 18 }, defaultWidth: 9, anchor: { x: body.chestHalf * 0.42, y: fn + 9 } },
    { id: 'back-center', name: 'Back centre', panelId: 'back', bounds: { x0: -maxPrintHalf, x1: maxPrintHalf, y0: bn + 6, y1: L - 4 }, defaultWidth: 28, anchor: { x: 0, y: bn + 22 } },
    { id: 'pocket', name: 'Pocket', panelId: 'pocket', bounds: { x0: -pk.top / 2, x1: pk.top / 2, y0: 1, y1: pk.height - 1 }, defaultWidth: Math.min(14, pk.top * 0.5), anchor: { x: 0, y: pk.height * 0.45 } },
    { id: 'sleeve-left', name: 'Left sleeve', panelId: 'sleeve-left', bounds: { x0: -sx, x1: sx, y0: sleeve.capHeight * 0.5, y1: sleeve.length - 2 }, defaultWidth: 7, anchor: { x: 0, y: sleeve.capHeight + 10 } },
    { id: 'sleeve-right', name: 'Right sleeve', panelId: 'sleeve-right', bounds: { x0: -sx, x1: sx, y0: sleeve.capHeight * 0.5, y1: sleeve.length - 2 }, defaultWidth: 7, anchor: { x: 0, y: sleeve.capHeight + 10 } },
    { id: 'hood-left', name: 'Hood (left)', panelId: 'hood-left', bounds: { x0: -W / 2 + 2, x1: W / 2 - 2, y0: 4, y1: H - 4 }, defaultWidth: 10, anchor: { x: 0, y: H * 0.45 } },
    { id: 'hood-right', name: 'Hood (right)', panelId: 'hood-right', bounds: { x0: -W / 2 + 2, x1: W / 2 - 2, y0: 4, y1: H - 4 }, defaultWidth: 10, anchor: { x: 0, y: H * 0.45 } },
  ];
  return zones.filter((z) => (pocketed || z.panelId !== 'pocket') && (hooded || !z.panelId.startsWith('hood')));
}

/** Half-width of a standard adult hanger (42–44 cm). */
const HANGER_HALF_CM = 21.5;

const round1 = (v: number) => Math.round(v * 10) / 10;

function flipWinding(idx: Uint32Array) {
  for (let t = 0; t < idx.length; t += 3) {
    const tmp = idx[t + 1]!;
    idx[t + 1] = idx[t + 2]!;
    idx[t + 2] = tmp;
  }
}

function centroid(pts: Vec3[]): Vec3 {
  return v3.scale(pts.reduce((a, p) => v3.add(a, p), [0, 0, 0] as Vec3), 1 / pts.length);
}

function layoutAtlas(body: TshirtBodyShape, sleeve: ReturnType<typeof tshirtSleeveShape>): UvAtlas {
  let maxHalf = 0;
  for (let y = 0; y <= body.length; y += 0.5) maxHalf = Math.max(maxHalf, body.halfExtent(y));
  const bodyW = maxHalf * 2;
  const M = ATLAS_MARGIN;
  const islands: AtlasIsland[] = [
    { panelId: 'front', left: M, top: M, width: bodyW, height: body.length, originX: maxHalf },
    { panelId: 'back', left: 2 * M + bodyW, top: M, width: bodyW, height: body.length, originX: maxHalf },
    { panelId: 'sleeve-left', left: M, top: 2 * M + body.length, width: sleeve.capWidth, height: sleeve.length, originX: sleeve.capWidth / 2 },
    { panelId: 'sleeve-right', left: 2 * M + sleeve.capWidth, top: 2 * M + body.length, width: sleeve.capWidth, height: sleeve.length, originX: sleeve.capWidth / 2 },
  ];
  const trimLeft = 3 * M + 2 * sleeve.capWidth;
  islands.push({ panelId: 'trim', left: trimLeft, top: 2 * M + body.length, width: 8, height: 8, originX: 4 });
  const width = Math.max(3 * M + 2 * bodyW, trimLeft + 8 + M);
  const height = 3 * M + body.length + Math.max(sleeve.length, 8);
  return { sizeCm: Math.ceil(Math.max(width, height)), islands };
}

function tshirtZones(m: MeasurementValues, body: TshirtBodyShape, sleeve: ReturnType<typeof tshirtSleeveShape>): DesignZone[] {
  const fn = m.neckDepth ?? 9;
  const bn = m.backNeckDepth ?? 2;
  const maxPrintHalf = Math.min(body.chestHalf - 3.5, 18);
  const L = body.length;
  const sx = sleeve.openingWidth / 2 - 1;
  return [
    { id: 'front-center', name: 'Front centre', panelId: 'front', bounds: { x0: -maxPrintHalf, x1: maxPrintHalf, y0: fn + 2, y1: L - 4 }, defaultWidth: 25, anchor: { x: 0, y: fn + 16 } },
    { id: 'left-chest', name: 'Left chest', panelId: 'front', bounds: { x0: 3, x1: maxPrintHalf, y0: fn + 2, y1: fn + 18 }, defaultWidth: 9, anchor: { x: body.chestHalf * 0.42, y: fn + 9 } },
    { id: 'front-hem', name: 'Front hem', panelId: 'front', bounds: { x0: -maxPrintHalf, x1: maxPrintHalf, y0: L - 14, y1: L - 3 }, defaultWidth: 8, anchor: { x: body.chestHalf * 0.5, y: L - 8 } },
    { id: 'back-center', name: 'Back centre', panelId: 'back', bounds: { x0: -maxPrintHalf, x1: maxPrintHalf, y0: bn + 3, y1: L - 4 }, defaultWidth: 28, anchor: { x: 0, y: bn + 20 } },
    { id: 'back-neck', name: 'Back neck', panelId: 'back', bounds: { x0: -9, x1: 9, y0: bn + 1.5, y1: bn + 11 }, defaultWidth: 8, anchor: { x: 0, y: bn + 5 } },
    { id: 'sleeve-left', name: 'Left sleeve', panelId: 'sleeve-left', bounds: { x0: -sx, x1: sx, y0: sleeve.capHeight * 0.5, y1: sleeve.length - 2 }, defaultWidth: 7, anchor: { x: 0, y: (sleeve.capHeight + sleeve.length) / 2 } },
    { id: 'sleeve-right', name: 'Right sleeve', panelId: 'sleeve-right', bounds: { x0: -sx, x1: sx, y0: sleeve.capHeight * 0.5, y1: sleeve.length - 2 }, defaultWidth: 7, anchor: { x: 0, y: (sleeve.capHeight + sleeve.length) / 2 } },
  ];
}

/**
 * Close seams exactly: each piece's open-edge vertices that lie on another piece's open edge are
 * snapped onto that edge. The two pieces' edges are sampled at different points along the same
 * sewing line, so without this curved seams (armholes) show hairline cracks and see-through slivers.
 */
function weldSeams(parts: GarmentMeshPart[], tol = 0.6) {
  const boundary = parts.map((p) => {
    const cnt = new Map<number, number>();
    const nv = p.positions.length / 3;
    for (let t = 0; t < p.indices.length; t += 3)
      for (let e = 0; e < 3; e++) {
        const a = p.indices[t + e]!, b = p.indices[t + ((e + 1) % 3)]!;
        const key = a < b ? a * nv + b : b * nv + a;
        cnt.set(key, (cnt.get(key) ?? 0) + 1);
      }
    const edges: Array<[number, number]> = [];
    for (const [key, n] of cnt) if (n === 1) edges.push([Math.floor(key / nv), key % nv]);
    return edges;
  });
  // Snap against the original (pre-weld) edges so the result doesn't depend on processing order.
  const orig = parts.map((p) => p.positions.slice());
  const moves: Array<{ pi: number; v: number; to: Vec3 }> = [];
  parts.forEach((pa, i) => {
    const verts = new Set(boundary[i]!.flat());
    for (const v of verts) {
      const p: Vec3 = [orig[i]![v * 3]!, orig[i]![v * 3 + 1]!, orig[i]![v * 3 + 2]!];
      let best = tol, to: Vec3 | null = null;
      const uv = pa.uvs;
      parts.forEach((pb, j) => {
        const P = orig[j]!;
        for (const [a, b] of boundary[j]!) {
          // Within one piece (the sleeve's underarm seam joins its two side edges), only snap to edges
          // that are far away on the pattern — never to the vertex's own neighbourhood.
          if (j === i) {
            if (a === v || b === v) continue;
            const du = Math.min(Math.hypot(uv[v * 2]! - pb.uvs[a * 2]!, uv[v * 2 + 1]! - pb.uvs[a * 2 + 1]!), Math.hypot(uv[v * 2]! - pb.uvs[b * 2]!, uv[v * 2 + 1]! - pb.uvs[b * 2 + 1]!));
            if (du < 0.02) continue;
          }
          const A: Vec3 = [P[a * 3]!, P[a * 3 + 1]!, P[a * 3 + 2]!];
          const B: Vec3 = [P[b * 3]!, P[b * 3 + 1]!, P[b * 3 + 2]!];
          const ab = v3.sub(B, A);
          const t = clamp(v3.dot(v3.sub(p, A), ab) / Math.max(v3.dot(ab, ab), 1e-12), 0, 1);
          const q = v3.add(A, v3.scale(ab, t));
          const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
          if (d < best) {
            best = d;
            to = q;
          }
        }
      });
      if (to && best > 1e-5) moves.push({ pi: i, v, to });
    }
  });
  for (const { pi, v, to } of moves) parts[pi]!.positions.set(to, v * 3);
}
