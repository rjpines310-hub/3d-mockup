/** Import (images, SVG, fonts, project files) and export (SVG, PNG, JPG, PDF, project file). */
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildPdf,
  createImage,
  flatten,
  newId,
  type AssetMeta,
  type CanvasDocument,
  type Page,
  type TextNode,
} from '@loomcad/canvas-engine';
import { PageSvg, type RenderContext } from './render/PageSvg';
import { assetDataUrl, assetUrl, dataUrlToBlob, ensureAssets, putAsset } from './db';
import { embeddedFontCss, registerCustomFont } from './fonts';
import { fontUsage } from './text';
import { currentPage, useDesigner } from './store';

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp', 'image/gif'];
export const FONT_EXT = /\.(ttf|otf|woff2?)$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image'));
    img.src = url;
  });
}

/** Store an image blob as an asset and return its metadata. */
export async function storeImage(blob: Blob, name: string): Promise<AssetMeta> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const meta: AssetMeta = { id: newId('ast'), name, mime: blob.type || 'image/png', width: img.naturalWidth || 1024, height: img.naturalHeight || 1024, kind: 'image' };
    await putAsset(blob, meta);
    useDesigner.getState().addAsset(meta);
    return meta;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Import image files and place them centred on the current page (fitted to 60% of it). */
export async function importImages(files: File[] | Blob[], opts: { place?: boolean } = {}): Promise<{ added: AssetMeta[]; errors: string[] }> {
  const added: AssetMeta[] = [];
  const errors: string[] = [];
  for (const f of files) {
    const name = (f as File).name ?? 'Pasted image';
    if (!IMAGE_TYPES.includes(f.type)) {
      errors.push(`${name}: unsupported (PNG, JPG, SVG, WebP, GIF)`);
      continue;
    }
    if (f.size > MAX_IMAGE_BYTES) {
      errors.push(`${name}: larger than 25 MB`);
      continue;
    }
    try {
      added.push(await storeImage(f, name));
    } catch (e) {
      errors.push(`${name}: ${(e as Error).message}`);
    }
  }
  if (opts.place !== false) added.forEach((a, i) => placeImage(a, i * 24));
  return { added, errors };
}

export function placeImage(a: AssetMeta, offset = 0, at?: { x: number; y: number }) {
  const s = useDesigner.getState();
  const page = currentPage(s);
  const k = Math.min(1, (page.width * 0.6) / a.width, (page.height * 0.6) / a.height);
  const w = a.width * k, h = a.height * k;
  const cx = at?.x ?? page.width / 2, cy = at?.y ?? page.height / 2;
  s.addNodes([createImage(a.id, a.name.replace(/\.[^.]+$/, ''), cx - w / 2 + offset, cy - h / 2 + offset, w, h)], `Add ${a.name}`);
}

export async function importFont(file: File): Promise<string> {
  const family = file.name.replace(FONT_EXT, '').replace(/[-_](regular|bold|italic|light|medium|black|semibold|thin|\d+)$/i, '').replace(/[-_]+/g, ' ').trim() || 'Custom font';
  const meta: AssetMeta = { id: newId('font'), name: file.name, mime: file.type || 'font/ttf', width: 0, height: 0, kind: 'font' };
  await registerCustomFont(family, meta.id, file);
  await putAsset(file, meta);
  const s = useDesigner.getState();
  s.commit(`Add font ${family}`, (d) => ({ ...d, assets: { ...d.assets, [meta.id]: meta }, fonts: [...d.fonts.filter((f) => f.family !== family), { family, assetId: meta.id }] }));
  return family;
}

/** Load all assets and custom fonts a document needs. Returns missing asset names. */
export async function prepareDocument(doc: CanvasDocument): Promise<string[]> {
  const failed = await ensureAssets(Object.values(doc.assets).filter((a) => a.kind === 'image').map((a) => a.id));
  for (const f of doc.fonts) await registerCustomFont(f.family, f.assetId).catch(() => failed.push(f.assetId));
  return failed.map((id) => doc.assets[id]?.name ?? id);
}

// ───────────────────────────── project files ─────────────────────────────

interface ProjectFile {
  format: 'loomcad-design';
  version: 1;
  doc: CanvasDocument;
  assets: Record<string, string>;
}

export async function exportProjectFile(doc: CanvasDocument): Promise<Blob> {
  const assets: Record<string, string> = {};
  for (const id of Object.keys(doc.assets)) assets[id] = await assetDataUrl(id).catch(() => '');
  const file: ProjectFile = { format: 'loomcad-design', version: 1, doc, assets };
  return new Blob([JSON.stringify(file)], { type: 'application/json' });
}

export async function importProjectFile(file: File): Promise<CanvasDocument> {
  const data = JSON.parse(await file.text()) as ProjectFile;
  if (data?.format !== 'loomcad-design' || !data.doc?.pages?.length) throw new Error('Not a DropMesh design file');
  for (const [id, url] of Object.entries(data.assets ?? {})) {
    const meta = data.doc.assets[id];
    if (url && meta) await putAsset(await dataUrlToBlob(url), meta);
  }
  // Imported files become a new design, so they never overwrite the original.
  return { ...data.doc, id: newId('doc'), name: data.doc.name, updatedAt: new Date().toISOString() };
}

// ───────────────────────────── page export ─────────────────────────────

