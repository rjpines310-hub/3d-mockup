import PDFDocument from 'pdfkit';
import { prisma } from '@loomcad/database';
import { garmentFamily, getTemplate, isBottomsTemplate } from '@loomcad/garment-engine';
import { FABRICS } from '@loomcad/material-engine';
import { buildSizeChart, getSchema } from '@loomcad/measurement-engine';
import { patternFor, edgeLength, validateSewing, type PatternPiece } from '@loomcad/pattern-engine';
import { SIZE_CODES, type DesignDocument, type FitProfile } from '@loomcad/shared-types';
import { readObject } from '../lib/storage';
import { sniffImage } from '../lib/files';

/**
 * Server-side export generators. All geometry comes from pattern-engine with the project's stored
 * measurements, so exported patterns are exactly the pieces the 3D garment is built from.
 */
export type ServerExportFormat = 'techpack-pdf' | 'pattern-svg' | 'pattern-dxf' | 'measurements-csv';
export const SERVER_FORMATS: ServerExportFormat[] = ['techpack-pdf', 'pattern-svg', 'pattern-dxf', 'measurements-csv'];

export interface ExportOutput {
  body: Buffer;
  contentType: string;
  fileName: string;
}

const safeName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'design';
const r1 = (n: number) => Math.round(n * 10) / 10;

interface Ctx {
  project: { id: string; name: string; description: string | null; status: string; updatedAt: Date; thumbnailKey: string | null; organization: { name: string } };
  doc: DesignDocument;
  pieces: PatternPiece[];
  sewing: ReturnType<typeof patternFor>['sewing'];
  versions: { number: number; label: string | null; createdAt: Date; auto: boolean; createdBy: { name: string } }[];
  views: { label: string; key: string }[];
}

async function loadCtx(projectId: string, viewKeys: { label: string; key: string }[] = []): Promise<Ctx> {
  const p = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, include: { organization: { select: { name: true } } } });
  const doc = p.document as unknown as DesignDocument | null;
  if (!doc) throw new Error('This project has no saved design yet');
  const { pieces, sewing } = patternFor(doc.garmentTemplateId, doc.measurements);
  const versions = await prisma.projectVersion.findMany({ where: { projectId, auto: false }, orderBy: { number: 'desc' }, take: 15, include: { createdBy: { select: { name: true } } } });
  return { project: p, doc, pieces, sewing, versions, views: viewKeys };
}

// ───────────── pattern layout shared by SVG / DXF / PDF ─────────────

interface Placed {
  piece: PatternPiece;
  dx: number;
  dy: number;
  w: number;
  h: number;
}

