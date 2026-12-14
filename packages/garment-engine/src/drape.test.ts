import { describe, expect, it } from 'vitest';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { buildTshirt } from './tshirt';
import { DrapeSimulator } from './drape';

// Drape / builder baselines on fixed tee proportions (the editable size sheet changes; these thresholds
// were tuned on this shape).
const M = { ...gradeMeasurements('tshirt-classic', 'unisex', 'M'), chestWidth: 50.8, waistWidth: 49.8, hemWidth: 50.8, bodyLength: 73.7, armholeDepth: 22.5, sleeveLength: 20.5, sleeveWidth: 21, sleeveOpening: 18, neckWidth: 17, neckDepth: 9, collarHeight: 2.2 };

describe('DrapeSimulator (hanger)', () => {
  const build = buildTshirt(M, { form: 'hanger' });
  const sim = new DrapeSimulator(build);
  const start = performance.now();
  sim.settle(3);
  const elapsed = performance.now() - start;

  it('welds every seam (side, shoulder, armhole, neck rib) into shared particles', () => {
    const verts = build.parts.filter((p) => p.kind === 'panel').reduce((s, p) => s + p.positions.length / 3, 0);
    expect(sim.particleCount).toBeLessThan(verts);
    expect(sim.stitchCount).toBe(0); // sleeve cap and rib are built on the exact edge vertices: no loose seams
    expect(sim.pinnedCount).toBeGreaterThan(10);
  });

  it('stays finite and keeps pinned particles on the hanger', () => {
    for (const v of sim.x) expect(Number.isFinite(v)).toBe(true);
    for (let p = 0; p < sim.particleCount; p++) {
      if (sim.invMass[p] !== 0) continue;
      expect(sim.x[p * 3 + 1]).toBeCloseTo(sim.x0[p * 3 + 1]!, 4);
    }
  });

  it('fabric barely stretches and seams stay closed', () => {
    // Typical edges stay within cotton-jersey stretch; isolated hotspots sit at the hanger pin border.
    expect(sim.strainQuantile(0.5)).toBeLessThan(0.01);
    expect(sim.strainQuantile(0.99)).toBeLessThan(0.08);
    expect(sim.maxStrain()).toBeLessThan(0.45);
    expect(sim.maxSeamGap()).toBeLessThan(0.6);
  });

  it('gravity makes the sleeves hang lower than built', () => {
    // mean Y of the lowest 10 % of particles (cuffs + hem) should not rise; sleeves drop
    let dropped = 0;
    for (let p = 0; p < sim.particleCount; p++) if (sim.x[p * 3 + 1]! < sim.x0[p * 3 + 1]! - 0.5) dropped++;
    expect(dropped).toBeGreaterThan(sim.particleCount * 0.05);
  });

  it('settles quickly enough to run in the browser', () => {
    expect(sim.meanSpeed).toBeLessThan(3);
    expect(elapsed).toBeLessThan(15000);
  });

  it('writes merged panel + trim buffers matching the build layout', () => {
    const nPanel = build.parts.filter((p) => p.kind === 'panel').reduce((s, p) => s + p.positions.length, 0);
    const nTrim = build.parts.filter((p) => p.kind === 'trim').reduce((s, p) => s + p.positions.length, 0);
    const pos = new Float32Array(nPanel);
    const nor = new Float32Array(nPanel);
    sim.writePanels(pos, nor);
    const trims = new Float32Array(nTrim);
    sim.writeTrims(trims);
    for (const v of pos) expect(Number.isFinite(v)).toBe(true);
    for (const v of trims) expect(Number.isFinite(v)).toBe(true);
    for (let i = 0; i < nor.length; i += 3) expect(Math.hypot(nor[i]!, nor[i + 1]!, nor[i + 2]!)).toBeCloseTo(1, 3);
  });

  it('spinning the hanger swings the cloth outward and it settles back afterwards', () => {
    const spun = new DrapeSimulator(build);
    spun.settle(3);
    const rest = Float32Array.from(spun.x);
    const radius = (arr: Float32Array) => {
      let r = 0;
      for (let p = 0; p < spun.particleCount; p++) r += Math.hypot(arr[p * 3]!, arr[p * 3 + 2]!);
      return r / spun.particleCount;
    };
    spun.spin = { omega: 4, alpha: 0 };
    for (let f = 0; f < 60; f++) spun.step(1 / 60);
    expect(radius(spun.x)).toBeGreaterThan(radius(rest) + 0.2); // centrifugal flare
    spun.spin = { omega: 0, alpha: 0 };
    spun.settle(4);
    // Free cloth can settle into a slightly different fold, so judge the bulk, not one particle.
    const dev: number[] = [];
    for (let p = 0; p < rest.length; p += 3) dev.push(Math.hypot(spun.x[p]! - rest[p]!, spun.x[p + 1]! - rest[p + 1]!, spun.x[p + 2]! - rest[p + 2]!));
    dev.sort((a, b) => a - b);
    expect(dev[Math.floor(dev.length * 0.95)]!).toBeLessThan(2.5);
  }, 60000); // simulates ~8 s of cloth
});

