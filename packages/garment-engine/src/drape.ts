/**
 * Position-based cloth drape for garments built by this package (XPBD-style "small steps").
 *
 * The garment's panel meshes are welded into one particle system:
 * - coincident seam vertices (side / shoulder seams) become shared particles;
 * - seams whose vertex sampling differs (sleeve ↔ armhole) get point-on-edge stitch constraints;
 * - stretch constraints on every mesh edge, distance-based bending across every shared edge;
 * - long-range tethers (geodesic distance to the hanger contact) keep the fabric from over-stretching;
 * - particles in the band resting on the hanger are pinned;
 * - a torso proxy (elliptic cylinder) stops sleeves and body from passing through each other.
 *
 * Rest lengths come from the built 3D shape, which is near-isometric to the flat pattern, so print
 * coordinates (UVs) are untouched — artwork follows every fold. Units: cm, seconds.
 *
 * Not modelled (yet): cloth–cloth self-collision, friction, anisotropic (warp/weft) stiffness.
 */
import { sweepTubePositions, type TubeSweep } from '@loomcad/geometry-engine';
import { HumanBody } from './human';
import type { GarmentBuild } from './types';

export interface DrapeOptions {
  /** Gravity (cm/s²). */
  gravity?: number;
  /** Solver substeps per `step()` call. */
  substeps?: number;
  /** 0..1 bending stiffness (cotton jersey ≈ 0.15). */
  bendStiffness?: number;
  /** Stretch-constraint passes per substep. */
  stretchIterations?: number;
  /** Fraction of velocity lost per second. */
  damping?: number;
  /** Thickness of the pinned band under the hanger (cm). */
  pinBand?: number;
  /**
   * Goal-shape mode: the built (designed) shape is the rest pose and each particle is pulled back to
   * it by a spring (1/s²) — `near` at the hanger, `far` at the hem/cuffs. Gravity is then implicit in
   * the goal pose, so the default gravity becomes 0. Disturbances (turning, wind) make the fabric lag,
   * flare and swing back. Omit for a free drape under gravity.
   */
  goal?: { near: number; far: number } | null;
  /**
   * Free drape: shape memory of the body cloth (1/s²), pulling it back toward the built shape. Stiff,
   * heavy fabric keeps its cut volume instead of collapsing onto the wearer, so the measurements show.
   */
  memory?: number;
  /**
   * What holds the garment up. `hanger` (default): the band over the hanger is pinned.
   * `human`: nothing is pinned; the garment is worn by an invisible human (see HumanBody) and hangs
   * from the shoulders under gravity, with contact friction. The arms start inside the sleeves and
   * lower to a natural pose over `armSeconds`, dragging the sleeves down with them.
   */
  support?: 'hanger' | 'human';
  /** Contact friction 0..1 against the body (human support). */
  friction?: number;
  /** Seconds the arms take to lower to the rest pose (human support). */
  armSeconds?: number;
  /**
   * Cloth-to-cloth contact: the closest two layers of fabric may come (cm). Folds, sleeves against the
   * body and front against back push apart instead of passing through each other. 0 = off.
   */
  selfCollision?: number;
}

export interface WindState {
  /** Direction (normalised internally); strength in cm/s². */
  dir: [number, number, number];
  strength: number;
}

/** A vertex sewn onto a point inside another panel's triangle (barycentric), kept at `rest` from it. */
interface Tack {
  p: number;
  a: number;
  b: number;
  c: number;
  u: number;
  v: number;
  w: number;
  rest: number;
}

/** Closest point on triangle abc to p (Ericson), as barycentric weights. */
function closestBary(p: number[], a: number[], b: number[], c: number[]): [number, number, number] {
  const sub = (x: number[], y: number[]) => [x[0]! - y[0]!, x[1]! - y[1]!, x[2]! - y[2]!];
  const dot = (x: number[], y: number[]) => x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!;
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [1 - v, v, 0];
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [1 - w, 0, w];
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [0, 1 - w, w];
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den, w = vc * den;
  return [1 - v - w, v, w];
}

interface Stitch {
  p: number;
  a: number;
  b: number;
  t: number;
  /** Initial gap (cm): sampled seam curves don't coincide exactly, so the stitch preserves it. */
  rest: number;
}

/** Particles blended per trim vertex. */
const TRIM_K = 6;

/** Angle from vertical of the invisible arms that hold the sleeves of a shirt on a hanger. */

/** Panels that make up the torso tube (front/back and what is sewn flat onto them). */
const TORSO_PANELS = new Set(['front', 'back', 'rib', 'waistband', 'pocket']);

export class DrapeSimulator {
  readonly particleCount: number;
  readonly x: Float32Array;
  readonly x0: Float32Array;
  readonly normals: Float32Array;
  /** Normals of the built (rest) shape. */
  private readonly n0: Float32Array;
  private readonly prev: Float32Array;
  private readonly v: Float32Array;
  readonly invMass: Float32Array;
  /** For each panel part (in build order): vertex → particle. */
  private readonly maps: Uint32Array[];
  private readonly tris: Uint32Array;
  /** Pattern piece of each triangle, and of each particle (the first piece it belongs to on a seam). */
  private readonly triPiece: Int16Array;
  private readonly piece: Int16Array;
  /** Piece pairs (i·pieces + j) left out of cloth-cloth contact: a rib and the piece it is sewn to. */
  private pieceFree!: Uint8Array;
  private readonly edges: Uint32Array;
  private readonly edgeRest: Float32Array;
  private readonly bends: Uint32Array;
  private readonly bendRest: Float32Array;
  private readonly stitches: Stitch[];
  private readonly tacks: Tack[] = [];
  private readonly tetherPin: Int32Array;
  private readonly tetherLen: Float32Array;
  /** Goal-spring stiffness per particle (1/s²); empty when not in goal mode. */
  private goalK: Float32Array;
  /** Shape-memory stiffness per particle (free drape, body cloth only); empty when off. */
  private memK = new Float32Array(0);
  private readonly proxy: { a: number; b: number; topY: number } | null;
  /** Human support: the wearer, and the arm swing from the sleeve angle down to the rest pose. */
  readonly human: HumanBody | null = null;
  private armFrom = 0;
  private armTo = 0;
  /** Goal (rest) pose for the goal springs: the built shape, or the settled drape after adoptRestPose(). */
  private readonly goalPos: Float32Array;
  private opts: Required<DrapeOptions>;
  /** Trim vertex → (particle, original offset). */
  /** Trims follow a smooth blend of their K nearest particles (indices + weights per vertex). */
  private readonly trimBinding: {
    part: number;
    particle: Int32Array;
    weight: Float32Array;
    local: Float32Array;
  }[];
  private readonly isSleeve: Uint8Array;
  private readonly isBody: Uint8Array;
  private readonly sleeveFree: Uint8Array;
  private readonly openPairs: Uint32Array;
  private readonly openMin: Float32Array;
  private hullX = new Float32Array(0);
  private hullZ = new Float32Array(0);
  /** One edge neighbour per particle (tangent reference for local frames). */
  private readonly nbr: Int32Array;
  /**
   * Swept trims (rib, hems, cuffs): each loop point rides on the cloth edge (blend of nearby particles)
   * and the band is rebuilt around it, with its cross-section stored in the local surface frame.
   */
  private readonly sweeps: { part: number; sweep: TubeSweep; particle: Int32Array; weight: Float32Array; delta: Float32Array; local: Float32Array }[] = [];
  time = 0;
  /** Mean particle speed (cm/s) after the last step: a settle indicator. */
  meanSpeed = Infinity;
  wind: WindState | null = null;
  /**
   * Rotation of the hanger about the vertical axis through (0, ·, 0): angular velocity (rad/s) and
   * acceleration (rad/s²). The cloth is simulated in the hanger's rotating frame, so turning the
   * garment applies Euler, centrifugal and Coriolis accelerations and the fabric swings and lags.
   */
  spin = { omega: 0, alpha: 0 };

