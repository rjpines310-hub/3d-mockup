import { describe, expect, it } from 'vitest';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { v3, type Vec3 } from '@loomcad/geometry-engine';
import { buildTshirt } from './tshirt';
import { uvToPanelPoint, panelPointToUv } from './atlas';
import type { GarmentMeshPart } from './types';

// Drape / builder baselines on fixed tee proportions (the editable size sheet changes; these thresholds
// were tuned on this shape).
const M = { ...gradeMeasurements('tshirt-classic', 'unisex', 'M'), chestWidth: 50.8, waistWidth: 49.8, hemWidth: 50.8, bodyLength: 73.7, armholeDepth: 22.5, sleeveLength: 20.5, sleeveWidth: 21, sleeveOpening: 18, neckWidth: 17, neckDepth: 9, collarHeight: 2.2 };

const vert = (p: GarmentMeshPart, i: number): Vec3 => [p.positions[i * 3]!, p.positions[i * 3 + 1]!, p.positions[i * 3 + 2]!];
const uvOf = (p: GarmentMeshPart, i: number): [number, number] => [p.uvs[i * 2]!, p.uvs[i * 2 + 1]!];

/**
 * For each triangle, compute the geometric normal and the UV Jacobian orientation.
 * Returns the fraction of triangles whose normal points away from `center(P)` and whose
 * texture is not mirrored when viewed from outside.
 */
function orientationStats(part: GarmentMeshPart, center: (p: Vec3) => Vec3) {
  let outward = 0;
  let unmirrored = 0;
  let total = 0;
  for (let t = 0; t < part.indices.length; t += 3) {
    const [ia, ib, ic] = [part.indices[t]!, part.indices[t + 1]!, part.indices[t + 2]!];
    const a = vert(part, ia), b = vert(part, ib), c = vert(part, ic);
    const e1 = v3.sub(b, a), e2 = v3.sub(c, a);
    const n = v3.cross(e1, e2);
    const area = v3.len(n);
    if (area < 1e-6) continue;
    total++;
    const mid = v3.scale(v3.add(v3.add(a, b), c), 1 / 3);
    if (v3.dot(n, v3.sub(mid, center(mid))) > 0) outward++;
    // UV orientation: signed area in UV space must have the same sign as the 3D winding seen from outside
    const [ua, va] = uvOf(part, ia), [ub, vb] = uvOf(part, ib), [uc, vc] = uvOf(part, ic);
    const uvArea = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (uvArea > 0) unmirrored++;
  }
  return { outward: outward / total, unmirrored: unmirrored / total };
}

