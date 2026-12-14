import { describe, expect, it } from 'vitest';
import { gradeMeasurements } from '@loomcad/measurement-engine';
import { polygonArea } from '@loomcad/geometry-engine';
import { edgeLength, tshirtBodyShape, tshirtPatternPieces, tshirtSewingRelationships, tshirtSleeveShape } from './index';

const m = gradeMeasurements('tshirt-classic', 'unisex', 'M');

describe('tshirt body shape', () => {
  const s = tshirtBodyShape(m);
  it('honours finished measurements', () => {
    expect(s.halfExtent(s.chestY) * 2).toBeCloseTo(m.chestWidth!, 5);
    expect(s.halfExtent(s.length) * 2).toBeCloseTo(m.hemWidth!, 5);
    expect(s.shoulderHalf * 2).toBeCloseTo(m.shoulderWidth!, 5);
    expect(s.topY(0, 'front')).toBeCloseTo(m.neckDepth!, 5);
    expect(s.topY(0, 'back')).toBeCloseTo(m.backNeckDepth!, 5);
  });
  it('neck curve meets the shoulder line continuously', () => {
    expect(s.topY(s.neckHalf - 1e-9, 'front')).toBeCloseTo(s.shoulderLineY(s.neckHalf), 2);
  });
  it('armhole widens monotonically from shoulder to underarm', () => {
    let prev = 0;
    for (let y = s.shoulderDrop; y <= s.armholeY; y += 0.5) {
      const w = s.halfExtent(y);
      expect(w).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = w;
    }
  });
});

describe('pattern pieces', () => {
  const pieces = tshirtPatternPieces(m);
  it('generates front, back and two sleeves', () => {
    expect(pieces.map((p) => p.id)).toEqual(['front', 'back', 'sleeve-left', 'sleeve-right']);
  });
  it('cut line (with seam allowance) encloses a larger area than the seam line', () => {
    for (const p of pieces) {
      expect(Math.abs(polygonArea(p.cutLine))).toBeGreaterThan(Math.abs(polygonArea(p.outline)));
    }
  });
  it('front and back side seams are the same length', () => {
    const front = pieces.find((p) => p.id === 'front')!;
    const back = pieces.find((p) => p.id === 'back')!;
    expect(edgeLength(front, 'side-left')).toBeCloseTo(edgeLength(back, 'side-left'), 5);
    expect(edgeLength(front, 'shoulder-left')).toBeCloseTo(edgeLength(back, 'shoulder-left'), 5);
  });
  it('sleeve cap is within sensible ease of the armhole', () => {
    const front = pieces.find((p) => p.id === 'front')!;
    const back = pieces.find((p) => p.id === 'back')!;
    const sleeve = pieces.find((p) => p.id === 'sleeve-left')!;
    const armhole = edgeLength(front, 'armhole-left') + edgeLength(back, 'armhole-left');
    const cap = edgeLength(sleeve, 'cap');
    expect(cap / armhole).toBeGreaterThan(0.85);
    expect(cap / armhole).toBeLessThan(1.25);
  });
  it('every sewing relationship references existing edges', () => {
    const byId = new Map(pieces.map((p) => [p.id, p]));
    for (const r of tshirtSewingRelationships()) {
      expect(byId.get(r.a.pieceId)?.edges.some((e) => e.id === r.a.edgeId), r.id).toBe(true);
      expect(byId.get(r.b.pieceId)?.edges.some((e) => e.id === r.b.edgeId), r.id).toBe(true);
    }
  });
  it('sleeve tapers to the opening', () => {
    const sl = tshirtSleeveShape(m);
    expect(sl.halfWidth(sl.length) * 2).toBeCloseTo(m.sleeveOpening! * 2, 5);
    expect(sl.topY(0)).toBe(0);
    expect(sl.topY(sl.capWidth / 2)).toBeCloseTo(sl.capHeight, 5);
  });
});