/** Shelf-pack pieces (by cut line bounds) into rows no wider than `maxW` cm. */
function layout(pieces: PatternPiece[], maxW = 150, gap = 4): { placed: Placed[]; width: number; height: number } {
  const items = pieces.map((piece) => {
    const xs = piece.cutLine.map((p) => p[0]);
    const ys = piece.cutLine.map((p) => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys);
    return { piece, minX, minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
  });
  items.sort((a, b) => b.h - a.h);
  const placed: Placed[] = [];
  let x = gap, y = gap, rowH = 0, width = 0;
  for (const it of items) {
    if (x + it.w + gap > maxW && x > gap) {
      x = gap;
      y += rowH + gap;
      rowH = 0;
    }
    placed.push({ piece: it.piece, dx: x - it.minX, dy: y - it.minY, w: it.w, h: it.h });
    x += it.w + gap;
    rowH = Math.max(rowH, it.h);
    width = Math.max(width, x);
  }
  return { placed, width, height: y + rowH + gap };
}

const path = (pts: [number, number][], dx: number, dy: number) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${r1(x + dx)} ${r1(y + dy)}`).join(' ') + ' Z';

export function patternSvg(ctx: Pick<Ctx, 'pieces' | 'project' | 'doc'>): ExportOutput {
  const { placed, width, height } = layout(ctx.pieces);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const body = placed
    .map(({ piece, dx, dy }) => {
      const b = piece.bounds;
      const cx = (b.minX + b.maxX) / 2 + dx, cy = (b.minY + b.maxY) / 2 + dy;
      const [g0, g1] = piece.grainline;
      const notches = piece.notches.map((n) => `<circle cx="${r1(n.at[0] + dx)}" cy="${r1(n.at[1] + dy)}" r="0.35" class="notch"/>`).join('');
      return `<g id="${esc(piece.id)}"><path d="${path(piece.cutLine as [number, number][], dx, dy)}" class="cut"/><path d="${path(piece.outline as [number, number][], dx, dy)}" class="seam"/>
<line x1="${r1(g0[0] + dx)}" y1="${r1(g0[1] + dy)}" x2="${r1(g1[0] + dx)}" y2="${r1(g1[1] + dy)}" class="grain" marker-start="url(#a)" marker-end="url(#a)"/>${notches}
<text x="${r1(cx)}" y="${r1(cy)}" class="label">${esc(piece.name)}</text><text x="${r1(cx)}" y="${r1(cy + 2.4)}" class="sub">Cut ${piece.cutCount}${piece.mirrored ? ' (mirror)' : ''} · ${r1(b.maxX - b.minX)} × ${r1(b.maxY - b.minY)} cm</text></g>`;
    })
    .join('\n');
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<!-- DropMesh pattern export: ${esc(ctx.project.name)} · ${esc(ctx.doc.garmentTemplateId)} · size ${esc(String(ctx.doc.size))}. 1 user unit = 1 cm. Solid = cut line, dashed = seam line. -->
<svg xmlns="http://www.w3.org/2000/svg" width="${r1(width)}cm" height="${r1(height)}cm" viewBox="0 0 ${r1(width)} ${r1(height)}">
<defs><marker id="a" viewBox="0 0 4 4" refX="2" refY="2" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L4 2L0 4z" fill="#333"/></marker>
<style>.cut{fill:none;stroke:#111;stroke-width:0.12}.seam{fill:none;stroke:#555;stroke-width:0.08;stroke-dasharray:0.6 0.4}.grain{stroke:#333;stroke-width:0.08}.notch{fill:#111}.label{font:1.6px sans-serif;text-anchor:middle;fill:#111}.sub{font:1.1px sans-serif;text-anchor:middle;fill:#555}</style></defs>
${body}
</svg>`;
  return { body: Buffer.from(svg), contentType: 'image/svg+xml', fileName: `${safeName(ctx.project.name)}_pattern.svg` };
}

