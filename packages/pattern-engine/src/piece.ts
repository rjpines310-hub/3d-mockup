import { offsetPolygon, type Vec2 } from '@loomcad/geometry-engine';
import type { PatternEdge, PatternNotch, PatternPiece } from './index';

export const sample = (n: number, f: (t: number) => Vec2): Vec2[] => Array.from({ length: n + 1 }, (_, i) => f(i / n));

export function buildPiece(
  id: string,
  name: string,
  cutCount: number,
  edges: PatternEdge[],
  notches: PatternNotch[],
  grainline: [Vec2, Vec2],
  mirrored = false,
): PatternPiece {
  // Join edges into a closed outline (edges are contiguous, end of one = start of next).
  const outline: Vec2[] = [];
  for (const e of edges) outline.push(...e.points.slice(0, -1));
  const avgSa = edges.reduce((s, e) => s + e.seamAllowance, 0) / edges.length;
  // Outline is in y-down space; flip to y-up for the offset algorithm's area sign and back.
  const yUp = outline.map(([x, y]) => [x, -y] as Vec2);
  const cutLine = offsetPolygon(yUp, avgSa).map(([x, y]) => [x, -y] as Vec2);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of outline) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]!;
    const q = outline[(i + 1) % outline.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  }
  return { id, name, cutCount, mirrored, outline, cutLine, edges, notches, grainline, bounds: { minX, maxX, minY, maxY }, areaCm2: Math.abs(area / 2) };
}