  constructor(
    private readonly build: GarmentBuild,
    opts: DrapeOptions = {},
  ) {
    this.opts = {
      gravity: opts.goal ? 0 : 981,
      substeps: 16,
      bendStiffness: 0.15,
      stretchIterations: 2,
      damping: 0.9,
      pinBand: 2.2,
      goal: null,
      support: 'hanger',
      friction: 0.6,
      armSeconds: 1.2,
      memory: 0,
      selfCollision: 0.7,
      ...opts,
    };
    const humanSupport = this.opts.support === 'human';
    const panels = build.parts.filter((p) => p.kind === 'panel');

    // ── weld coincident vertices into particles ──
    const cell = 0.05;
    const grid = new Map<string, number[]>();
    const pos: number[] = [];
    const owner: number[] = []; // part index of first vertex (for stitch "different part" test)
    this.maps = panels.map((part, pi) => {
      const map = new Uint32Array(part.positions.length / 3);
      for (let v = 0; v < map.length; v++) {
        const px = part.positions[v * 3]!,
          py = part.positions[v * 3 + 1]!,
          pz = part.positions[v * 3 + 2]!;
        const cx = Math.floor(px / cell),
          cy = Math.floor(py / cell),
          cz = Math.floor(pz / cell);
        let found = -1;
        for (let dx = -1; dx <= 1 && found < 0; dx++)
          for (let dy = -1; dy <= 1 && found < 0; dy++)
            for (let dz = -1; dz <= 1 && found < 0; dz++) {
              const list = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
              if (!list) continue;
              for (const q of list) {
                if (Math.hypot(pos[q * 3]! - px, pos[q * 3 + 1]! - py, pos[q * 3 + 2]! - pz) < 0.01) {
                  found = q;
                  break;
                }
              }
            }
        if (found < 0) {
          found = pos.length / 3;
          pos.push(px, py, pz);
          owner.push(pi);
          const key = `${cx},${cy},${cz}`;
          const list = grid.get(key);
          if (list) list.push(found);
          else grid.set(key, [found]);
        }
        map[v] = found;
      }
      return map;
    });
    const n = pos.length / 3;
    this.particleCount = n;
    this.x = new Float32Array(pos);
    this.x0 = new Float32Array(pos);
    this.prev = new Float32Array(pos);
    this.v = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.goalPos = new Float32Array(pos);
    this.isSleeve = new Uint8Array(n);
    this.isBody = new Uint8Array(n);
    panels.forEach((part, pi) => {
      const map = this.maps[pi]!;
      const sl = part.panelId?.startsWith('sleeve') ?? false;
      // Torso cloth (the hull sleeves must stay out of, and what the hanger holds). Hood, cuffs and other
      // extremities are neither.
      const torso = TORSO_PANELS.has(part.panelId ?? '');
      if (!sl && !torso) return;
      for (let v = 0; v < map.length; v++) (sl ? this.isSleeve : this.isBody)[map[v]!] = 1;
    });
    for (let p = 0; p < n; p++) if (this.isBody[p]) this.isSleeve[p] = 0;
    this.invMass = new Float32Array(n).fill(1);

    // ── triangles in particle space, unique edges, bending pairs ──
    const triList: number[] = [];
    const triPiece: number[] = [];
    this.piece = new Int16Array(n).fill(-1);
    panels.forEach((part, pi) => {
      const map = this.maps[pi]!;
      for (let v = 0; v < map.length; v++) if (this.piece[map[v]!] === -1) this.piece[map[v]!] = pi;
      for (let t = 0; t < part.indices.length; t += 3) {
        const a = map[part.indices[t]!]!,
          b = map[part.indices[t + 1]!]!,
          c = map[part.indices[t + 2]!]!;
        if (a === b || b === c || a === c) continue;
        triList.push(a, b, c);
        triPiece.push(pi);
      }
    });
    this.tris = new Uint32Array(triList);
    this.triPiece = Int16Array.from(triPiece);
    const edgeOpp = new Map<number, number[]>(); // edge key → opposite vertices
    const ekey = (i: number, j: number) => (i < j ? i * n + j : j * n + i);
    for (let t = 0; t < this.tris.length; t += 3) {
      const tri = [this.tris[t]!, this.tris[t + 1]!, this.tris[t + 2]!];
      for (let k = 0; k < 3; k++) {
        const i = tri[k]!,
          j = tri[(k + 1) % 3]!,
          o = tri[(k + 2) % 3]!;
        const key = ekey(i, j);
        const l = edgeOpp.get(key);
        if (l) l.push(o);
        else edgeOpp.set(key, [o]);
      }
    }
    const edges: number[] = [];
    const bends: number[] = [];
    const boundary: Array<[number, number]> = [];
    for (const [key, opp] of edgeOpp) {
      const i = Math.floor(key / n),
        j = key % n;
      edges.push(i, j);
      if (opp.length === 1) boundary.push([i, j]);
      if (opp.length >= 2) bends.push(opp[0]!, opp[1]!);
    }
    this.edges = new Uint32Array(edges);
    this.edgeRest = new Float32Array(edges.length / 2);
    for (let e = 0; e < this.edgeRest.length; e++) this.edgeRest[e] = this.dist0(this.edges[e * 2]!, this.edges[e * 2 + 1]!);
    this.bends = new Uint32Array(bends);
    this.bendRest = new Float32Array(bends.length / 2);
    for (let e = 0; e < this.bendRest.length; e++) this.bendRest[e] = this.dist0(this.bends[e * 2]!, this.bends[e * 2 + 1]!);

    // Sleeve particles far enough down the sleeve to be pushed around freely; near the armhole the sleeve
    // is sewn to the body and must follow the seam (pushing it there fights the weld and jitters).
    this.sleeveFree = new Uint8Array(n);
    panels.forEach((part, pi) => {
      if (!part.grid || !part.panelId?.startsWith('sleeve')) return;
      const { cols, rows } = part.grid;
      const map = this.maps[pi]!;
      for (let i = 0; i < cols; i++) {
        let along = 0;
        for (let j = 1; j < rows; j++) {
          along += this.dist0(map[(j - 1) * cols + i]!, map[j * cols + i]!);
          const q = map[j * cols + i]!;
          if (along > 6 && this.isSleeve[q]) this.sleeveFree[q] = 1;
        }
      }
    });

    // Hood down on the hanger: kept outside the body cloth like a hanging sleeve (below the neck seam).
    if (!humanSupport && build.anchors) {
      const neckY = build.anchors.hps[1] - 6;
      panels.forEach((part, pi) => {
        if (!part.panelId?.startsWith('hood')) return;
        for (const p of this.maps[pi]!) if (!this.isBody[p] && this.x0[p * 3 + 1]! < neckY) this.sleeveFree[p] = 1;
      });
    }

    // ── hanger: keep each sleeve tube partly open (jersey doesn't fold to a knife edge) ──
    const open: number[] = [], openMin: number[] = [];
    // (Only without invisible arms: with anchors the arms hold the sleeves open.)
    if (!humanSupport && !build.anchors)
      panels.forEach((part, pi) => {
        if (!part.grid || !part.panelId?.startsWith('sleeve')) return;
        const { cols, rows } = part.grid;
        const ring = cols - 1;
        const map = this.maps[pi]!;
        for (let j = 2; j < rows; j++)
          for (let i = 0; i < ring / 2; i++) {
            const a = map[j * cols + i]!, b = map[j * cols + ((i + Math.round(ring / 2)) % ring)]!;
            if (a === b || !this.sleeveFree[a] || !this.sleeveFree[b]) continue;
            open.push(a, b);
            openMin.push(this.dist0(a, b) * 0.45);
          }
      });
    this.openPairs = new Uint32Array(open);
    this.openMin = new Float32Array(openMin);

    // ── stitches: boundary particles lying on another part's boundary edge (e.g. sleeve cap ↔ armhole) ──
    this.stitches = [];
    const bverts = new Set<number>();
    for (const [i, j] of boundary) bverts.add(i).add(j);
    for (const p of bverts) {
      let best: Stitch | null = null;
      let bestD = 0.4;
      for (const [a, b] of boundary) {
        if (a === p || b === p || owner[a] === owner[p] || owner[b] === owner[p]) continue;
        const { t, d } = this.closestOnSegment(p, a, b);
        if (d < bestD) {
          bestD = d;
          best = { p, a, b, t, rest: d };
        }
      }
      if (best && bestD > 1e-4) this.stitches.push(best);
    }

    // ── tacks: vertices sewn onto another panel's surface (patch pockets) ──
    panels.forEach((part, pi) => {
      if (!part.tack) return;
      const ti = panels.findIndex((q) => q.panelId === part.tack!.to);
      if (ti < 0) return;
      const tp = panels[ti]!, tmap = this.maps[ti]!;
      const P = (i: number) => [this.x0[i * 3]!, this.x0[i * 3 + 1]!, this.x0[i * 3 + 2]!];
      for (const v of part.tack.vertices) {
        const p = this.maps[pi]![v]!;
        const pp = P(p);
        let best: Tack | null = null;
        let bestD = 3;
        for (let t = 0; t < tp.indices.length; t += 3) {
          const a = tmap[tp.indices[t]!]!, b = tmap[tp.indices[t + 1]!]!, c = tmap[tp.indices[t + 2]!]!;
          if (a === p || b === p || c === p) continue;
          const A = P(a), B = P(b), C = P(c);
          // Cheap reject: far from the triangle's first vertex.
          if (Math.abs(A[1]! - pp[1]!) > 4 || Math.abs(A[0]! - pp[0]!) > 4) continue;
          const [u, vv, w] = closestBary(pp, A, B, C);
          const q = [A[0]! * u + B[0]! * vv + C[0]! * w, A[1]! * u + B[1]! * vv + C[1]! * w, A[2]! * u + B[2]! * vv + C[2]! * w];
          const d = Math.hypot(pp[0]! - q[0]!, pp[1]! - q[1]!, pp[2]! - q[2]!);
          if (d < bestD) {
            bestD = d;
            best = { p, a, b, c, u, v: vv, w, rest: d };
          }
        }
        if (best) this.tacks.push(best);
      }
    });

    // ── pins: the band of body fabric resting on the hanger. Worn by a human nothing is pinned; the
    // same band (neck → shoulder) only seeds the tethers, which stop the hanging fabric over-stretching. ──
    const anchors = build.anchors;
    const seed = new Uint8Array(n);
    if (anchors && humanSupport) {
      const fit = HumanBody.fit(build);
      this.human = fit.body;
      this.armFrom = fit.startArmDeg;
      this.armTo = fit.body.pose.armDeg;
      this.human.setPose({ armDeg: this.armFrom });
    } else if (build.waist && humanSupport) {
      // Bottoms worn: the wearer's hips and legs (no arms to lower).
      this.human = HumanBody.lower(build);
    } else if (anchors && !this.opts.goal) {
      // On the hanger: invisible flat arms inside the sleeves (no body) hold them out as built.
      this.human = HumanBody.hanger(build);
    }
    // Worn on a model body: the cloth starts just outside it (rest lengths stay those of the build) and its
    // shape memory holds that placed shape, not one inside the body.
    const built = this.x0.slice(); // trims bind to the shape they were built on
    if (anchors && humanSupport && this.human?.placeOutside(this.x, this.isSleeve)) (this.prev.set(this.x), this.x0.set(this.x));
    if (anchors) {
      const [hx, hy] = anchors.hps;
      // Pinned along the hanger; on dropped shoulders the cloth past the hanger end falls over it.
      const [tx, ty] = anchors.hangerTip ?? anchors.shoulderTip;
      const reach = tx - 1.2;
      for (let p = 0; p < n; p++) {
        const ax = Math.abs(this.x0[p * 3]!);
        const y = this.x0[p * 3 + 1]!;
        if (ax > reach || !this.isBody[p]) continue;
        const lineY = ax <= hx ? hy : hy + ((ty - hy) * (ax - hx)) / Math.max(tx - hx, 1e-6);
        if (y > lineY - this.opts.pinBand) {
          seed[p] = 1;
          if (!humanSupport) this.invMass[p] = 0;
        }
      }
    }

    // Bottoms: the waistband's top edge is held (clip hanger, or the elastic gripping the waist).
    if (build.waist) {
      const top = build.waist.topY;
      panels.forEach((part, pi) => {
        if (part.panelId !== 'waistband') return;
        for (const p of this.maps[pi]!)
          if (this.x0[p * 3 + 1]! > top - 0.3) {
            seed[p] = 1;
            this.invMass[p] = 0;
          }
      });
    }

    // ── tethers: geodesic distance (Dijkstra over edges + stitches) to the nearest pinned particle ──
    this.tetherPin = new Int32Array(n).fill(-1);
    this.tetherLen = new Float32Array(n).fill(Infinity);
    const adj: number[][] = Array.from({ length: n }, () => []);
    const link = (i: number, j: number) => {
      adj[i]!.push(j);
      adj[j]!.push(i);
    };
    for (let e = 0; e < this.edges.length; e += 2) link(this.edges[e]!, this.edges[e + 1]!);
    for (const s of this.stitches) {
      link(s.p, s.a);
      link(s.p, s.b);
    }
    const heap = new MinHeap();
    for (let p = 0; p < n; p++)
      if (seed[p]) {
        this.tetherLen[p] = 0;
        this.tetherPin[p] = p;
        heap.push(0, p);
      }
    while (heap.size) {
      const [d, p] = heap.pop()!;
      if (d > this.tetherLen[p]!) continue;
      for (const q of adj[p]!) {
        const nd = d + this.dist0(p, q);
        if (nd < this.tetherLen[q]!) {
          this.tetherLen[q] = nd;
          this.tetherPin[q] = this.tetherPin[p]!;
          heap.push(nd, q);
        }
      }
    }

    // A rib (cuff, band, collar) and the piece it is sewn to are not collided: the rib grips that piece's
    // gathered edge, leaving no room between them for a gap.
    {
      const P = panels.length;
      this.pieceFree = new Uint8Array(P * P);
      const rib = panels.map((p) => /cuff|band|rib|collar/.test(p.panelId ?? ''));
      const owners: number[][] = Array.from({ length: n }, () => []);
      panels.forEach((_, pi) => {
        for (const q of this.maps[pi]!) if (!owners[q]!.includes(pi)) owners[q]!.push(pi);
      });
      const sew = (i: number, j: number) => {
        if (i === j || !(rib[i] || rib[j])) return;
        this.pieceFree[i * P + j] = this.pieceFree[j * P + i] = 1;
      };
      for (const o of owners) for (const i of o) for (const j of o) sew(i, j);
      for (const st of this.stitches) for (const i of owners[st.p]!) for (const j of owners[st.a]!) sew(i, j);
    }

    // ── self-collision: neighbours on the same surface (three steps along the mesh or across a seam) are
    // the stretch / bend constraints' job; every other particle is kept off every other triangle. ──
    this.scNear = new Set<number>();
    const rings = 3;
    for (let p = 0; p < n; p++) {
      let front = [p];
      const seen = new Set<number>([p]);
      for (let k = 0; k < rings; k++) {
        const nextF: number[] = [];
        for (const q of front)
          for (const r of adj[q]!)
            if (!seen.has(r)) {
              seen.add(r);
              nextF.push(r);
              if (r > p) this.scNear.add(p * n + r);
            }
        front = nextF;
      }
    }

    // ── goal springs: stiff at the hanger, looser with geodesic distance toward the free edges ──
    this.goalK = new Float32Array(this.opts.goal ? n : 0);
    if (this.opts.goal) this.setGoalSprings(this.opts.goal);
    if (!this.opts.goal && (this.opts.memory ?? 0) > 0) {
      this.memK = new Float32Array(n);
      for (let p = 0; p < n; p++) if (this.isBody[p]) this.memK[p] = this.opts.memory!;
      // Collars are interfaced: they hold their built shape (crisp fold and points) instead of crumpling.
      panels.forEach((part, pi) => part.panelId === 'collar' && this.maps[pi]!.forEach((p) => (this.memK[p] = Math.max(this.memK[p]!, 1500))));
    }

    // ── torso proxy: an elliptic cylinder slightly inside the body section, below the hanger ──
    this.proxy = null;
    if (anchors && !humanSupport) {
      let maxX = 0,
        maxZ = 0;
      const torsoTop = anchors.shoulderTip[1] - 12;
      panels.forEach((part, pi) => {
        if (part.panelId !== 'front' && part.panelId !== 'back') return;
        const map = this.maps[pi]!;
        for (let v = 0; v < map.length; v++) {
          const p = map[v]!;
          if (this.x0[p * 3 + 1]! > torsoTop) continue;
          maxX = Math.max(maxX, Math.abs(this.x0[p * 3]!));
          maxZ = Math.max(maxZ, Math.abs(this.x0[p * 3 + 2]!));
        }
      });
      if (maxX > 0)
        this.proxy = {
          a: maxX * 0.9,
          b: Math.max(1.5, maxZ * 0.55),
          // Below the part of a dropped shoulder that falls past the hanger end (it rests on nothing).
          topY: anchors.shoulderTip[1] - 4 - 1.5 * Math.max(0, anchors.shoulderTip[0] - (anchors.hangerTip ?? anchors.shoulderTip)[0]),
        };
    }

    // Local frame per particle: normal + tangent toward one edge neighbour (trims rotate with the cloth).
    this.nbr = new Int32Array(n).fill(-1);
    for (let e = 0; e < this.edges.length; e += 2) {
      const a = this.edges[e]!,
        b = this.edges[e + 1]!;
      if (this.nbr[a] === -1) this.nbr[a] = b;
      if (this.nbr[b] === -1) this.nbr[b] = a;
    }
    this.updateNormals();
    this.n0 = this.normals.slice();
    const frame = new Float32Array(9);

    // ── bind trims (rib / hems / cuffs) to a weighted blend of nearby particles so they ride along
    // smoothly; a single nearest particle per vertex makes neighbouring trim vertices jump apart. ──
    this.trimBinding = [];
    const K = TRIM_K;
    const placketMask = new Uint8Array(n);
    panels.forEach((part, pi) => part.panelId === 'placket' && this.maps[pi]!.forEach((p) => (placketMask[p] = 1)));
    build.parts.forEach((part, pi) => {
      if (part.kind !== 'trim') return;
      if (part.sweep) {
        this.bindSweep(pi, part.sweep, built);
        return;
      }
      const nv = part.positions.length / 3;
      const particle = new Int32Array(nv * K);
      const weight = new Float32Array(nv * K);
      const local = new Float32Array(nv * K * 3);
      const bi = new Int32Array(K),
        bd = new Float64Array(K);
      // Buttons are rigid: every vertex rides on the placket particles nearest the button's centre (vertex 0).
      const rigid = part.id.startsWith('button-') && placketMask.some((m) => m === 1);
      for (let v = 0; v < nv; v++) {
        const px = part.positions[v * 3]!,
          py = part.positions[v * 3 + 1]!,
          pz = part.positions[v * 3 + 2]!;
        const sx = part.positions[rigid ? 0 : v * 3]!,
          sy = part.positions[rigid ? 1 : v * 3 + 1]!,
          sz = part.positions[rigid ? 2 : v * 3 + 2]!;
        bd.fill(Infinity);
        bi.fill(0);
        for (let p = 0; p < n; p++) {
          if (rigid && !placketMask[p]) continue;
          const dx = built[p * 3]! - sx,
            dy = built[p * 3 + 1]! - sy,
            dz = built[p * 3 + 2]! - sz;
          const d = dx * dx + dy * dy + dz * dz;
          if (d >= bd[K - 1]!) continue;
          let k = K - 1;
          while (k > 0 && bd[k - 1]! > d) {
            bd[k] = bd[k - 1]!;
            bi[k] = bi[k - 1]!;
            k--;
          }
          bd[k] = d;
          bi[k] = p;
        }
        let sum = 0;
        for (let k = 0; k < K; k++) sum += weight[v * K + k] = 1 / (Math.sqrt(bd[k]!) + 0.6);
        for (let k = 0; k < K; k++) {
          const q = bi[k]!;
          particle[v * K + k] = q;
          weight[v * K + k] = weight[v * K + k]! / sum;
          // Offset of the trim vertex in the particle's rest frame.
          this.frameAt(q, built, frame);
          const ox = px - built[q * 3]!,
            oy = py - built[q * 3 + 1]!,
            oz = pz - built[q * 3 + 2]!;
          for (let c = 0; c < 3; c++) local[(v * K + k) * 3 + c] = ox * frame[c * 3]! + oy * frame[c * 3 + 1]! + oz * frame[c * 3 + 2]!;
        }
      }
      this.trimBinding.push({ part: pi, particle, weight, local });
    });

    this.updateNormals();
  }