/** DXF R12 (AutoCAD 2D / most CAD & cutting software), units = centimetres, Y up. */
export function patternDxf(ctx: Pick<Ctx, 'pieces' | 'project' | 'doc'>): ExportOutput {
  const { placed, height } = layout(ctx.pieces);
  const out: (string | number)[] = [];
  const g = (code: number, v: string | number) => out.push(code, typeof v === 'number' ? r1(v).toFixed(3) : v);
  g(0, 'SECTION'); g(2, 'HEADER'); g(9, '$INSUNITS'); out.push(70, 5); g(9, '$MEASUREMENT'); out.push(70, 1); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES'); g(0, 'TABLE'); g(2, 'LAYER'); out.push(70, 4);
  for (const [name, color] of [['CUT', 7], ['SEAM', 8], ['GRAIN', 3], ['TEXT', 5]] as const) {
    g(0, 'LAYER'); g(2, name); out.push(70, 0, 62, color); g(6, name === 'SEAM' ? 'DASHED' : 'CONTINUOUS');
  }
  g(0, 'ENDTAB'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  const flip = (y: number) => height - y;
  const poly = (layer: string, pts: [number, number][], dx: number, dy: number) => {
    g(0, 'POLYLINE'); g(8, layer); out.push(66, 1, 70, 1);
    for (const [x, y] of pts) { g(0, 'VERTEX'); g(8, layer); g(10, x + dx); g(20, flip(y + dy)); }
    g(0, 'SEQEND');
  };
  for (const { piece, dx, dy } of placed) {
    poly('CUT', piece.cutLine as [number, number][], dx, dy);
    poly('SEAM', piece.outline as [number, number][], dx, dy);
    const [a, b] = piece.grainline;
    g(0, 'LINE'); g(8, 'GRAIN'); g(10, a[0] + dx); g(20, flip(a[1] + dy)); g(11, b[0] + dx); g(21, flip(b[1] + dy));
    for (const n of piece.notches) { g(0, 'POINT'); g(8, 'CUT'); g(10, n.at[0] + dx); g(20, flip(n.at[1] + dy)); }
    const bb = piece.bounds;
    g(0, 'TEXT'); g(8, 'TEXT'); g(10, (bb.minX + bb.maxX) / 2 + dx); g(20, flip((bb.minY + bb.maxY) / 2 + dy)); g(40, 1.5); g(1, `${piece.name} - CUT ${piece.cutCount}`); out.push(72, 1); g(11, (bb.minX + bb.maxX) / 2 + dx); g(21, flip((bb.minY + bb.maxY) / 2 + dy));
  }
  g(0, 'ENDSEC'); g(0, 'EOF');
  const lines: string[] = [];
  for (let i = 0; i < out.length; i += 2) lines.push(String(out[i]).padStart(3, ' '), String(out[i + 1]));
  return { body: Buffer.from(lines.join('\r\n') + '\r\n'), contentType: 'application/dxf', fileName: `${safeName(ctx.project.name)}_pattern.dxf` };
}

export function measurementsCsv(ctx: Pick<Ctx, 'doc' | 'project'>): ExportOutput {
  const schema = getSchema(ctx.doc.garmentTemplateId);
  const fit = ctx.doc.fit as FitProfile;
  const chart = buildSizeChart(schema.garmentTemplateId, fit);
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = [['Measurement', 'Group', 'Type', 'This design (cm)', ...SIZE_CODES.map((s) => `${s} (cm)`)].map(q).join(',')];
  for (const d of schema.definitions) rows.push([q(d.label), q(d.group), q(d.kind), r1(ctx.doc.measurements[d.key] ?? NaN), ...SIZE_CODES.map((s) => r1(chart[s][d.key] ?? NaN))].join(','));
  return { body: Buffer.from('﻿' + rows.join('\r\n')), contentType: 'text/csv', fileName: `${safeName(ctx.project.name)}_measurements.csv` };
}

// ───────────── technical pack PDF ─────────────

const FOREST = '#1f4d3a';
const INK = '#12301f';
const MUTED = '#5b6b60';
const LINE = '#d9d1c1';

function careFor(composition: string): string[] {
  const c = composition.toLowerCase();
  if (c.includes('silk')) return ['Hand wash cold or dry clean', 'Do not tumble dry', 'Cool iron on reverse', 'Do not bleach'];
  if (c.includes('wool')) return ['Dry clean or hand wash cold (wool cycle)', 'Dry flat', 'Cool iron with press cloth', 'Do not bleach'];
  if (c.includes('elastane') || c.includes('nylon')) return ['Machine wash cold, gentle', 'Do not tumble dry', 'Do not iron print', 'Do not bleach'];
  if (c.includes('polyester')) return ['Machine wash 30 °C', 'Tumble dry low', 'Low iron, avoid print', 'Do not bleach'];
  return ['Machine wash 30 °C inside out', 'Tumble dry low', 'Warm iron, avoid print', 'Do not bleach'];
}

export async function techPackPdf(projectId: string, viewKeys: { label: string; key: string }[] = []): Promise<ExportOutput> {
  const ctx = await loadCtx(projectId, viewKeys);
  const { doc, project, pieces } = ctx;
  const tpl = getTemplate(doc.garmentTemplateId);
  const schema = getSchema(doc.garmentTemplateId);
  const fabric = FABRICS.find((f) => f.id === doc.fabricId);
  const unit = doc.unit;
  const fmt = (cm: number | undefined) => (cm === undefined || !Number.isFinite(cm) ? '—' : unit === 'in' ? `${(cm / 2.54).toFixed(2)} in` : `${r1(cm)} cm`);

  const pdf = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36, info: { Title: `${project.name} — Technical Pack`, Author: project.organization.name, Creator: 'DropMesh' } });
  const chunks: Buffer[] = [];
  pdf.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve) => pdf.on('end', () => resolve()));
  const W = pdf.page.width, M = 36;
  let page = 0;

  const header = (title: string) => {
    if (page++) pdf.addPage();
    pdf.rect(0, 0, W, 46).fill(FOREST);
    pdf.fill('#f3eee3').font('Helvetica-Bold').fontSize(13).text('dropmesh', M, 16, { continued: true }).font('Helvetica').fontSize(10).text(`   Technical pack · ${project.name}`, { continued: false });
    pdf.fontSize(9).text(`${title}   ·   page ${page}`, M, 18, { width: W - 2 * M, align: 'right' });
    pdf.fill(INK).font('Helvetica-Bold').fontSize(16).text(title, M, 64);
    pdf.moveDown(0.4);
  };
  const table = (cols: { label: string; w: number; align?: 'left' | 'right' | 'center' }[], rows: string[][], x = M, size = 8.5) => {
    let y = pdf.y + 4;
    const rowH = size + 7;
    const drawHead = () => {
      pdf.rect(x, y, cols.reduce((s, c) => s + c.w, 0), rowH).fill('#ebe5d8');
      let cx = x;
      pdf.fill(INK).font('Helvetica-Bold').fontSize(size);
      for (const c of cols) { pdf.text(c.label, cx + 4, y + 4, { width: c.w - 8, align: c.align ?? 'left', lineBreak: false }); cx += c.w; }
      y += rowH;
    };
    drawHead();
    pdf.font('Helvetica').fontSize(size);
    for (const r of rows) {
      if (y + rowH > pdf.page.height - M) { pdf.addPage(); page++; y = M; drawHead(); pdf.font('Helvetica').fontSize(size); }
      let cx = x;
      pdf.fill(INK);
      cols.forEach((c, i) => { pdf.text(r[i] ?? '', cx + 4, y + 4, { width: c.w - 8, align: c.align ?? 'left', lineBreak: false, ellipsis: true }); cx += c.w; });
      pdf.moveTo(x, y + rowH).lineTo(cx, y + rowH).lineWidth(0.4).stroke(LINE);
      y += rowH;
    }
    pdf.y = y + 6;
    pdf.x = M;
  };
  const kv = (pairs: [string, string][], x: number, y: number, w: number) => {
    pdf.y = y;
    for (const [k, v] of pairs) {
      const yy = pdf.y;
      pdf.fill(MUTED).font('Helvetica').fontSize(8.5).text(k, x, yy, { width: 110 });
      pdf.fill(INK).font('Helvetica-Bold').fontSize(9).text(v, x + 112, yy, { width: w - 112 });
      pdf.moveDown(0.35);
    }
  };

  // 1. Cover / summary + technical views
  header('Style summary');
  const top = pdf.y + 4;
  kv(
    [
      ['Style', project.name],
      ['Garment', tpl?.name ?? doc.garmentTemplateId],
      ['Brand', project.organization.name],
      ['Status', project.status.replace('_', ' ').toLowerCase()],
      ['Base size / fit', `${doc.size} · ${doc.fit}${doc.cut ? ` · ${doc.cut} cut` : ''}`],
      ['Fabric', fabric ? `${fabric.name} — ${fabric.composition}, ${fabric.physical.gsm} gsm` : doc.fabricId],
      ['Body colour', doc.colorHex.toUpperCase()],
      ['Order quantity', doc.orderQuantity ? String(doc.orderQuantity) : '—'],
      ['Revision', ctx.versions[0] ? `v${ctx.versions[0].number}${ctx.versions[0].label ? ` (${ctx.versions[0].label})` : ''}` : 'Working copy'],
      ['Generated', new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'],
    ],
    M,
    top,
    300,
  );
  if (project.description) pdf.fill(MUTED).font('Helvetica-Oblique').fontSize(9).text(project.description, M, pdf.y + 6, { width: 300 });
  // Views: client-rendered front/back/side if supplied, else the saved thumbnail.
  const imgs: { label: string; buf: Buffer }[] = [];
  for (const v of ctx.views) {
    const b = await readObject(v.key);
    if (b && (sniffImage(b) === 'image/png' || sniffImage(b) === 'image/jpeg')) imgs.push({ label: v.label, buf: b });
  }
  if (!imgs.length && project.thumbnailKey) {
    const b = await readObject(project.thumbnailKey);
    if (b && (sniffImage(b) === 'image/png' || sniffImage(b) === 'image/jpeg')) imgs.push({ label: 'Mockup', buf: b });
  }
  const vx = M + 330, vw = W - vx - M;
  if (imgs.length) {
    const each = Math.min(vw / imgs.length, 260);
    imgs.forEach((im, i) => {
      const x = vx + i * each;
      pdf.rect(x + 2, top, each - 4, 330).lineWidth(0.5).stroke(LINE);
      try { pdf.image(im.buf, x + 6, top + 4, { fit: [each - 12, 300], align: 'center', valign: 'center' }); } catch { /* unsupported image variant */ }
      pdf.fill(MUTED).font('Helvetica').fontSize(8).text(im.label, x, top + 314, { width: each, align: 'center' });
    });
  } else {
    pdf.rect(vx, top, vw, 330).lineWidth(0.5).stroke(LINE);
    pdf.fill(MUTED).fontSize(9).text('Save the project in the studio to include a 3D mockup here.', vx, top + 160, { width: vw, align: 'center' });
  }

  // 2. Measurements + size chart
  header('Measurement sheet');
  const defs = schema.definitions;
  table(
    [{ label: 'Point of measure', w: 170 }, { label: 'Group', w: 90 }, { label: 'Type', w: 70 }, { label: `This design (${doc.size})`, w: 100, align: 'right' }, { label: 'How to measure', w: W - 2 * M - 430 }],
    defs.map((d) => [d.label, d.group, d.kind, fmt(doc.measurements[d.key]), d.description]),
  );
  header(`Graded size chart (${doc.fit})`);
  const chart = buildSizeChart(schema.garmentTemplateId, doc.fit as FitProfile);
  const sizeW = (W - 2 * M - 170) / SIZE_CODES.length;
  table([{ label: 'Point of measure', w: 170 }, ...SIZE_CODES.map((s) => ({ label: s, w: sizeW, align: 'right' as const }))], defs.map((d) => [d.label, ...SIZE_CODES.map((s) => (unit === 'in' ? ((chart[s][d.key] ?? 0) / 2.54).toFixed(2) : String(r1(chart[s][d.key] ?? NaN))))]), M, 8);
  pdf.fill(MUTED).fontSize(8).text(`Values in ${unit === 'in' ? 'inches' : 'centimetres'}, flat measurements. Tolerance ±1 cm (±0.5 cm under 10 cm).`);

  // 3. Pattern pieces
  header('Pattern pieces');
  const { placed, width, height } = layout(pieces, 220);
  const areaW = W - 2 * M - 250, areaH = pdf.page.height - pdf.y - M - 10;
  const s = Math.min(areaW / width, areaH / height);
  const ox = M, oy = pdf.y;
  for (const { piece, dx, dy } of placed) {
    const pts = (arr: [number, number][]) => arr.map(([x, y]) => [ox + (x + dx) * s, oy + (y + dy) * s] as [number, number]);
    const cut = pts(piece.cutLine as [number, number][]);
    pdf.polygon(...cut).lineWidth(0.8).stroke(INK);
    pdf.polygon(...pts(piece.outline as [number, number][])).dash(2, { space: 1.5 }).lineWidth(0.4).stroke(MUTED).undash();
    const b = piece.bounds;
    pdf.fill(INK).font('Helvetica-Bold').fontSize(7).text(piece.name, ox + ((b.minX + b.maxX) / 2 + dx) * s - 40, oy + ((b.minY + b.maxY) / 2 + dy) * s - 4, { width: 80, align: 'center' });
  }
  pdf.fill(MUTED).font('Helvetica').fontSize(7.5).text(`Scale 1:${Math.round(1 / (s / 28.3465))} — solid: cut line, dashed: seam line. Use the SVG/DXF export for full-scale patterns.`, M, pdf.page.height - M - 8);
  pdf.y = 92;
  table(
    [{ label: 'Piece', w: 110 }, { label: 'Cut', w: 34, align: 'center' }, { label: 'Size (cm)', w: 76, align: 'right' }],
    pieces.map((p) => [p.name, `${p.cutCount}${p.mirrored ? 'M' : ''}`, `${r1(p.bounds.maxX - p.bounds.minX)} × ${r1(p.bounds.maxY - p.bounds.minY)}`]),
    W - M - 220,
  );

  // 4. Bill of materials + colourways
  header('Bill of materials & colourways');
  const shellArea = pieces.reduce((sum, p) => {
    const xs = p.cutLine.map((q) => q[0]), ys = p.cutLine.map((q) => q[1]);
    return sum + (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) * p.cutCount;
  }, 0);
  const fabricM2 = (shellArea / 10000) * 1.15; // bounding boxes + 15 % marker waste
  const gsm = fabric?.physical.gsm ?? 180;
  const family = garmentFamily(doc.garmentTemplateId);
  table(
    [{ label: 'Item', w: 150 }, { label: 'Description', w: 260 }, { label: 'Placement', w: 140 }, { label: 'Qty / garment', w: 110, align: 'right' }, { label: 'Supplier', w: W - 2 * M - 660 }],
    [
      ['Shell fabric', fabric ? `${fabric.name}, ${fabric.composition}, ${gsm} gsm` : doc.fabricId, 'All body pieces', `${fabricM2.toFixed(2)} m² (${Math.round(fabricM2 * gsm)} g)`, 'TBD'],
      ...(family === 'tshirt-classic' || family === 'sweatshirt' ? [['Rib trim', '1×1 rib, 95/5 cotton/elastane', 'Neckband', '1 pc', 'TBD']] : []),
      ...(family === 'sweatshirt' ? [['Rib trim', '2×2 rib', 'Cuffs, waistband', '3 pcs', 'TBD']] : []),
      ...(family === 'hoodie-pullover' ? [['Rib trim', '2×2 rib', 'Cuffs, waistband', '3 pcs', 'TBD'], ['Drawcord', `Flat cord, ${doc.measurements.drawstringLength ?? 140} cm, metal aglets`, 'Hood', '1 pc', 'TBD'], ['Eyelets', 'Metal eyelet 8 mm', 'Hood front', '2 pcs', 'TBD']] : []),
      ...(isBottomsTemplate(doc.garmentTemplateId) ? [['Elastic', '35 mm woven elastic', 'Waistband', `${r1((doc.measurements.waist ?? 38) * 2 * 0.9)} cm`, 'TBD'], ['Drawcord', 'Flat cord 120 cm', 'Waistband', '1 pc', 'TBD']] : []),
      ['Thread', 'Polyester core-spun, colour-matched', 'All seams', `≈ ${Math.round(ctx.pieces.reduce((n, p) => n + p.edges.reduce((m, e) => m + edgeLength(p, e.id), 0) * p.cutCount, 0) / 100 * 6)} m`, 'TBD'],
      ['Main label', 'Woven brand label', 'Centre back neck', '1 pc', 'TBD'],
      ['Care label', 'Printed satin, content + care', 'Left side seam', '1 pc', 'TBD'],
      ...doc.layers.map((l) => ['Decoration', `${l.kind === 'text' ? `Text "${(l as { text: string }).text}"` : l.name} — ${l.technique}`, l.panelId, '1', 'TBD']),
    ],
  );
  pdf.font('Helvetica-Bold').fontSize(11).fill(INK).text('Colourway', M, pdf.y + 6);
  const swatches: [string, string][] = [['Body', doc.colorHex], ...(doc.trimColorHex ? [['Trim', doc.trimColorHex] as [string, string]] : []), ...Object.entries(doc.panelColors ?? {}).map(([k, v]) => [k, v] as [string, string]), ...(doc.insideColorHex ? [['Inside', doc.insideColorHex] as [string, string]] : [])];
  let sx = M;
  const sy = pdf.y + 6;
  for (const [label, hex] of swatches) {
    pdf.rect(sx, sy, 46, 30).fill(hex).rect(sx, sy, 46, 30).lineWidth(0.5).stroke(LINE);
    pdf.fill(INK).font('Helvetica').fontSize(7.5).text(label, sx, sy + 34, { width: 60 }).fill(MUTED).text(hex.toUpperCase(), sx, sy + 44, { width: 60 });
    sx += 64;
  }

  // 5. Artwork placement
  header('Artwork placement');
  if (doc.layers.length) {
    table(
      [{ label: '#', w: 24 }, { label: 'Artwork', w: 200 }, { label: 'Panel', w: 100 }, { label: 'Centre x / y (cm)', w: 110, align: 'right' }, { label: 'Size w × h (cm)', w: 110, align: 'right' }, { label: 'Rotation', w: 60, align: 'right' }, { label: 'Technique', w: 100 }, { label: 'Opacity', w: W - 2 * M - 704, align: 'right' }],
      doc.layers.map((l, i) => [String(i + 1), l.kind === 'text' ? `Text: ${(l as { text: string }).text}` : l.name, l.panelId, `${r1(l.transform.x)} / ${r1(l.transform.y)}`, `${r1(l.transform.width)} × ${r1(l.transform.height)}`, `${r1(l.transform.rotation)}°`, l.technique + (l.print === 'all-over' ? ' (all-over)' : ''), `${Math.round(l.opacity * 100)}%`]),
    );
    pdf.fill(MUTED).fontSize(8).text('Positions are panel-local: x from the panel centre line (+ to the wearer’s left when viewed from outside), y down from the high point of shoulder (bodies) or the sleeve cap (sleeves).');
  } else pdf.fill(MUTED).fontSize(10).text('No artwork on this design.');

  // 6. Construction, stitching, care, revisions
  header('Construction, stitching & care');
  pdf.font('Helvetica-Bold').fontSize(11).fill(INK).text('Construction sequence');
  pdf.font('Helvetica').fontSize(9);
  (tpl?.constructionNotes ?? []).forEach((n, i) => pdf.text(`${i + 1}. ${n}`, { width: 420 }));
  pdf.moveDown(0.6);
  pdf.font('Helvetica-Bold').fontSize(11).text('Seams & stitching');
  const checks = validateSewing(pieces, ctx.sewing);
  table(
    [{ label: 'Seam', w: 160 }, { label: 'Stitch', w: 110 }, { label: 'SPI', w: 40, align: 'right' }, { label: 'Length A / B (cm)', w: 110, align: 'right' }],
    ctx.sewing.map((r) => {
      const c = checks.find((x) => x.id === r.id);
      return [`${r.a.pieceId}.${r.a.edgeId} ↔ ${r.b.pieceId}.${r.b.edgeId}`.replace(/↔/g, '<->'), r.stitch.type, String(r.stitch.spi), c ? `${r1(c.lengthA)} / ${r1(c.lengthB)}` : '—'];
    }),
  );
  const rx = M + 470;
  pdf.font('Helvetica-Bold').fontSize(11).fill(INK).text('Labels & care', rx, 92);
  pdf.font('Helvetica').fontSize(9).text(`Content: ${fabric?.composition ?? '—'}`, rx, pdf.y + 2, { width: W - rx - M });
  for (const c of careFor(fabric?.composition ?? '')) pdf.text(`• ${c}`, rx, pdf.y + 1, { width: W - rx - M });
  pdf.text('Main label: centre back neck. Care label: left side seam, 8 cm above hem.', rx, pdf.y + 4, { width: W - rx - M });
  pdf.font('Helvetica-Bold').fontSize(11).text('Revision history', rx, pdf.y + 14);
  pdf.font('Helvetica').fontSize(8.5);
  if (ctx.versions.length) for (const v of ctx.versions) pdf.text(`v${v.number}  ${v.createdAt.toISOString().slice(0, 10)}  ${v.createdBy.name}${v.label ? ` — ${v.label}` : ''}`, rx, pdf.y + 1, { width: W - rx - M });
  else pdf.text('No saved versions yet (working copy).', rx, pdf.y + 1);

  pdf.end();
  await done;
  return { body: Buffer.concat(chunks), contentType: 'application/pdf', fileName: `${safeName(project.name)}_techpack.pdf` };
}

export async function generateServerExport(format: ServerExportFormat, projectId: string, params: { views?: { label: string; key: string }[] }): Promise<ExportOutput> {
  if (format === 'techpack-pdf') return techPackPdf(projectId, params.views ?? []);
  const ctx = await loadCtx(projectId);
  if (format === 'pattern-svg') return patternSvg(ctx);
  if (format === 'pattern-dxf') return patternDxf(ctx);
  return measurementsCsv(ctx);
}
