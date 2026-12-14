import { describe, expect, it } from 'vitest';
import {
  applyMeasurementChange,
  buildSizeChart,
  evaluateFit,
  formatLength,
  fromUnit,
  getSchema,
  gradeMeasurements,
  toUnit,
  tshirtFromBody,
  validateMeasurements,
} from './index';

describe('units', () => {
  it('converts cm ↔ inches', () => {
    expect(toUnit(2.54, 'in')).toBeCloseTo(1);
    expect(fromUnit(10, 'in')).toBeCloseTo(25.4);
    expect(toUnit(53, 'cm')).toBe(53);
    expect(formatLength(53, 'in')).toBe('20.87 in');
  });
});

describe('grading', () => {
  it('returns the base size unchanged for M', () => {
    const base = getSchema('tshirt-classic').baseSizes.mens;
    expect(gradeMeasurements('tshirt-classic', 'mens', 'M')).toEqual(base);
  });

  it('grades monotonically from XS to 5XL', () => {
    const chart = buildSizeChart('tshirt-classic', 'unisex');
    const sizes = Object.keys(chart) as Array<keyof typeof chart>;
    for (let i = 1; i < sizes.length; i++) {
      expect(chart[sizes[i]!].chestWidth!).toBeGreaterThan(chart[sizes[i - 1]!].chestWidth!);
      expect(chart[sizes[i]!].bodyLength!).toBeGreaterThanOrEqual(chart[sizes[i - 1]!].bodyLength!);
    }
  });

  it('applies the plus-size grade break beyond XL', () => {
    const chart = buildSizeChart('tshirt-classic', 'unisex');
    const regular = chart.XL.chestWidth! - chart.L.chestWidth!;
    const plus = chart['3XL'].chestWidth! - chart['2XL'].chestWidth!;
    expect(regular).toBeCloseTo(2.5);
    expect(plus).toBeCloseTo(3);
  });

  it('every graded size of every schema validates without errors', () => {
    for (const id of ['tshirt-classic', 'hoodie-pullover', 'pants-trouser']) {
      for (const fit of ['mens', 'womens', 'unisex'] as const) {
        const chart = buildSizeChart(id, fit);
        for (const [size, values] of Object.entries(chart)) {
          const errors = validateMeasurements(id, values).filter((i) => i.severity === 'error');
          expect(errors, `${id} ${fit} ${size}: ${JSON.stringify(errors)}`).toEqual([]);
        }
      }
    }
  });

  it('women and men base sizes differ (no single generic block)', () => {
    expect(gradeMeasurements('tshirt-classic', 'womens', 'M').shoulderWidth).not.toBe(gradeMeasurements('tshirt-classic', 'mens', 'M').shoulderWidth);
  });
});

describe('validation & dependencies', () => {
  const m = gradeMeasurements('tshirt-classic', 'unisex', 'M');

  it('flags out-of-range and inconsistent values', () => {
    const issues = validateMeasurements('tshirt-classic', { ...m, sleeveOpening: m.sleeveWidth! + 3 });
    expect(issues.some((i) => i.key === 'sleeveOpening' && i.severity === 'error')).toBe(true);
    const range = validateMeasurements('tshirt-classic', { ...m, chestWidth: 500 });
    expect(range.some((i) => i.key === 'chestWidth')).toBe(true);
  });

  it('linked hem follows chest when they were equal; waist scales proportionally', () => {
    const base = { ...m, hemWidth: m.chestWidth! };
    const next = applyMeasurementChange('tshirt-classic', base, 'chestWidth', m.chestWidth! + 4);
    expect(next.hemWidth).toBeCloseTo(m.chestWidth! + 4);
    expect(next.waistWidth).toBeCloseTo(m.waistWidth! * ((m.chestWidth! + 4) / m.chestWidth!), 1);
  });

  it('does not move an unlinked hem', () => {
    const base = { ...m, hemWidth: m.chestWidth! - 3 };
    const next = applyMeasurementChange('tshirt-classic', base, 'chestWidth', m.chestWidth! + 4);
    expect(next.hemWidth).toBe(base.hemWidth);
  });

  it('clamps edits to the definition range', () => {
    expect(applyMeasurementChange('tshirt-classic', m, 'collarHeight', 99).collarHeight).toBe(5);
  });

  it('pants outseam follows inseam changes', () => {
    const p = gradeMeasurements('pants-trouser', 'mens', 'M');
    const next = applyMeasurementChange('pants-trouser', p, 'inseam', p.inseam! + 5);
    expect(next.outseam).toBeCloseTo(p.outseam! + 5);
  });
});

describe('body measurements & ease', () => {
  const body = { chest: 100, waist: 86, hip: 98, shoulderWidth: 45, armLength: 62, neckCircumference: 39, backLength: 45, height: 178, inseam: 81, thigh: 58 };

  it('derives finished garment from body + ease (more ease → larger garment)', () => {
    const slim = tshirtFromBody(body, 'slim', 'mens');
    const relaxed = tshirtFromBody(body, 'relaxed', 'mens');
    expect(slim.chestWidth).toBe(53);
    expect(relaxed.chestWidth!).toBeGreaterThan(slim.chestWidth!);
    expect(validateMeasurements('tshirt-classic', relaxed).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('evaluates fit per area', () => {
    const garment = tshirtFromBody(body, 'regular', 'mens');
    const fit = evaluateFit(garment, body);
    const chest = fit.find((f) => f.area === 'Chest')!;
    expect(chest.easeCm).toBeCloseTo(12);
    expect(chest.verdict).toBe('comfortable');
    const tight = evaluateFit({ ...garment, chestWidth: 45 }, body).find((f) => f.area === 'Chest')!;
    expect(tight.verdict).toBe('tight');
  });
});