describe.each(['ghost', 'hanger'] as const)('buildTshirt (%s form)', (form) => {
  const build = buildTshirt(M, { form });
  const part = (id: string) => build.parts.find((p) => p.id === id)!;

  it('produces exactly the pattern pieces: front, back, two sleeves and the neck rib', () => {
    expect(build.parts.map((p) => p.id)).toEqual(['front', 'back', 'sleeve-left', 'sleeve-right', 'neck-rib']);
    for (const p of build.parts) {
      expect(p.positions.length).toBeGreaterThan(0);
      expect(p.normals.length).toBe(p.positions.length);
      expect(p.uvs.length / 2).toBe(p.positions.length / 3);
      for (const v of p.positions) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('body panels face outward and textures are not mirrored', () => {
    const torsoAxis = (p: Vec3): Vec3 => [0, p[1], 0];
    for (const id of ['front', 'back']) {
      const s = orientationStats(part(id), torsoAxis);
      expect(s.outward, `${id} outward`).toBeGreaterThan(0.97);
      expect(s.unmirrored, `${id} unmirrored`).toBeGreaterThan(0.99);
    }
  });

  it('sleeves face outward and textures are not mirrored', () => {
    const D = build.debug!.sleeveAxis as Vec3;
    // The sleeve's own axis (it starts just outside the armhole centre on steep, hanging sleeves).
    const c0 = (build.debug!.sleeveAxisStart ?? build.debug!.armholeCentroid) as Vec3;
    for (const [id, sign] of [['sleeve-left', 1], ['sleeve-right', -1]] as const) {
      const axisC0: Vec3 = [c0[0] * sign, c0[1], c0[2]];
      const axisD: Vec3 = [D[0] * sign, D[1], D[2]];
      const nearestOnAxis = (p: Vec3): Vec3 => v3.add(axisC0, v3.scale(axisD, v3.dot(v3.sub(p, axisC0), axisD)));
      const s = orientationStats(part(id), nearestOnAxis);
      expect(s.outward, `${id} outward`).toBeGreaterThan(0.95);
      expect(s.unmirrored, `${id} unmirrored`).toBeGreaterThan(0.99);
    }
  });

  it('front panel is in front (+Z) and back panel behind', () => {
    const avgZ = (p: GarmentMeshPart) => {
      let s = 0;
      for (let i = 2; i < p.positions.length; i += 3) s += p.positions[i]!;
      return s / (p.positions.length / 3);
    };
    expect(avgZ(part('front'))).toBeGreaterThan(3);
    expect(avgZ(part('back'))).toBeLessThan(-3);
  });

  it('left sleeve (wearer left) is on +X, right sleeve on -X, both hang downward', () => {
    const avg = (p: GarmentMeshPart, axis: number) => {
      let s = 0;
      for (let i = axis; i < p.positions.length; i += 3) s += p.positions[i]!;
      return s / (p.positions.length / 3);
    };
    expect(avg(part('sleeve-left'), 0)).toBeGreaterThan(15);
    expect(avg(part('sleeve-right'), 0)).toBeLessThan(-15);
    expect(avg(part('sleeve-left'), 1)).toBeLessThan(build.bounds.max[1]);
  });

  it('side seams of front and back coincide (closed garment)', () => {
    const f = part('front');
    const b = part('back');
    // collect side-seam vertices below the armhole: largest |x| per row
    const sideFront: Vec3[] = [];
    const cols = 2 * 10 + 14 + 1;
    const rows = f.positions.length / 3 / cols;
    for (let j = Math.floor(rows * 0.5); j < rows; j++) sideFront.push(vert(f, j * cols + cols - 1));
    for (const p of sideFront) {
      let best = Infinity;
      for (let i = 0; i < b.positions.length / 3; i++) best = Math.min(best, v3.dist(p, vert(b, i)));
      expect(best).toBeLessThan(1.6);
    }
  });

  it('UVs of each panel stay inside its own atlas island', () => {
    for (const id of ['front', 'back', 'sleeve-left', 'sleeve-right']) {
      const p = part(id);
      for (let i = 0; i < p.uvs.length / 2; i++) {
        const [u, v] = uvOf(p, i);
        const pp = uvToPanelPoint(build.atlas, u, v);
        expect(pp?.panelId, `${id} vertex ${i}`).toBe(id);
      }
    }
  });

  it('UV ↔ panel point conversion round-trips', () => {
    const uv = panelPointToUv(build.atlas, { panelId: 'back', x: 5, y: 20 })!;
    const p = uvToPanelPoint(build.atlas, uv[0], uv[1])!;
    expect(p.panelId).toBe('back');
    expect(p.x).toBeCloseTo(5, 6);
    expect(p.y).toBeCloseTo(20, 6);
  });

  it('UV mapping is near-isometric on the chest (no artwork stretch)', () => {
    // Compare 3D edge lengths with UV edge lengths (in cm) for chest-area triangles.
    const f = part('front');
    const S = build.atlas.sizeCm;
    const ratios: number[] = [];
    for (let t = 0; t < f.indices.length; t += 3) {
      const ia = f.indices[t]!, ib = f.indices[t + 1]!;
      const a = vert(f, ia), b = vert(f, ib);
      const pa = uvToPanelPoint(build.atlas, ...uvOf(f, ia))!;
      if (pa.y < 15 || pa.y > 40 || Math.abs(pa.x) > 15) continue;
      const [ua, va] = uvOf(f, ia), [ub, vb] = uvOf(f, ib);
      const uvLen = Math.hypot((ub - ua) * S, (vb - va) * S);
      if (uvLen < 0.1) continue;
      ratios.push(v3.dist(a, b) / uvLen);
    }
    const mean = ratios.reduce((s, r) => s + r, 0) / ratios.length;
    expect(mean).toBeGreaterThan(0.93);
    expect(mean).toBeLessThan(1.07);
  });

  it('geometry responds parametrically to measurements (not uniform scaling)', () => {
    const wide = buildTshirt({ ...M, chestWidth: M.chestWidth! + 10, hemWidth: M.hemWidth! + 10, waistWidth: M.waistWidth! + 10 }, { form });
    const longer = buildTshirt({ ...M, bodyLength: M.bodyLength! + 10 }, { form });
    const w0 = build.bounds.max[0] - build.bounds.min[0];
    const h0 = build.bounds.max[1] - build.bounds.min[1];
    // Wider chest: body widens but height essentially unchanged
    const torsoWidth = (b: ReturnType<typeof buildTshirt>) => {
      const p = b.parts.find((x) => x.id === 'front')!;
      let mx = 0;
      for (let i = 0; i < p.positions.length; i += 3) mx = Math.max(mx, Math.abs(p.positions[i]!));
      return mx;
    };
    expect(torsoWidth(wide)).toBeGreaterThan(torsoWidth(build) + 2);
    expect(Math.abs(wide.bounds.max[1] - wide.bounds.min[1] - h0)).toBeLessThan(3);
    expect(longer.bounds.max[1] - longer.bounds.min[1]).toBeGreaterThan(h0 + 8);
    expect(Math.abs(longer.bounds.max[0] - longer.bounds.min[0] - w0)).toBeLessThan(2);
  });

  it('defines design zones on every printable panel', () => {
    const panels = new Set(build.zones.map((z) => z.panelId));
    expect([...panels].sort()).toEqual(['back', 'front', 'sleeve-left', 'sleeve-right']);
  });
});