function pageAssetIds(page: Page): string[] {
  const ids = new Set<string>();
  if (page.background.assetId) ids.add(page.background.assetId);
  for (const n of flatten(page.nodes)) {
    if (n.type === 'image') ids.add(n.assetId);
    if (n.layerMask?.enabled) ids.add(n.layerMask.assetId);
  }
  return [...ids];
}

/** Standalone SVG markup for a page: assets inlined, fonts embedded. */
export async function pageToSvg(doc: CanvasDocument, page: Page, opts: { background?: boolean; width?: number; height?: number } = {}): Promise<{ svg: string; missingFonts: string[] }> {
  const data = new Map<string, string>();
  for (const id of pageAssetIds(page)) data.set(id, await assetDataUrl(id));
  const ctx: RenderContext = {
    resolve: (id) => data.get(id),
    assetSize: (id) => doc.assets[id],
    idPrefix: 'x',
  };
  const texts = flatten(page.nodes).filter((n): n is TextNode => n.type === 'text' && n.visible);
  const { css, missing } = await embeddedFontCss(fontUsage(texts), doc.fonts);
  const markup = renderToStaticMarkup(<PageSvg page={page} ctx={ctx} width={opts.width ?? page.width} height={opts.height ?? page.height} styleCss={css} background={opts.background !== false} />);
  return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${markup}`, missingFonts: missing };
}

/** Render a page to a canvas at `scale` (1 = page pixels). */
export async function rasterizePage(doc: CanvasDocument, page: Page, opts: { scale?: number; width?: number; height?: number; background?: boolean; fill?: string } = {}): Promise<HTMLCanvasElement> {
  const w = Math.round(opts.width ?? page.width * (opts.scale ?? 1));
  const h = Math.round(opts.height ?? page.height * (opts.scale ?? 1));
  if (w * h > 16384 * 16384 || w > 16384 || h > 16384) throw new Error('Export size too large for the browser (max 16384 px per side)');
  const { svg } = await pageToSvg(doc, page, { background: opts.background, width: w, height: h });
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = await loadImage(url);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d')!;
    if (opts.fill) {
      g.fillStyle = opts.fill;
      g.fillRect(0, 0, w, h);
    }
    g.drawImage(img, 0, 0, w, h);
    return c;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const canvasToBlob = (c: HTMLCanvasElement, type = 'image/png', quality?: number) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed'))), type, quality));

export type ExportFormat = 'png' | 'jpg' | 'svg' | 'pdf';

export interface ExportOptions {
  format: ExportFormat;
  scale: number;
  /** Override pixel size (keeps aspect if only one is set). */
  width?: number;
  height?: number;
  transparent: boolean;
  quality: number;
  /** Page ids to export (PDF: all selected become pages; images: one file per page). */
  pageIds: string[];
}

export async function exportDesign(doc: CanvasDocument, o: ExportOptions): Promise<{ blob: Blob; filename: string }[]> {
  const base = doc.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'design';
  const pages = o.pageIds.map((id) => doc.pages.find((p) => p.id === id)).filter((p): p is Page => !!p);
  const multi = pages.length > 1;
  const size = (p: Page) => {
    if (o.width && o.height) return { width: o.width, height: o.height };
    if (o.width) return { width: o.width, height: Math.round((o.width * p.height) / p.width) };
    if (o.height) return { width: Math.round((o.height * p.width) / p.height), height: o.height };
    return { width: Math.round(p.width * o.scale), height: Math.round(p.height * o.scale) };
  };
  if (o.format === 'pdf') {
    const pdfPages = [];
    for (const p of pages) {
      const s = size(p);
      const c = await rasterizePage(doc, p, { ...s, fill: '#ffffff' });
      const jpeg = new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', o.quality)).arrayBuffer());
      // Page size: CSS pixels at 96 dpi → points.
      pdfPages.push({ widthPt: p.width * 0.75, heightPt: p.height * 0.75, jpeg, pixelWidth: c.width, pixelHeight: c.height });
    }
    const bytes = buildPdf(pdfPages, doc.name);
    return [{ blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }), filename: `${base}.pdf` }];
  }
  const out: { blob: Blob; filename: string }[] = [];
  for (const [i, p] of pages.entries()) {
    const suffix = multi ? `_${i + 1}` : '';
    if (o.format === 'svg') {
      const s = size(p);
      const { svg } = await pageToSvg(doc, p, { background: !o.transparent, ...s });
      out.push({ blob: new Blob([svg], { type: 'image/svg+xml' }), filename: `${base}${suffix}.svg` });
    } else {
      const s = size(p);
      const jpg = o.format === 'jpg';
      const c = await rasterizePage(doc, p, { ...s, background: jpg || !o.transparent, fill: jpg ? '#ffffff' : undefined });
      out.push({ blob: await canvasToBlob(c, jpg ? 'image/jpeg' : 'image/png', jpg ? o.quality : undefined), filename: `${base}${suffix}.${jpg ? 'jpg' : 'png'}` });
    }
  }
  return out;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Live render context for the editor. */
export function editorContext(doc: CanvasDocument, revision: number, extra: Partial<RenderContext> = {}): RenderContext {
  void revision;
  return { resolve: (id) => assetUrl(id), assetSize: (id) => doc.assets[id], idPrefix: 'e', ...extra };
}
