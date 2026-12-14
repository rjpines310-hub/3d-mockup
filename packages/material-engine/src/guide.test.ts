import { describe, expect, it } from 'vitest';
import { getFabric } from './index';
import { advisePrintMethods, fiberContent, luminance, printableMethods, weightClass } from './guide';

const flat = { photographic: false, colorCount: 2, widthCm: 25 };
const photo = { photographic: true, colorCount: 200, widthCm: 28 };
const verdict = (r: ReturnType<typeof advisePrintMethods>, m: string) => r.find((x) => x.method === m)!.verdict;

describe('fabric guidance', () => {
  it('parses fibre content from compositions', () => {
    expect(fiberContent('60% cotton, 40% polyester')).toMatchObject({ cotton: 60, polyester: 40 });
    expect(fiberContent('95% cotton, 5% elastane')).toMatchObject({ cotton: 95, otherSynthetic: 5 });
    expect(fiberContent('100% merino wool').otherNatural).toBe(100);
  });

  it('classifies GSM into beginner-friendly weight classes', () => {
    expect(weightClass(140)).toBe('light');
    expect(weightClass(180)).toBe('mid');
    expect(weightClass(220)).toBe('heavy');
    expect(weightClass(320)).toBe('extra-heavy');
  });

  it('computes perceived lightness', () => {
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
    expect(luminance('#111111')).toBeLessThan(0.1);
  });
});

describe('print method advisor', () => {
  const cotton = getFabric('cotton-jersey');
  const poly = getFabric('polyester');

  it('rules out sublimation on cotton and on dark garments', () => {
    expect(verdict(advisePrintMethods({ fabric: cotton, garmentHex: '#ffffff', artwork: photo, quantity: 50 }), 'sublimation')).toBe('avoid');
    expect(verdict(advisePrintMethods({ fabric: poly, garmentHex: '#101010', artwork: photo, quantity: 50 }), 'sublimation')).toBe('avoid');
    expect(verdict(advisePrintMethods({ fabric: poly, garmentHex: '#ffffff', artwork: photo, quantity: 50 }), 'sublimation')).toBe('recommended');
  });

  it('rules out embroidery for photos', () => {
    expect(verdict(advisePrintMethods({ fabric: cotton, garmentHex: '#ffffff', artwork: photo, quantity: 50 }), 'embroidery')).toBe('avoid');
  });

  it('prefers screen printing for simple artwork in bulk and digital for tiny photo runs', () => {
    const bulk = advisePrintMethods({ fabric: cotton, garmentHex: '#ffffff', artwork: flat, quantity: 200 });
    expect(bulk[0]!.method).toBe('screen-print');
    const sample = advisePrintMethods({ fabric: cotton, garmentHex: '#ffffff', artwork: photo, quantity: 5 });
    expect(['dtg', 'dtf']).toContain(sample[0]!.method);
    expect(verdict(sample, 'screen-print')).not.toBe('recommended');
  });

  it('steers DTG away from polyester', () => {
    expect(verdict(advisePrintMethods({ fabric: poly, garmentHex: '#ffffff', artwork: photo, quantity: 10 }), 'dtg')).toBe('avoid');
  });

  it('every result explains itself', () => {
    for (const a of advisePrintMethods({ fabric: cotton, garmentHex: '#333333', artwork: flat, quantity: 30 })) expect(a.reasons.length).toBeGreaterThan(0);
  });

  it('lists methods that work on a fabric', () => {
    expect(printableMethods(cotton)).not.toContain('sublimation');
    expect(printableMethods(poly)).toContain('sublimation');
  });
});