describe('DrapeSimulator (goal-shape mode)', () => {
  const build = buildTshirt(M, { form: 'hanger' });
  const maxDev = (sim: DrapeSimulator) => {
    let m = 0;
    for (let i = 0; i < sim.x.length; i++) m = Math.max(m, Math.abs(sim.x[i]! - sim.x0[i]!));
    return m;
  };

  it('keeps the designed silhouette at rest', () => {
    const sim = new DrapeSimulator(build, { goal: { near: 400, far: 60 } });
    sim.settle(1);
    expect(maxDev(sim)).toBeLessThan(0.2);
  });

  it('turning the hanger makes the fabric swing visibly, then return to the designed shape', () => {
    const sim = new DrapeSimulator(build, { goal: { near: 400, far: 60 }, substeps: 8 });
    sim.spin = { omega: 3, alpha: 12 };
    for (let f = 0; f < 15; f++) sim.step(1 / 30);
    const swing = maxDev(sim);
    expect(swing).toBeGreaterThan(1);
    expect(swing).toBeLessThan(25);
    sim.spin = { omega: 0, alpha: 0 };
    for (let f = 0; f < 120; f++) sim.step(1 / 30);
    expect(maxDev(sim)).toBeLessThan(0.6);
    for (const v of sim.x) expect(Number.isFinite(v)).toBe(true);
  });

  it('wind animates the cloth', () => {
    const sim = new DrapeSimulator(build, { goal: { near: 400, far: 60 }, substeps: 8 });
    sim.wind = { dir: [0.5, 0, -1], strength: 200 };
    for (let f = 0; f < 30; f++) sim.step(1 / 30);
    expect(maxDev(sim)).toBeGreaterThan(0.5);
  });
});


describe('fabricDrape', () => {
  it('silk moves more than canvas, cotton jersey stays near defaults', async () => {
    const { fabricDrape } = await import('./fabricDrape');
    const silk = fabricDrape({ gsm: 80, stiffness: 0.08, drape: 0.95 });
    const canvas = fabricDrape({ gsm: 450, stiffness: 0.95, drape: 0.1 });
    const jersey = fabricDrape({ gsm: 190, stiffness: 0.22, drape: 0.65 });
    expect(silk.sim.goal.far).toBeLessThan(jersey.sim.goal.far);
    expect(canvas.sim.goal.far).toBeGreaterThan(jersey.sim.goal.far);
    expect(silk.foldAmount).toBeGreaterThan(canvas.foldAmount);
    expect(silk.windScale).toBeGreaterThan(canvas.windScale);
    expect(jersey.foldAmount).toBeCloseTo(1, 0);
    expect(jersey.sim.goal.far).toBeGreaterThan(35);
    expect(jersey.sim.goal.far).toBeLessThan(75);
  });
});
