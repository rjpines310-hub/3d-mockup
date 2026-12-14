import { describe, expect, it } from 'vitest';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { patternFor, teeUsesPieces, topStyle } from '@loomcad/pattern-engine';
import { GARMENT_TEMPLATES, buildGarment, defaultDesignDocument, garmentFamily, getTemplate, hasBuilder } from './index';
import { DrapeSimulator } from './drape';

// Every buildable template except the T-shirt (covered in tshirt.test.ts), variants included.
const TEMPLATES = GARMENT_TEMPLATES.filter((t) => t.status === 'available' && t.id !== 'tshirt-classic').map((t) => t.id);

it('available ⇔ has a builder and a measurement schema of its own', () => {
  for (const t of GARMENT_TEMPLATES) {
    expect(hasBuilder(t.id)).toBe(t.status === 'available');
    if (t.status === 'available') expect(t.measurementSchemaId).toBe(t.id);
  }
});

it('every template starts a new design in its recommended fabric', () => {
  expect(defaultDesignDocument('jeans')).toMatchObject({ fabricId: 'denim', colorHex: '#3a5578' });
  expect(defaultDesignDocument('hoodie-pullover').fabricId).toBe('fleece');
  expect(defaultDesignDocument('chef')).toMatchObject({ fabricId: 'poplin', colorHex: '#f7f7f4' });
  for (const t of GARMENT_TEMPLATES) expect(defaultDesignDocument(t.id).fabricId).toBe(t.defaultFabricId);
});

describe.each(TEMPLATES)('%s build', (id) => {
  const m = gradeMeasurements(id, 'unisex', 'M');
  for (const form of ['ghost', 'hanger'] as const) {
    const b = buildGarment(id, m, { form });
    it(`${form}: one printable part per pattern piece, finite geometry, UVs in the atlas`, () => {
      const pieces = patternFor(id, m).pieces.map((p) => p.id).sort();
      expect(b.panels.map((p) => p.id).sort()).toEqual(pieces);
      // Plain T-shirt-family tops also carry the neck rib (its own trim island, not a pattern piece).
      const rib = garmentFamily(id) === 'tshirt-classic' && !teeUsesPieces(topStyle(id)) ? ['rib'] : [];
      expect(b.parts.filter((p) => p.kind === 'panel').map((p) => p.panelId).sort()).toEqual([...pieces, ...rib].sort());
      for (const p of b.parts) {
        for (const v of p.positions) expect(Number.isFinite(v)).toBe(true);
        for (const v of p.uvs) {
          expect(v).toBeGreaterThanOrEqual(-1e-6);
          expect(v).toBeLessThanOrEqual(1 + 1e-6);
        }
      }
    });
  }
  it('is an available template listing exactly its pieces', () => {
    const t = getTemplate(id)!;
    expect(t.status).toBe('available');
    expect([...t.panels].sort()).toEqual(patternFor(id, m).pieces.map((p) => p.id).sort());
  });
});

describe('bottoms drape', () => {
  for (const [id, form] of [['shorts', 'ghost'], ['shorts', 'hanger'], ['joggers', 'ghost'], ['leggings', 'ghost']] as const) {
    it(`${id} (${form}) hangs from the waistband and settles without tearing`, () => {
      const b = buildGarment(id, gradeMeasurements(id, 'unisex', 'M'), { form });
      const sim = new DrapeSimulator(b, { support: form === 'ghost' ? 'human' : 'hanger' });
      sim.settle(2);
      expect(sim.pinnedCount).toBeGreaterThan(20);
      for (const v of sim.x) expect(Number.isFinite(v)).toBe(true);
      expect(sim.maxStrain()).toBeLessThan(0.25);
      expect(sim.meanSpeed).toBeLessThan(1);
    });
  }
});

describe('crew-rib tops drape', () => {
  for (const [id, form] of [['sweatshirt', 'ghost'], ['sweatshirt', 'hanger'], ['turtleneck', 'ghost']] as const) {
    it(`${id} (${form}) settles with the neckband welded on`, () => {
      const b = buildGarment(id, gradeMeasurements(id, 'unisex', 'M'), { form });
      const sim = new DrapeSimulator(b, { support: form === 'ghost' ? 'human' : 'hanger' });
      sim.settle(2);
      for (const v of sim.x) expect(Number.isFinite(v)).toBe(true);
      // Like the hoodie, the shoulder tip carries a few highly strained edges; nothing tears.
      expect(sim.strainQuantile(0.99)).toBeLessThan(0.15);
      expect(sim.maxStrain()).toBeLessThan(1);
      expect(sim.meanSpeed).toBeLessThan(1);
    });
  }
});
