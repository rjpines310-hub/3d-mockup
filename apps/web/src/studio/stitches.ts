/**
 * Sewing detail baked into the garment atlas: the stitch rows a real tee is finished with.
 *
 * - hem and sleeve hems: twin-needle coverstitch (two parallel rows)
 * - neckline: twin rows just below the rib
 * - armholes and back shoulders: a single topstitch row
 *
 * Drawn from the actual pattern edges (panel-local cm → atlas), so stitches follow every size and
 * measurement change. Channels: R = thread (raised, slightly darker/shinier), G = needle groove
 * (the fabric pulled in under the thread), B = raised bulk under the surface (seam allowances beside
 * every seam, the turned-up layer of a hem).
 *
 * Seams (pieces sewn edge to edge) also show as a fine line where the fabric dips into the join.
 */
import * as THREE from 'three';
import { pointInPolygon, type Vec2 } from '@loomcad/geometry-engine';
import { garmentFamily, isRibbedTop, patternFor, type PatternPiece } from '@loomcad/pattern-engine';
import type { GarmentBuild } from '@loomcad/garment-engine';
import type { MeasurementValues } from '@loomcad/shared-types';

const PX = 2048;

/** Folded (turned-up) edges, per template: their allowance lies under the surface as a double layer. */
function hemDepth(id: string, pieceId: string, edgeId: string): number {
  if (edgeId !== 'hem') return 0;
  const templateId = garmentFamily(id);
  if (isRibbedTop(id) || (templateId === 'joggers' && /^(front|back)-/.test(pieceId))) return 0; // sewn to rib
  return pieceId.startsWith('sleeve') ? 2.3 : 2.4;
}

/** Edges sewn to another piece (or to a rib / hood): both sides get a seam line and allowance bulk. */
function seamEdges(id: string, sewing: { a: { pieceId: string; edgeId: string }; b: { pieceId: string; edgeId: string } }[]) {
  const templateId = isRibbedTop(id) ? 'hoodie-pullover' : garmentFamily(id);
  const set = new Set<string>();
  for (const r of sewing) set.add(`${r.a.pieceId}:${r.a.edgeId}`).add(`${r.b.pieceId}:${r.b.edgeId}`);
  return (pieceId: string, edgeId: string) => {
    if (set.has(`${pieceId}:${edgeId}`)) return true;
    // Sewn to trims that aren't pattern pieces here: the T-shirt neck rib, the hoodie's ribs and hood.
    if (edgeId === 'neck') return true;
    if (templateId === 'hoodie-pullover' && edgeId === 'hem') return true;
    if (edgeId === 'seam' || (templateId === 'joggers' && edgeId === 'hem')) return true;
    if (pieceId === 'waistband' || pieceId.startsWith('cuff')) return edgeId === 'seam';
    return false;
  };
}

/** Inset rows (cm from the edge) per edge kind. */
function rowsFor(id: string, pieceId: string, edgeId: string): number[] {
  const templateId = isRibbedTop(id) ? 'hoodie-pullover' : garmentFamily(id);
  const sleeve = pieceId.startsWith('sleeve');
  if (templateId === 'hoodie-pullover') {
    // Hems and the neckline are sewn to rib and the hood: only the pocket and armholes are topstitched.
    if (pieceId === 'pocket') return edgeId.startsWith('opening') ? [0.6, 1.25] : edgeId === 'bottom' ? [] : [0.35];
    if (!sleeve && edgeId.startsWith('armhole')) return [0.55];
    return [];
  }
  if (/^(front|back)-(left|right)$/.test(pieceId)) {
    // Bottoms: coverstitched leg hem (joggers end in a cuff instead).
    if (edgeId === 'hem') return templateId === 'joggers' ? [] : [2.1, 2.75];
    return [];
  }
  if (edgeId === 'hem') return sleeve ? [2.0, 2.65] : [2.1, 2.75];
  if (edgeId === 'neck') return [0.5, 0.82];
  if (!sleeve && edgeId.startsWith('armhole')) return [0.55];
  if (pieceId === 'back' && edgeId.startsWith('shoulder')) return [0.45];
  return [];
}

/** Offset a polyline toward the inside of the piece by `d` cm. */
function insetPolyline(pts: Vec2[], d: number, outline: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  // Inside side, tested at the middle of the edge (its ends sit on corners, where both sides can be out).
  let sign = 0;
  {
    const m = Math.floor(pts.length / 2);
    const a = pts[Math.max(0, m - 1)]!, b = pts[Math.min(pts.length - 1, m + 1)]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
    const p = pts[m]!;
    sign = pointInPolygon([p[0] + nx * 0.6, p[1] + ny * 0.6], outline) ? 1 : -1;
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(pts.length - 1, i + 1)]!;
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    tx /= l;
    ty /= l;
    let nx = -ty, ny = tx;
    if (!sign) {
      // Choose the side of the edge that lies inside the piece.
      const p = pts[i]!;
      sign = pointInPolygon([p[0] + nx * 1.5, p[1] + ny * 1.5], outline) ? 1 : -1;
    }
    nx *= sign;
    ny *= sign;
    out.push([pts[i]![0] + nx * d, pts[i]![1] + ny * d]);
  }
  return out;
}