  /** Change solver settings at runtime (e.g. fewer substeps for real-time animation). */
  configure(o: Partial<DrapeOptions>) {
    this.opts = { ...this.opts, ...o };
    if (o.goal && this.goalK.length) this.setGoalSprings(o.goal);
  }

  /**
   * Make the current (settled) drape the rest pose: from now on gravity is implicit in that pose and
   * goal springs pull the cloth back to it, so turning or wind make it lag and settle back.
   */
  adoptRestPose(goal: { near: number; far: number }) {
    this.goalPos.set(this.x);
    this.bindLimbs();
    this.memK = new Float32Array(0);
    if (this.goalK.length !== this.particleCount) this.goalK = new Float32Array(this.particleCount);
    this.armFrom = this.armTo;
    this.v.fill(0);
    this.configure({ goal, gravity: 0 });
  }

  /** Hand grab: cloth near the grabbed point follows the pointer, weight falling off with distance. */
  private held: { idx: Int32Array; w: Float32Array; off: Float32Array; target: [number, number, number] } | null = null;

  /**
   * Grab the cloth at `at` (garment cm). Takes the nearest particle and the same layer of cloth around
   * it within `radius` (normals facing the same way, so the back of a sleeve is not lifted with the
   * front). Returns the number of particles held.
   */
  grab(at: [number, number, number], radius = 4): number {
    const { x, normals: nrm } = this;
    let p0 = -1, best = Infinity;
    for (let p = 0; p < this.particleCount; p++) {
      const d = (x[p * 3]! - at[0]) ** 2 + (x[p * 3 + 1]! - at[1]) ** 2 + (x[p * 3 + 2]! - at[2]) ** 2;
      if (d < best) (best = d), (p0 = p);
    }
    if (p0 < 0 || best > 36) return 0;
    const c: [number, number, number] = [x[p0 * 3]!, x[p0 * 3 + 1]!, x[p0 * 3 + 2]!];
    const n0 = [nrm[p0 * 3]!, nrm[p0 * 3 + 1]!, nrm[p0 * 3 + 2]!];
    const idx: number[] = [], w: number[] = [], off: number[] = [];
    for (let p = 0; p < this.particleCount; p++) {
      if (this.invMass[p] === 0) continue;
      const dx = x[p * 3]! - c[0], dy = x[p * 3 + 1]! - c[1], dz = x[p * 3 + 2]! - c[2];
      const d = Math.hypot(dx, dy, dz);
      if (d > radius) continue;
      if (nrm[p * 3]! * n0[0]! + nrm[p * 3 + 1]! * n0[1]! + nrm[p * 3 + 2]! * n0[2]! < 0.2) continue;
      const u = 1 - d / radius;
      idx.push(p), w.push(u * u * (3 - 2 * u)), off.push(dx, dy, dz);
    }
    this.held = idx.length ? { idx: Int32Array.from(idx), w: Float32Array.from(w), off: Float32Array.from(off), target: c } : null;
    return idx.length;
  }

