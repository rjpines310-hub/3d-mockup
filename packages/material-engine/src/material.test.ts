import { describe, expect, it } from 'vitest';
import { FABRICS, fabricAlphaField, fabricHeightField, fabricWeightKg, getFabric, heightToNormalRGBA, resolveFabric } from './index';

describe('fabric library', () => {
  it('contains the 21 library fabrics with unique ids', () => {
    expect(FABRICS).toHaveLength(21);
    expect(new Set(FABRICS.map((f) => f.id)).size).toBe(21);
    for (const name of ['Cotton', 'French terry', 'Fleece', 'Denim', 'Mesh', 'Spandex', 'Rib knit', 'Canvas', 'Satin', 'Silk', 'Wool', 'Linen', 'Nylon', 'Polyester']) {
      expect(FABRICS.some((f) => f.name.toLowerCase().startsWith(name.toLowerCase())), name).toBe(true);
    }
  });
  it('overrides are merged and clamped into the right property group', () => {
    const f = resolveFabric('cotton', { gsm: 9999, roughness: 0.4 });
    expect(f.physical.gsm).toBe(600);
    expect(f.visual.roughness).toBe(0.4);
    expect(getFabric('cotton').visual.roughness).not.toBe(0.4);
  });
  it('estimates weight from GSM', () => {
    expect(fabricWeightKg(200, 10_000)).toBeCloseTo(0.2);
  });
});

describe('procedural textures', () => {
  it('height fields are normalised and deterministic', () => {
    for (const f of FABRICS) {
      const h = fabricHeightField(f.visual.textureKind, 32, 3);
      expect(h.every((v) => v >= 0 && v <= 1)).toBe(true);
      expect(fabricHeightField(f.visual.textureKind, 32, 3)).toEqual(h);
    }
  });
  it('normal maps point mostly outward', () => {
    const n = heightToNormalRGBA(fabricHeightField('jersey', 32), 32, 1);
    let blue = 0;
    for (let i = 2; i < n.length; i += 4) blue += n[i]!;
    expect(blue / (n.length / 4)).toBeGreaterThan(200);
  });
  it('only mesh has an alpha field', () => {
    expect(fabricAlphaField('mesh', 16)).not.toBeNull();
    expect(fabricAlphaField('jersey', 16)).toBeNull();
  });
});