function extend(pts: Vec2[], by: number): Vec2[] {
  if (pts.length < 2) return pts;
  const dir = (a: Vec2, b: Vec2): Vec2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const s0 = dir(pts[1]!, pts[0]!), s1 = dir(pts[pts.length - 2]!, pts[pts.length - 1]!);
  const first = pts[0]!, last = pts[pts.length - 1]!;
  return [[first[0] + s0[0] * by, first[1] + s0[1] * by], ...pts, [last[0] + s1[0] * by, last[1] + s1[1] * by]];
}

export function stitchCanvas(build: GarmentBuild, measurements: MeasurementValues): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PX;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, PX, PX);
  const k = PX / build.atlas.sizeCm;
  const pattern = patternFor(build.templateId, measurements);
  const pieces: PatternPiece[] = pattern.pieces;
  const isSeam = seamEdges(build.templateId, pattern.sewing);
  for (const piece of pieces) {
    const isl = build.atlas.islands.find((i) => i.panelId === piece.id);
    if (!isl) continue;
    const ox = isl.left + isl.originX, oy = isl.top;
    g.save();
    // Keep stitches on the piece.
    g.beginPath();
    piece.outline.forEach((p, i) => (i ? g.lineTo((ox + p[0]) * k, (oy + p[1]) * k) : g.moveTo((ox + p[0]) * k, (oy + p[1]) * k)));
    g.closePath();
    g.clip();
    g.lineCap = 'butt';
    const band = (edge: { points: unknown }, d0: number, d1: number, rgb: string, blur: number) => {
      const row = extend(insetPolyline(edge.points as Vec2[], (d0 + d1) / 2, piece.outline as Vec2[]), 2);
      g.globalCompositeOperation = 'lighter';
      g.setLineDash([]);
      g.strokeStyle = rgb;
      g.lineWidth = (d1 - d0) * k;
      g.filter = `blur(${Math.max(1, blur * k)}px)`;
      g.beginPath();
      row.forEach((p, i) => (i ? g.lineTo((ox + p[0]) * k, (oy + p[1]) * k) : g.moveTo((ox + p[0]) * k, (oy + p[1]) * k)));
      g.stroke();
      g.filter = 'none';
    };
    for (const edge of piece.edges) {
      if (isSeam(piece.id, edge.id)) {
        // The join itself: fabric dips into the seam (both pieces draw their half, so it reads as a line).
        band(edge, 0, 0.17, 'rgb(0,255,0)', 0.03);
        // Seam allowance under the fabric: a soft raised ridge beside it.
        band(edge, 0.2, 1.0, 'rgb(0,0,210)', 0.22);
      }
      const hem = hemDepth(build.templateId, piece.id, edge.id);
      // Turned-up hem: the folded layer lifts the band; it ends in a soft step at the fold's raw edge.
      if (hem) band(edge, 0, hem, 'rgb(0,0,160)', 0.12);
      for (const d of rowsFor(build.templateId, piece.id, edge.id)) {
        // Run each row past both ends of the edge (the clip trims it at the piece outline), so rows
        // meet the seams cleanly instead of ending in a hooked, doubled-up cap.
        const row = extend(insetPolyline(edge.points as Vec2[], d, piece.outline as Vec2[]), 2);
        const path = () => {
          g.beginPath();
          row.forEach((p, i) => (i ? g.lineTo((ox + p[0]) * k, (oy + p[1]) * k) : g.moveTo((ox + p[0]) * k, (oy + p[1]) * k)));
        };
        // Needle groove: continuous, soft.
        g.globalCompositeOperation = 'lighter';
        g.setLineDash([]);
        g.strokeStyle = 'rgb(0,150,0)';
        g.lineWidth = 0.2 * k;
        g.filter = `blur(${Math.max(1, 0.04 * k)}px)`;
        path();
        g.stroke();
        // Thread: dashes on top of the groove.
        g.filter = 'none';
        g.setLineDash([0.3 * k, 0.12 * k]);
        g.strokeStyle = 'rgb(255,0,0)';
        g.lineWidth = Math.max(1.5, 0.1 * k);
        path();
        g.stroke();
      }
    }
    g.restore();
  }
  return canvas;
}

export function stitchTexture(build: GarmentBuild, measurements: MeasurementValues): THREE.Texture {
  const t = new THREE.CanvasTexture(stitchCanvas(build, measurements));
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