  /** Move the grabbed point (garment cm). */
  dragTo(to: [number, number, number]) {
    if (this.held) this.held.target = to;
  }

  get grabbing() {
    return !!this.held;
  }

  /** Let go. `keep`: the cloth stays as it was pulled (the current shape becomes the rest pose). */
  release(keep = true) {
    this.held = null;
    if (keep && this.goalK.length) {
      this.goalPos.set(this.x);
      if (this.limbs && !this.walkActive) this.limbs.rest.set(this.x);
      this.v.fill(0);
    }
  }

  /**
   * Walking moves the rest pose with the body ("skinned" goal): pant legs below the hip turn with their
   * leg, sleeves past the shoulder with their arm, and everything rides the bob and sway. The cloth then
   * trails the limbs instead of being pulled back toward the standing pose.
   */
  private limbs: { rest: Float32Array; w: Float32Array; side: Int8Array } | null = null;

  private bindLimbs() {
    const body = this.human;
    if (!body || body.armsOnly) return (this.limbs = null);
    const n = this.particleCount, x = this.x;
    const w = new Float32Array(n), side = new Int8Array(n);
    const { hip, shoulder } = body.walk;
    const ss = (a: number, b: number, v: number) => {
      const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    for (let p = 0; p < n; p++) {
      const px = x[p * 3]!, py = x[p * 3 + 1]!;
      side[p] = px >= 0 ? 1 : -1;
      // Legs: fading out toward the centre line, where the crotch seam joins both legs.
      if (hip) w[p] = ss(hip[1] + 2, hip[1] - 14, py) * ss(0.5, Math.max(hip[0] * 0.8, 2), Math.abs(px));
      else if (this.isSleeve[p]) w[p] = ss(shoulder[0] - 2, shoulder[0] + 6, Math.abs(px));
    }
    this.limbs = { rest: x.slice(), w, side };
  }

  private skinGoal() {
    const L = this.limbs, body = this.human;
    if (!L || !body) return;
    const { arm, leg, bob, sway, hip, shoulder } = body.walk;
    const P = hip ?? shoulder, deg = hip ? leg : arm;
    const g = this.goalPos, r = L.rest;
    for (let p = 0; p < this.particleCount; p++) {
      const i = p * 3;
      let y = r[i + 1]!, z = r[i + 2]!;
      const wt = L.w[p]!;
      if (wt > 0 && deg !== 0) {
        // Forward swing of a limb hanging below its pivot (about the x axis through the pivot).
        const t = (-L.side[p]! * deg * wt * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
        const dy = y - P[1], dz = z - P[2];
        y = P[1] + dy * c - dz * sn;
        z = P[2] + dy * sn + dz * c;
      }
      g[i] = r[i]! + sway;
      g[i + 1] = y + bob;
      g[i + 2] = z;
    }
  }

  private applyGrab() {
    const g = this.held;
    if (!g) return;
    const x = this.x;
    for (let k = 0; k < g.idx.length; k++) {
      const i = g.idx[k]! * 3, w = g.w[k]!;
      x[i] = x[i]! + (g.target[0] + g.off[k * 3]! - x[i]!) * w;
      x[i + 1] = x[i + 1]! + (g.target[1] + g.off[k * 3 + 1]! - x[i + 1]!) * w;
      x[i + 2] = x[i + 2]! + (g.target[2] + g.off[k * 3 + 2]! - x[i + 2]!) * w;
    }
  }

  /** Walk in place (worn): arm swing, leg stride and body bob, eased in and out. */
  walking = false;
  private walkAmp = 0;
  /** Multiplier on the goal (rest-pose) springs; eased down while walking. */
  private goalScale = 1;
  private walkPhase = 0;

  setWalking(on: boolean) {
    this.walking = on && !!this.human && !this.human.armsOnly;
  }

  /** Still moving the body (walking, or easing back to standing). */
  get walkActive() {
    return this.walking || this.walkAmp > 0;
  }

  private stepWalk(h: number) {
    const body = this.human;
    if (!body || body.armsOnly || (!this.walking && this.walkAmp === 0)) return;
    // ~1 stride pair per second; ease in / out over ~0.6 s so the cloth isn't jerked.
    this.walkAmp = this.walking ? Math.min(1, this.walkAmp + h / 0.6) : Math.max(0, this.walkAmp - h / 0.6);
    this.walkPhase += h * 2 * Math.PI * 0.95;
    const sn = Math.sin(this.walkPhase), a = this.walkAmp * this.walkAmp * (3 - 2 * this.walkAmp);
    // Exaggerated runway walk: big opposite arm swing and stride, the body highest mid-stance (twice per
    // cycle) and lowest at heel strike, and swaying over the standing leg (once per cycle).
    body.setWalk(38 * sn * a, 22 * sn * a, (Math.abs(Math.cos(this.walkPhase)) - 0.64) * 3.6 * a, 1.8 * Math.cos(this.walkPhase) * a);
    // The rest pose walks with the body; slightly looser springs so the cloth swings and trails.
    this.skinGoal();
    this.goalScale = 1 - 0.45 * a;
  }

  /** Arms finished lowering (human support). */
  get posed() {
    return !this.human || this.armFrom === this.armTo;
  }

  /** Goal-spring stiffness: `near` at the supported band, `far` at the free edges. */
  private setGoalSprings({ near, far }: { near: number; far: number }) {
    const n = this.particleCount;
    let maxL = 0;
    for (let p = 0; p < n; p++) if (Number.isFinite(this.tetherLen[p]!)) maxL = Math.max(maxL, this.tetherLen[p]!);
    for (let p = 0; p < n; p++) {
      const s = Number.isFinite(this.tetherLen[p]!) && maxL > 0 ? this.tetherLen[p]! / maxL : 1;
      const e = s * s * (3 - 2 * s);
      this.goalK[p] = near + (far - near) * e;
    }
  }

  // ── cloth self-collision (spatial hash) ──
  private sc: { head: Int32Array; next: Int32Array; item: Int32Array; last: Float32Array; plane: Float32Array; box: Float32Array } | null = null;
  /** Particle pairs (p·n + q, p < q) that self-collision leaves alone: mesh / seam neighbours. */
  private scNear!: Set<number>;

  /**
   * Cloth can't pass through cloth: every particle is kept at least `d` off every triangle of the other
   * pattern pieces (except within three steps of it along the mesh or across a seam), on the side it was on
   * at the last pass — or, for layers that lie together in the built shape (a pocket on the front), on
   * its built side at its built distance. The push is shared by inverse mass between the particle and
   * the triangle's corners (pinned particles do not move), and half the relative sliding is removed
   * (cloth on cloth has friction).
   */
  private selfCollide(d: number) {
    const n = this.particleCount, x = this.x, x0 = this.goalPos, w = this.invMass, tris = this.tris, near = this.scNear;
    const T = tris.length / 3, nPieces = Math.round(Math.sqrt(this.pieceFree.length));
    const cs = Math.max(2 * d, this.spacing * 1.5);
    if (!this.sc) {
      const size = 1 << Math.ceil(Math.log2(Math.max(8 * T, 16)));
      this.sc = { head: new Int32Array(size), next: new Int32Array(16 * T), item: new Int32Array(16 * T), last: Float32Array.from(x), plane: new Float32Array(T * 4), box: new Float32Array(T * 6) };
    }
    const sc = this.sc;
    const mask = sc.head.length - 1;
    const hash = (i: number, j: number, k: number) => (Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791)) & mask;
    sc.head.fill(-1);
    // Each triangle's plane (unit normal, offset) and box grown by d, binned into the grid.
    const plane = sc.plane, box = sc.box;
    let m = 0;
    for (let t = 0; t < T; t++) {
      const a = tris[t * 3]! * 3, b = tris[t * 3 + 1]! * 3, c = tris[t * 3 + 2]! * 3;
      {
        const e1x = x[b]! - x[a]!, e1y = x[b + 1]! - x[a + 1]!, e1z = x[b + 2]! - x[a + 2]!;
        const e2x = x[c]! - x[a]!, e2y = x[c + 1]! - x[a + 1]!, e2z = x[c + 2]! - x[a + 2]!;
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz) || 1e-30;
        plane[t * 4] = nx / nl;
        plane[t * 4 + 1] = ny / nl;
        plane[t * 4 + 2] = nz / nl;
        plane[t * 4 + 3] = nl < 1e-9 ? NaN : (nx * x[a]! + ny * x[a + 1]! + nz * x[a + 2]!) / nl;
        box[t * 6] = Math.min(x[a]!, x[b]!, x[c]!) - d;
        box[t * 6 + 1] = Math.max(x[a]!, x[b]!, x[c]!) + d;
        box[t * 6 + 2] = Math.min(x[a + 1]!, x[b + 1]!, x[c + 1]!) - d;
        box[t * 6 + 3] = Math.max(x[a + 1]!, x[b + 1]!, x[c + 1]!) + d;
        box[t * 6 + 4] = Math.min(x[a + 2]!, x[b + 2]!, x[c + 2]!) - d;
        box[t * 6 + 5] = Math.max(x[a + 2]!, x[b + 2]!, x[c + 2]!) + d;
      }
      const i0 = Math.floor(box[t * 6]! / cs), i1 = Math.floor(box[t * 6 + 1]! / cs);
      const j0 = Math.floor(box[t * 6 + 2]! / cs), j1 = Math.floor(box[t * 6 + 3]! / cs);
      const k0 = Math.floor(box[t * 6 + 4]! / cs), k1 = Math.floor(box[t * 6 + 5]! / cs);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++)
          for (let k = k0; k <= k1; k++) {
            if (m >= sc.item.length) {
              const grow = (u: Int32Array) => {
                const g = new Int32Array(u.length * 2);
                g.set(u);
                return g;
              };
              sc.item = grow(sc.item);
              sc.next = grow(sc.next);
            }
            const h = hash(i, j, k);
            sc.item[m] = t;
            sc.next[m] = sc.head[h]!;
            sc.head[h] = m++;
          }
    }
    const last = sc.last, prev = this.prev;
    const mu = 0.5;
    for (let p = 0; p < n; p++) {
      const pi = p * 3;
      if (w[p] === 0) continue;
      const myPiece = this.piece[p]!;
      for (let e = sc.head[hash(Math.floor(x[pi]! / cs), Math.floor(x[pi + 1]! / cs), Math.floor(x[pi + 2]! / cs))]!; e !== -1; e = sc.next[e]!) {
        const t = sc.item[e]!;
        // Piece against piece only: a piece folding on itself is left to its bend constraints (colliding it
        // too crumples sleeves and the flat hanging sleeve tube).
        const tp = this.triPiece[t]!;
        if (tp === myPiece || this.pieceFree[myPiece * nPieces + tp]) continue;
        const px = x[pi]!, py = x[pi + 1]!, pz = x[pi + 2]!;
        // Cheap rejections first: outside the grown box, or farther than d from the plane.
        const t6 = t * 6;
        if (px < box[t6]! || px > box[t6 + 1]! || py < box[t6 + 2]! || py > box[t6 + 3]! || pz < box[t6 + 4]! || pz > box[t6 + 5]!) continue;
        const t4 = t * 4;
        const nx = plane[t4]!, ny = plane[t4 + 1]!, nz = plane[t4 + 2]!;
        const s = px * nx + py * ny + pz * nz - plane[t4 + 3]!;
        if (!(s <= d && s >= -d)) continue;
        const A = tris[t * 3]!, B = tris[t * 3 + 1]!, C = tris[t * 3 + 2]!;
        if (A === p || B === p || C === p) continue;
        const a = A * 3, b = B * 3, c = C * 3;
        const e1x = x[b]! - x[a]!, e1y = x[b + 1]! - x[a + 1]!, e1z = x[b + 2]! - x[a + 2]!;
        const e2x = x[c]! - x[a]!, e2y = x[c + 1]! - x[a + 1]!, e2z = x[c + 2]! - x[a + 2]!;
        const vx = px - x[a]!, vy = py - x[a + 1]!, vz = pz - x[a + 2]!;
        // Over the triangle (barycentric coordinates of the projection)?
        const d00 = e1x * e1x + e1y * e1y + e1z * e1z, d01 = e1x * e2x + e1y * e2y + e1z * e2z, d11 = e2x * e2x + e2y * e2y + e2z * e2z;
        const d20 = vx * e1x + vy * e1y + vz * e1z, d21 = vx * e2x + vy * e2y + vz * e2z;
        const den = d00 * d11 - d01 * d01;
        if (den < 1e-12) continue;
        const bv = (d11 * d20 - d01 * d21) / den, bw = (d00 * d21 - d01 * d20) / den, bu = 1 - bv - bw;
        if (bu < -0.02 || bv < -0.02 || bw < -0.02) continue;
        // Its own neighbourhood folds and bends under the stretch / bend constraints.
        if (near.has(p < A ? p * n + A : A * n + p) || near.has(p < B ? p * n + B : B * n + p) || near.has(p < C ? p * n + C : C * n + p)) continue;
        // Which side the particle belongs on, and how close it may come.
        const r1x = x0[b]! - x0[a]!, r1y = x0[b + 1]! - x0[a + 1]!, r1z = x0[b + 2]! - x0[a + 2]!;
        const r2x = x0[c]! - x0[a]!, r2y = x0[c + 1]! - x0[a + 1]!, r2z = x0[c + 2]! - x0[a + 2]!;
        let mx = r1y * r2z - r1z * r2y, my = r1z * r2x - r1x * r2z, mz = r1x * r2y - r1y * r2x;
        const ml = Math.hypot(mx, my, mz) || 1;
        mx /= ml;
        my /= ml;
        mz /= ml;
        const wx = x0[pi]! - x0[a]!, wy = x0[pi + 1]! - x0[a + 1]!, wz = x0[pi + 2]! - x0[a + 2]!;
        const s0 = wx * mx + wy * my + wz * mz;
        const lat = Math.hypot(wx - s0 * mx, wy - s0 * my, wz - s0 * mz);
        let sign: number,
          gap = d;
        if (Math.abs(s0) < d && lat < 2 * this.spacing) {
          // Layers built lying together: keep their built order and spacing (coincident ones are sewn flat).
          if (Math.abs(s0) < 0.05) continue;
          sign = Math.sign(s0);
          gap = Math.abs(s0) * 0.9;
        } else {
          // Otherwise the side it was on at the last pass (it cannot have crossed unseen since).
          const lx = last[pi]! - last[a]!, ly = last[pi + 1]! - last[a + 1]!, lz = last[pi + 2]! - last[a + 2]!;
          const f1x = last[b]! - last[a]!, f1y = last[b + 1]! - last[a + 1]!, f1z = last[b + 2]! - last[a + 2]!;
          const f2x = last[c]! - last[a]!, f2y = last[c + 1]! - last[a + 1]!, f2z = last[c + 2]! - last[a + 2]!;
          const sl = lx * (f1y * f2z - f1z * f2y) + ly * (f1z * f2x - f1x * f2z) + lz * (f1x * f2y - f1y * f2x);
          sign = sl === 0 ? Math.sign(s) || 1 : Math.sign(sl);
        }
        const depth = gap - sign * s;
        if (depth <= 0) continue;
        const wp = w[p]!, wa = w[A]!, wb = w[B]!, wc = w[C]!;
        const W = wp + bu * bu * wa + bv * bv * wb + bw * bw * wc;
        if (W < 1e-9) continue;
        const k = depth / W;
        // Friction: the particle's sliding over the triangle this substep.
        const rvx = px - prev[pi]! - (bu * (x[a]! - prev[a]!) + bv * (x[b]! - prev[b]!) + bw * (x[c]! - prev[c]!));
        const rvy = py - prev[pi + 1]! - (bu * (x[a + 1]! - prev[a + 1]!) + bv * (x[b + 1]! - prev[b + 1]!) + bw * (x[c + 1]! - prev[c + 1]!));
        const rvz = pz - prev[pi + 2]! - (bu * (x[a + 2]! - prev[a + 2]!) + bv * (x[b + 2]! - prev[b + 2]!) + bw * (x[c + 2]! - prev[c + 2]!));
        const rn = rvx * nx + rvy * ny + rvz * nz;
        const ox = sign * nx * k - ((rvx - rn * nx) * mu) / W;
        const oy = sign * ny * k - ((rvy - rn * ny) * mu) / W;
        const oz = sign * nz * k - ((rvz - rn * nz) * mu) / W;
        x[pi] = px + ox * wp;
        x[pi + 1] = py + oy * wp;
        x[pi + 2] = pz + oz * wp;
        const qa = wa * bu, qb = wb * bv, qc = wc * bw;
        x[a] = x[a]! - ox * qa;
        x[a + 1] = x[a + 1]! - oy * qa;
        x[a + 2] = x[a + 2]! - oz * qa;
        x[b] = x[b]! - ox * qb;
        x[b + 1] = x[b + 1]! - oy * qb;
        x[b + 2] = x[b + 2]! - oz * qb;
        x[c] = x[c]! - ox * qc;
        x[c + 1] = x[c + 1]! - oy * qc;
        x[c + 2] = x[c + 2]! - oz * qc;
        // Inelastic contact: the push neither launches the layers apart nor lets them keep closing in. The
        // previous positions shift so the pair's speed along the normal ends at zero (or stays, if parting).
        const kp = (depth + Math.min(0, sign * rn)) / W;
        const sx = sign * nx * kp, sy = sign * ny * kp, sz = sign * nz * kp;
        prev[pi] = prev[pi]! + sx * wp;
        prev[pi + 1] = prev[pi + 1]! + sy * wp;
        prev[pi + 2] = prev[pi + 2]! + sz * wp;
        prev[a] = prev[a]! - sx * qa;
        prev[a + 1] = prev[a + 1]! - sy * qa;
        prev[a + 2] = prev[a + 2]! - sz * qa;
        prev[b] = prev[b]! - sx * qb;
        prev[b + 1] = prev[b + 1]! - sy * qb;
        prev[b + 2] = prev[b + 2]! - sz * qb;
        prev[c] = prev[c]! - sx * qc;
        prev[c + 1] = prev[c + 1]! - sy * qc;
        prev[c + 2] = prev[c + 2]! - sz * qc;
      }
    }
    last.set(x);
  }

  /** Mean rest edge length (cm): the cloth's particle spacing. */
  private get spacing() {
    if (this._spacing === 0) {
      let sum = 0;
      for (let e = 0; e < this.edgeRest.length; e++) sum += this.edgeRest[e]!;
      this._spacing = this.edgeRest.length ? sum / this.edgeRest.length : 1;
    }
    return this._spacing;
  }
  private _spacing = 0;

  /** Number of pinned particles (hanger contact). */
  get pinnedCount() {
    let c = 0;
    for (let p = 0; p < this.particleCount; p++) if (this.invMass[p] === 0) c++;
    return c;
  }

  /** Advance the simulation by `dt` seconds (split into substeps). */
  step(dt: number) {
    const sub = this.opts.substeps;
    const h = dt / sub;
    const n = this.particleCount;
    const g = this.opts.gravity;
    const keep = Math.pow(1 - Math.min(0.99, this.opts.damping), h);
    const { x, prev, v, invMass } = this;
    for (let s = 0; s < sub; s++) {
      this.time += h;
      if (this.human && this.armFrom !== this.armTo) {
        const u = Math.min(1, this.time / Math.max(this.opts.armSeconds, 1e-3));
        this.human.setPose({
          armDeg: this.armFrom + (this.armTo - this.armFrom) * u * u * (3 - 2 * u),
        });
        if (u >= 1) this.armFrom = this.armTo;
      }
      this.human?.advance(this.time);
      this.stepWalk(h);
      let wx = 0,
        wy = 0,
        wz = 0,
        gust = 0;
      if (this.wind && this.wind.strength > 0) {
        const [dx, dy, dz] = this.wind.dir;
        const len = Math.hypot(dx, dy, dz) || 1;
        gust = this.wind.strength * (0.65 + 0.35 * Math.sin(this.time * 1.9) * Math.sin(this.time * 0.73 + 1));
        wx = dx / len;
        wy = dy / len;
        wz = dz / len;
      }
      for (let p = 0; p < n; p++) {
        const i = p * 3;
        prev[i] = x[i]!;
        prev[i + 1] = x[i + 1]!;
        prev[i + 2] = x[i + 2]!;
        if (invMass[p] === 0) continue;
        v[i + 1] = v[i + 1]! - g * h;
        if (this.goalK.length) {
          const k = this.goalK[p]! * h * this.goalScale;
          const gp = this.goalPos;
          v[i] = v[i]! + (gp[i]! - x[i]!) * k;
          v[i + 1] = v[i + 1]! + (gp[i + 1]! - x[i + 1]!) * k;
          v[i + 2] = v[i + 2]! + (gp[i + 2]! - x[i + 2]!) * k;
        } else if (this.memK.length) {
          const k = this.memK[p]! * h;
          const x0 = this.x0;
          v[i] = v[i]! + (x0[i]! - x[i]!) * k;
          v[i + 1] = v[i + 1]! + (x0[i + 1]! - x[i + 1]!) * k;
          v[i + 2] = v[i + 2]! + (x0[i + 2]! - x[i + 2]!) * k;
        }
        const { omega: om, alpha: al } = this.spin;
        if (om !== 0 || al !== 0) {
          const px = x[i]!,
            pz = x[i + 2]!;
          // Euler (−α×r) + centrifugal (ω²r⊥) + Coriolis (−2ω×v), with ω along +Y.
          v[i] = v[i]! + (-al * pz + om * om * px - 2 * om * v[i + 2]!) * h;
          v[i + 2] = v[i + 2]! + (al * px + om * om * pz + 2 * om * v[i]!) * h;
        }
        if (gust) {
          // Wind acts as pressure on the fabric facing it, with spatial flutter.
          const nx = this.normals[i]!,
            ny = this.normals[i + 1]!,
            nz = this.normals[i + 2]!;
          const facing = Math.abs(nx * wx + ny * wy + nz * wz);
          const flutter = 0.6 + 0.4 * Math.sin(this.time * 6.1 + x[i + 1]! * 0.21 + x[i]! * 0.13);
          const a = gust * (0.35 + facing) * flutter * h;
          v[i] = v[i]! + wx * a;
          v[i + 1] = v[i + 1]! + wy * a;
          v[i + 2] = v[i + 2]! + wz * a;
        }
        x[i] = x[i]! + v[i]! * h;
        x[i + 1] = x[i + 1]! + v[i + 1]! * h;
        x[i + 2] = x[i + 2]! + v[i + 2]! * h;
      }
      this.applyGrab();
      for (let it = 0; it < this.opts.stretchIterations; it++) {
        this.solveDistances(this.edges, this.edgeRest, 1);
        this.solveStitches();
        this.solveTacks();
      }
      this.solveDistances(this.bends, this.bendRest, this.opts.bendStiffness);
      this.solveOpen();
      this.solveTethers();
      // Cloth against cloth twice a frame (and on the last substep): contacts change slowly next to the solve.
      if (this.opts.selfCollision > 0 && (s % 6 === 5 || s === sub - 1)) this.selfCollide(this.opts.selfCollision);
      this.collide();
      let speed = 0;
      for (let p = 0; p < n; p++) {
        const i = p * 3;
        v[i] = ((x[i]! - prev[i]!) / h) * keep;
        v[i + 1] = ((x[i + 1]! - prev[i + 1]!) / h) * keep;
        v[i + 2] = ((x[i + 2]! - prev[i + 2]!) / h) * keep;
        speed += Math.hypot(v[i]!, v[i + 1]!, v[i + 2]!);
      }
      this.meanSpeed = speed / n;
      if (gust && s === sub - 1) this.updateNormals();
    }
    this.updateNormals();
  }

  /** Run until the cloth settles (or `maxSeconds` of simulated time elapse). */
  settle(maxSeconds = 4, frameDt = 1 / 60, threshold = 0.5) {
    for (let t = 0; t < maxSeconds; t += frameDt) {
      this.step(frameDt);
      if (t > 0.5 && this.meanSpeed < threshold) break;
    }
  }

  /** Write positions + normals for the merged panel geometry (panel parts concatenated in build order). */
  writePanels(positions: Float32Array, normals: Float32Array) {
    let o = 0;
    for (const map of this.maps) {
      for (let v = 0; v < map.length; v++, o += 3) {
        const p = map[v]! * 3;
        positions[o] = this.x[p]!;
        positions[o + 1] = this.x[p + 1]!;
        positions[o + 2] = this.x[p + 2]!;
        normals[o] = this.normals[p]!;
        normals[o + 1] = this.normals[p + 1]!;
        normals[o + 2] = this.normals[p + 2]!;
      }
    }
  }

  /** Write trim positions (trim parts concatenated in build order): ride (and rotate) with the cloth. */
  writeTrims(positions: Float32Array) {
    let o = 0;
    const K = TRIM_K;
    const f = new Float32Array(9);
    let si = 0, bi = 0;
    for (let pi = 0; pi < this.build.parts.length; pi++) {
      const part = this.build.parts[pi]!;
      if (part.kind !== 'trim') continue;
      const nv = part.positions.length / 3;
      if (part.sweep) {
        this.writeSweep(this.sweeps[si++]!, positions, o);
        o += nv * 3;
        continue;
      }
      const { particle, weight, local } = this.trimBinding[bi++]!;
      for (let v = 0; v < nv; v++, o += 3) {
        let X = 0, Y = 0, Z = 0;
        for (let k = 0; k < K; k++) {
          const q = particle[v * K + k]!, w = weight[v * K + k]!;
          this.frameAt(q, this.x, f);
          const l = (v * K + k) * 3;
          const a = local[l]!, b = local[l + 1]!, c = local[l + 2]!;
          X += (this.x[q * 3]! + a * f[0]! + b * f[3]! + c * f[6]!) * w;
          Y += (this.x[q * 3 + 1]! + a * f[1]! + b * f[4]! + c * f[7]!) * w;
          Z += (this.x[q * 3 + 2]! + a * f[2]! + b * f[5]! + c * f[8]!) * w;
        }
        positions[o] = X;
        positions[o + 1] = Y;
        positions[o + 2] = Z;
      }
    }
  }

  private static readonly SWEEP_K = 3;

  /** Loop point i of a swept trim: blend of nearby particles plus its rest offset. Normal → nrm. */
  private sweepPoint(b: (typeof this.sweeps)[number], i: number, P: Float32Array, N: Float32Array, out: number[], nrm: number[]) {
    const K = DrapeSimulator.SWEEP_K;
    out[0] = out[1] = out[2] = nrm[0] = nrm[1] = nrm[2] = 0;
    for (let k = 0; k < K; k++) {
      const q = b.particle[i * K + k]!, w = b.weight[i * K + k]!;
      out[0] += (P[q * 3]! + b.delta[(i * K + k) * 3]!) * w;
      out[1] += (P[q * 3 + 1]! + b.delta[(i * K + k) * 3 + 1]!) * w;
      out[2] += (P[q * 3 + 2]! + b.delta[(i * K + k) * 3 + 2]!) * w;
      nrm[0] += N[q * 3]! * w;
      nrm[1] += N[q * 3 + 1]! * w;
      nrm[2] += N[q * 3 + 2]! * w;
    }
  }

  /** Orthonormal basis at each loop point: surface normal (⊥ tangent), loop tangent, their cross. */
  private sweepBases(b: (typeof this.sweeps)[number], P: Float32Array, N: Float32Array) {
    const n = b.sweep.loop.length;
    const pts: number[][] = [], nr: number[][] = [];
    for (let i = 0; i < n; i++) {
      const p = [0, 0, 0], m = [0, 0, 0];
      this.sweepPoint(b, i, P, N, p, m);
      pts.push(p);
      nr.push(m);
    }
    // Normals smoothed along the loop (±3 points): the band turns smoothly even where the cloth creases.
    const nrS = nr.map((_, i) => {
      const acc = [0, 0, 0];
      for (let o = -3; o <= 3; o++) {
        const m = nr[(i + o + n) % n]!, w = 4 - Math.abs(o);
        acc[0] = acc[0]! + m[0]! * w;
        acc[1] = acc[1]! + m[1]! * w;
        acc[2] = acc[2]! + m[2]! * w;
      }
      return acc;
    });
    const bases = pts.map((_, i) => {
      const a = pts[(i - 1 + n) % n]!, c = pts[(i + 1) % n]!;
      let tx = c[0]! - a[0]!, ty = c[1]! - a[1]!, tz = c[2]! - a[2]!;
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      const m = nrS[i]!;
      const d = m[0]! * tx + m[1]! * ty + m[2]! * tz;
      let nx = m[0]! - d * tx, ny = m[1]! - d * ty, nz = m[2]! - d * tz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl;
      ny /= nl;
      nz /= nl;
      return [nx, ny, nz, tx, ty, tz, ty * nz - tz * ny, tz * nx - tx * nz, tx * ny - ty * nx];
    });
    return { pts, bases };
  }

  private bindSweep(part: number, sweep: TubeSweep, P: Float32Array = this.x0) {
    const K = DrapeSimulator.SWEEP_K;
    const n = sweep.loop.length;
    const particle = new Int32Array(n * K), weight = new Float32Array(n * K), delta = new Float32Array(n * K * 3);
    const bi = new Int32Array(K), bd = new Float64Array(K);
    for (let i = 0; i < n; i++) {
      const [px, py, pz] = sweep.loop[i]!;
      bd.fill(Infinity);
      for (let p = 0; p < this.particleCount; p++) {
        const dx = P[p * 3]! - px, dy = P[p * 3 + 1]! - py, dz = P[p * 3 + 2]! - pz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d >= bd[K - 1]!) continue;
        let k = K - 1;
        while (k > 0 && bd[k - 1]! > d) {
          bd[k] = bd[k - 1]!;
          bi[k] = bi[k - 1]!;
          k--;
        }
        bd[k] = d;
        bi[k] = p;
      }
      let sum = 0;
      for (let k = 0; k < K; k++) sum += weight[i * K + k] = 1 / (Math.sqrt(bd[k]!) + 0.05);
      for (let k = 0; k < K; k++) {
        const q = bi[k]!;
        particle[i * K + k] = q;
        weight[i * K + k] = weight[i * K + k]! / sum;
        delta[(i * K + k) * 3] = px - P[q * 3]!;
        delta[(i * K + k) * 3 + 1] = py - P[q * 3 + 1]!;
        delta[(i * K + k) * 3 + 2] = pz - P[q * 3 + 2]!;
      }
    }
    const b = { part, sweep, particle, weight, delta, local: new Float32Array(n * 9) };
    // Cross-section axes and offset in the rest basis.
    const { bases } = this.sweepBases(b, this.x0, this.n0);
    for (let i = 0; i < n; i++) {
      const B = bases[i]!, f = sweep.frames[i]!;
      [f.a, f.b, f.offset].forEach((v, r) => {
        for (let c = 0; c < 3; c++) b.local[i * 9 + r * 3 + c] = v[0] * B[c * 3]! + v[1] * B[c * 3 + 1]! + v[2] * B[c * 3 + 2]!;
      });
    }
    this.sweeps.push(b);
  }

  private writeSweep(b: (typeof this.sweeps)[number], out: Float32Array, at: number) {
    const { pts, bases } = this.sweepBases(b, this.x, this.normals);
    const L = b.local;
    const vec = (i: number, r: number): [number, number, number] => {
      const B = bases[i]!, l = i * 9 + r * 3;
      return [0, 1, 2].map((c) => L[l]! * B[c]! + L[l + 1]! * B[3 + c]! + L[l + 2]! * B[6 + c]!) as [number, number, number];
    };
    const frames = pts.map((_, i) => ({ a: vec(i, 0), b: vec(i, 1), offset: vec(i, 2) }));
    sweepTubePositions(pts as [number, number, number][], frames, b.sweep.profile, out, at);
  }

  /** Orthonormal frame (rows: normal, tangent, bitangent) of particle q in positions P. */
  private frameAt(q: number, P: Float32Array, out: Float32Array) {
    const N = this.normals;
    let nx = N[q * 3]!,
      ny = N[q * 3 + 1]!,
      nz = N[q * 3 + 2]!;
    if (P === this.x0) {
      nx = this.n0[q * 3]!;
      ny = this.n0[q * 3 + 1]!;
      nz = this.n0[q * 3 + 2]!;
    }
    const r = this.nbr[q]!;
    let tx = 1,
      ty = 0,
      tz = 0;
    if (r >= 0) {
      tx = P[r * 3]! - P[q * 3]!;
      ty = P[r * 3 + 1]! - P[q * 3 + 1]!;
      tz = P[r * 3 + 2]! - P[q * 3 + 2]!;
    }
    const d = tx * nx + ty * ny + tz * nz;
    tx -= d * nx;
    ty -= d * ny;
    tz -= d * nz;
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl;
    ty /= tl;
    tz /= tl;
    out[0] = nx;
    out[1] = ny;
    out[2] = nz;
    out[3] = tx;
    out[4] = ty;
    out[5] = tz;
    out[6] = ny * tz - nz * ty;
    out[7] = nz * tx - nx * tz;
    out[8] = nx * ty - ny * tx;
  }

  /** Largest relative stretch of any mesh edge (0.02 = 2 %). */
  maxStrain(): number {
    let m = 0;
    for (let e = 0; e < this.edgeRest.length; e++) {
      const r = this.edgeRest[e]!;
      if (r < 1e-6) continue;
      m = Math.max(m, this.dist(this.edges[e * 2]!, this.edges[e * 2 + 1]!) / r - 1);
    }
    return m;
  }

  /** Relative stretch at quantile `q` over all mesh edges (0.99 → 99th percentile). */
  strainQuantile(q: number): number {
    const st: number[] = [];
    for (let e = 0; e < this.edgeRest.length; e++) {
      const r = this.edgeRest[e]!;
      if (r > 1e-6) st.push(this.dist(this.edges[e * 2]!, this.edges[e * 2 + 1]!) / r - 1);
    }
    st.sort((a, b) => a - b);
    return st[Math.floor(q * (st.length - 1))] ?? 0;
  }

  /** Largest gap across stitched seams (cm). */
  maxSeamGap(): number {
    let m = 0;
    for (const s of this.stitches) {
      const { d } = this.closestOnSegmentLive(s);
      m = Math.max(m, d - s.rest);
    }
    return m;
  }

  get stitchCount() {
    return this.stitches.length;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private dist0(i: number, j: number) {
    const a = this.x0;
    return Math.hypot(a[i * 3]! - a[j * 3]!, a[i * 3 + 1]! - a[j * 3 + 1]!, a[i * 3 + 2]! - a[j * 3 + 2]!);
  }
  private dist(i: number, j: number) {
    const a = this.x;
    return Math.hypot(a[i * 3]! - a[j * 3]!, a[i * 3 + 1]! - a[j * 3 + 1]!, a[i * 3 + 2]! - a[j * 3 + 2]!);
  }

  private closestOnSegment(p: number, a: number, b: number) {
    const X = this.x0;
    const ax = X[a * 3]!,
      ay = X[a * 3 + 1]!,
      az = X[a * 3 + 2]!;
    const bx = X[b * 3]! - ax,
      by = X[b * 3 + 1]! - ay,
      bz = X[b * 3 + 2]! - az;
    const px = X[p * 3]! - ax,
      py = X[p * 3 + 1]! - ay,
      pz = X[p * 3 + 2]! - az;
    const L2 = bx * bx + by * by + bz * bz;
    const t = L2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / L2)) : 0;
    return { t, d: Math.hypot(px - bx * t, py - by * t, pz - bz * t) };
  }
  private closestOnSegmentLive(s: Stitch) {
    const X = this.x;
    const qx = X[s.a * 3]! * (1 - s.t) + X[s.b * 3]! * s.t;
    const qy = X[s.a * 3 + 1]! * (1 - s.t) + X[s.b * 3 + 1]! * s.t;
    const qz = X[s.a * 3 + 2]! * (1 - s.t) + X[s.b * 3 + 2]! * s.t;
    return {
      d: Math.hypot(X[s.p * 3]! - qx, X[s.p * 3 + 1]! - qy, X[s.p * 3 + 2]! - qz),
    };
  }

  private solveDistances(pairs: Uint32Array, rest: Float32Array, k: number) {
    const { x, invMass: w } = this;
    for (let e = 0; e < rest.length; e++) {
      const i = pairs[e * 2]!,
        j = pairs[e * 2 + 1]!;
      const wi = w[i]!,
        wj = w[j]!;
      const ws = wi + wj;
      if (ws === 0) continue;
      const i3 = i * 3,
        j3 = j * 3;
      const dx = x[j3]! - x[i3]!,
        dy = x[j3 + 1]! - x[i3 + 1]!,
        dz = x[j3 + 2]! - x[i3 + 2]!;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9) continue;
      const c = ((d - rest[e]!) / d / ws) * k;
      x[i3] = x[i3]! + dx * c * wi;
      x[i3 + 1] = x[i3 + 1]! + dy * c * wi;
      x[i3 + 2] = x[i3 + 2]! + dz * c * wi;
      x[j3] = x[j3]! - dx * c * wj;
      x[j3 + 1] = x[j3 + 1]! - dy * c * wj;
      x[j3 + 2] = x[j3 + 2]! - dz * c * wj;
    }
  }

  private solveTacks() {
    const { x, invMass: im } = this;
    for (const k of this.tacks) {
      const { p, a, b, c, u, v, w } = k;
      const ws = im[p]! + im[a]! * u * u + im[b]! * v * v + im[c]! * w * w;
      if (ws === 0) continue;
      const dx = x[p * 3]! - (x[a * 3]! * u + x[b * 3]! * v + x[c * 3]! * w);
      const dy = x[p * 3 + 1]! - (x[a * 3 + 1]! * u + x[b * 3 + 1]! * v + x[c * 3 + 1]! * w);
      const dz = x[p * 3 + 2]! - (x[a * 3 + 2]! * u + x[b * 3 + 2]! * v + x[c * 3 + 2]! * w);
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9 || Math.abs(d - k.rest) < 1e-4) continue;
      const s = (d - k.rest) / d / ws;
      for (const [q, f] of [[p, -im[p]!], [a, im[a]! * u], [b, im[b]! * v], [c, im[c]! * w]] as const) {
        x[q * 3] = x[q * 3]! + dx * s * f;
        x[q * 3 + 1] = x[q * 3 + 1]! + dy * s * f;
        x[q * 3 + 2] = x[q * 3 + 2]! + dz * s * f;
      }
    }
  }

  private solveStitches() {
    const { x, invMass: w } = this;
    for (const s of this.stitches) {
      const { p, a, b, t } = s;
      const wa = w[a]! * (1 - t) * (1 - t),
        wb = w[b]! * t * t,
        wp = w[p]!;
      const ws = wp + wa + wb;
      if (ws === 0) continue;
      const dx = x[p * 3]! - (x[a * 3]! * (1 - t) + x[b * 3]! * t);
      const dy = x[p * 3 + 1]! - (x[a * 3 + 1]! * (1 - t) + x[b * 3 + 1]! * t);
      const dz = x[p * 3 + 2]! - (x[a * 3 + 2]! * (1 - t) + x[b * 3 + 2]! * t);
      const d = Math.hypot(dx, dy, dz);
      if (d <= s.rest + 1e-4) continue;
      const c = (d - s.rest) / d / ws;
      x[p * 3] = x[p * 3]! - dx * c * wp;
      x[p * 3 + 1] = x[p * 3 + 1]! - dy * c * wp;
      x[p * 3 + 2] = x[p * 3 + 2]! - dz * c * wp;
      const ca = c * w[a]! * (1 - t),
        cb = c * w[b]! * t;
      x[a * 3] = x[a * 3]! + dx * ca;
      x[a * 3 + 1] = x[a * 3 + 1]! + dy * ca;
      x[a * 3 + 2] = x[a * 3 + 2]! + dz * ca;
      x[b * 3] = x[b * 3]! + dx * cb;
      x[b * 3 + 1] = x[b * 3 + 1]! + dy * cb;
      x[b * 3 + 2] = x[b * 3 + 2]! + dz * cb;
    }
  }

  private solveTethers() {
    const { x, invMass: w } = this;
    for (let p = 0; p < this.particleCount; p++) {
      if (w[p] === 0) continue;
      const pin = this.tetherPin[p]!;
      if (pin < 0) continue;
      const L = this.tetherLen[p]! * 1.01;
      const i = p * 3,
        j = pin * 3;
      const dx = x[i]! - x[j]!,
        dy = x[i + 1]! - x[j + 1]!,
        dz = x[i + 2]! - x[j + 2]!;
      const d = Math.hypot(dx, dy, dz);
      if (d <= L) continue;
      const s = L / d;
      x[i] = x[j]! + dx * s;
      x[i + 1] = x[j + 1]! + dy * s;
      x[i + 2] = x[j + 2]! + dz * s;
    }
  }

  private collide() {
    if (this.human) {
      this.collideHuman(this.human);
      if (!this.human.armsOnly) return;
    }
    const pr = this.proxy;
    if (!pr) return;
    const { x, invMass: w } = this;
    const thick = 0.35;
    // Body cloth hangs from the hanger on its own; pushing it out against its own seams sets up a slow
    // swing that never settles. The proxy keeps the sleeves out of the torso.
    for (let p = 0; p < this.particleCount; p++) {
      if (w[p] === 0 || !this.isSleeve[p]) continue;
      const i = p * 3;
      const y = x[i + 1]!;
      if (y > pr.topY) continue;
      const ex = x[i]! / pr.a,
        ez = x[i + 2]! / pr.b;
      const r = Math.hypot(ex, ez);
      if (r >= 1 || r < 1e-6) continue;
      // Push out to the proxy surface + cloth thickness, fading in below the top so cloth resting at the
      // proxy's upper edge doesn't flicker between pushed and free.
      // Along the surface normal (gradient of r): a radial push in normalised space slides cloth sideways
      // on a flat ellipse and keeps the hanging shirt twisting.
      const gx = ex / (pr.a * r), gz = ez / (pr.b * r);
      const gl = Math.hypot(gx, gz);
      const k = Math.min(1, (pr.topY - y) / 4) * ((1 - r) / gl + thick) / gl;
      x[i] = x[i]! + gx * k;
      x[i + 2] = x[i + 2]! + gz * k;
    }
    // Free drape only: in goal mode the rest pose already keeps the sleeves clear of the body.
    if (!this.goalK.length) this.collideSleevesWithBody();
  }

  /** Minimum distance across each sleeve tube (never pulls together). */
  private solveOpen() {
    const { x, invMass: w, openPairs: pr, openMin: mn } = this;
    for (let e = 0; e < mn.length; e++) {
      const i = pr[e * 2]!, j = pr[e * 2 + 1]!;
      const ws = w[i]! + w[j]!;
      if (ws === 0) continue;
      const i3 = i * 3, j3 = j * 3;
      const dx = x[j3]! - x[i3]!, dy = x[j3 + 1]! - x[i3 + 1]!, dz = x[j3 + 2]! - x[i3 + 2]!;
      const d = Math.hypot(dx, dy, dz);
      if (d >= mn[e]! || d < 1e-9) continue;
      const c = ((d - mn[e]!) / d / ws) * 0.5;
      x[i3] = x[i3]! + dx * c * w[i]!;
      x[i3 + 1] = x[i3 + 1]! + dy * c * w[i]!;
      x[i3 + 2] = x[i3 + 2]! + dz * c * w[i]!;
      x[j3] = x[j3]! - dx * c * w[j]!;
      x[j3 + 1] = x[j3 + 1]! - dy * c * w[j]!;
      x[j3 + 2] = x[j3 + 2]! - dz * c * w[j]!;
    }
  }

  /**
   * No cloth–cloth solver: sleeves are kept outside the body cloth's current hull (an ellipse per
   * 2 cm height band through the outermost body particles), so a hanging sleeve rests against the
   * side of the shirt instead of sinking through it.
   */
  private collideSleevesWithBody() {
    const { x, invMass: w } = this;
    const n = this.particleCount;
    const BIN = 2;
    let minY = Infinity, maxY = -Infinity;
    for (let p = 0; p < n; p++) {
      if (!this.isBody[p]) continue;
      const y = x[p * 3 + 1]!;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!Number.isFinite(minY)) return;
    const bins = Math.max(1, Math.ceil((maxY - minY) / BIN) + 1);
    if (this.hullX.length !== bins) {
      this.hullX = new Float32Array(bins);
      this.hullZ = new Float32Array(bins);
    }
    this.hullX.fill(0);
    this.hullZ.fill(0);
    for (let p = 0; p < n; p++) {
      if (!this.isBody[p]) continue;
      const b = Math.floor((x[p * 3 + 1]! - minY) / BIN);
      this.hullX[b] = Math.max(this.hullX[b]!, Math.abs(x[p * 3]!));
      this.hullZ[b] = Math.max(this.hullZ[b]!, Math.abs(x[p * 3 + 2]!));
    }
    const gap = 0.5;
    for (let p = 0; p < n; p++) {
      if (!this.sleeveFree[p] || w[p] === 0) continue;
      const i = p * 3;
      const b = Math.floor((x[i + 1]! - minY) / BIN);
      if (b < 0 || b >= bins) continue;
      const hx = this.hullX[b]! * 0.97, hz = this.hullZ[b]! * 0.97;
      if (hx < 1 || hz < 0.5) continue;
      const ex = x[i]! / hx, ez = x[i + 2]! / hz;
      const r = Math.hypot(ex, ez);
      const lim = 1 + gap / Math.min(hx, hz);
      if (r >= lim || r < 1e-6) continue;
      const k = lim / r;
      x[i] = x[i]! * k;
      x[i + 2] = x[i + 2]! * k;
    }
  }

  /** Body contacts with position-based friction (cancels most of this substep's tangential slide). */
  private collideHuman(body: HumanBody) {
    const { x, prev, invMass: w } = this;
    const mu = Math.max(0, Math.min(1, this.opts.friction));
    const nrm = [0, 0, 0];
    // Hanger arms only hold the sleeves: touching the body cloth they'd fight the torso proxy.
    const sleevesOnly = body.armsOnly;
    for (let p = 0; p < this.particleCount; p++) {
      if (w[p] === 0 || (sleevesOnly && !this.isSleeve[p])) continue;
      const i = p * 3;
      // Body cloth rests on the torso only: a wide garment's side hangs past the arm, and the arm pushing
      // the side seam (or the armhole band) tears the underarm. The arms hold the sleeves.
      const torsoOnly = !sleevesOnly && (this.isBody[p] === 1 || (this.isSleeve[p] === 1 && !this.sleeveFree[p]));
      if (!body.resolve(x, i, 0.45, nrm, torsoOnly)) continue;
      if (mu <= 0) continue;
      const dx = x[i]! - prev[i]!,
        dy = x[i + 1]! - prev[i + 1]!,
        dz = x[i + 2]! - prev[i + 2]!;
      const dn = dx * nrm[0]! + dy * nrm[1]! + dz * nrm[2]!;
      x[i] = x[i]! - (dx - dn * nrm[0]!) * mu;
      x[i + 1] = x[i + 1]! - (dy - dn * nrm[1]!) * mu;
      x[i + 2] = x[i + 2]! - (dz - dn * nrm[2]!) * mu;
    }
  }

  private updateNormals() {
    const { x, normals: nrm, tris } = this;
    nrm.fill(0);
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t]! * 3,
        b = tris[t + 1]! * 3,
        c = tris[t + 2]! * 3;
      const e1x = x[b]! - x[a]!,
        e1y = x[b + 1]! - x[a + 1]!,
        e1z = x[b + 2]! - x[a + 2]!;
      const e2x = x[c]! - x[a]!,
        e2y = x[c + 1]! - x[a + 1]!,
        e2z = x[c + 2]! - x[a + 2]!;
      const nx = e1y * e2z - e1z * e2y,
        ny = e1z * e2x - e1x * e2z,
        nz = e1x * e2y - e1y * e2x;
      for (const v of [a, b, c]) {
        nrm[v] = nrm[v]! + nx;
        nrm[v + 1] = nrm[v + 1]! + ny;
        nrm[v + 2] = nrm[v + 2]! + nz;
      }
    }
    for (let i = 0; i < nrm.length; i += 3) {
      const l = Math.hypot(nrm[i]!, nrm[i + 1]!, nrm[i + 2]!) || 1;
      nrm[i] = nrm[i]! / l;
      nrm[i + 1] = nrm[i + 1]! / l;
      nrm[i + 2] = nrm[i + 2]! / l;
    }
  }
}

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const { k, v } = this;
    k.push(key);
    v.push(val);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= k[i]!) break;
      [k[p], k[i]] = [k[i]!, k[p]!];
      [v[p], v[i]] = [v[i]!, v[p]!];
      i = p;
    }
  }
  pop(): [number, number] | undefined {
    const { k, v } = this;
    if (!k.length) return undefined;
    const top: [number, number] = [k[0]!, v[0]!];
    const lk = k.pop()!,
      lv = v.pop()!;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < k.length && k[l]! < k[m]!) m = l;
        if (r < k.length && k[r]! < k[m]!) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i]!, k[m]!];
        [v[m], v[i]] = [v[i]!, v[m]!];
        i = m;
      }
    }
    return top;
  }
}
