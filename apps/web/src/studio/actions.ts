import * as THREE from 'three';
import type { ArtworkAsset, PanelPoint } from '@loomcad/shared-types';
import { renditionsFor } from '@/lib/images';
import { createImageLayer, createTextLayer, newId, primaryZone, zoneAt } from '@loomcad/design-engine';
import { api } from '@/lib/api';
import { useStudio } from './store';
import { bridge } from './bridge';
import { loadImage, measureTextAspect, primeAssetRaster } from './rasters';
import { parseGlb } from './customModel';
import { detectTemplate, parseReference, referenceFromBuild } from './reference';
import { putModel } from './modelStore';
import type { GarmentCanvas } from '@/designer/garment';

const ACCEPTED = ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'];
export const ACCEPT_ATTR = ACCEPTED.join(',');
const MAX_BYTES = 15 * 1024 * 1024;

/** Import user files as artwork assets. In project mode they are uploaded to object storage. */
export async function importArtworkFiles(files: File[], projectId: string | null): Promise<{ added: ArtworkAsset[]; errors: string[] }> {
  const added: ArtworkAsset[] = [];
  const errors: string[] = [];
  for (const file of files) {
    if (!ACCEPTED.includes(file.type)) {
      errors.push(`${file.name}: unsupported type (use PNG, JPG, SVG or WebP)`);
      continue;
    }
    if (file.size > MAX_BYTES) {
      errors.push(`${file.name}: larger than 15 MB`);
      continue;
    }
    const localUrl = URL.createObjectURL(file);
    try {
      const img = await loadImage(localUrl);
      const width = img.naturalWidth || 1024;
      const height = img.naturalHeight || 1024;
      let asset: ArtworkAsset;
      if (projectId) {
        // Small / medium renditions travel with the upload: lists and thumbnails load those, not the original.
        asset = await api.uploadAsset(projectId, file, { name: file.name, width, height }, await renditionsFor(file, img));
      } else {
        asset = { id: newId('ast'), name: file.name, url: localUrl, mimeType: file.type, width, height };
      }
      primeAssetRaster(asset.id, img);
      useStudio.getState().addAsset(asset);
      added.push(asset);
    } catch (e) {
      errors.push(`${file.name}: ${(e as Error).message}`);
    }
  }
  return { added, errors };
}

const MAX_MODEL_BYTES = 60 * 1024 * 1024;

/**
 * Import a GLB garment model (e.g. draped in CLO3D / Marvelous Designer). It is checked by parsing it
 * first; then uploaded (project mode) or kept in this browser (local mode) and used for the 3D view.
 */
export async function importGarmentModel(file: File, projectId: string | null): Promise<string | null> {
  if (!/\.glb$/i.test(file.name)) return 'Use a .glb file (binary glTF). Export from CLO3D, Marvelous Designer or Blender as GLB.';
  if (file.size > MAX_MODEL_BYTES) return 'The model is larger than 60 MB. Compress it (Draco or Meshopt) first.';
  const buf = await file.arrayBuffer();
  if (new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'glTF') return 'Not a GLB file.';
  let parsed;
  try {
    parsed = await parseGlb(buf.slice(0));
  } catch (e) {
    return `Could not read the model: ${(e as Error).message}`;
  }
  // Measurements apply to the model's garment type (a pair of trousers gets trouser measurements).
  const s0 = useStudio.getState();
  const type = detectTemplate(referenceFromBuild(parsed), s0.doc.garmentTemplateId);
  if (type !== s0.doc.garmentTemplateId) s0.setTemplate(type);
  const glb = new File([buf], file.name, { type: 'model/gltf-binary' });
  let url: string;
  if (projectId) {
    const a = await api.uploadAsset(projectId, glb, { name: file.name, width: 1, height: 1 });
    url = a.url;
  } else {
    const id = newId('mdl');
    await putModel(id, glb);
    url = `idb:${id}`;
  }
  // Imported at the current measurements: editing them (or the size) reshapes the model from here.
  useStudio.getState().setCustomModel({ url, name: file.name, base: useStudio.getState().doc.measurements });
  return null;
}

/** Store a checked GLB (project upload, or this browser) and return its model URL. */
async function storeGlb(buf: ArrayBuffer, name: string, projectId: string | null): Promise<string> {
  const glb = new File([buf], name, { type: 'model/gltf-binary' });
  if (projectId) return (await api.uploadAsset(projectId, glb, { name, width: 1, height: 1 })).url;
  const id = newId('mdl');
  await putModel(id, glb);
  return `idb:${id}`;
}

/**
 * Import a reference model (e.g. a Meshy GLB): the parametric garment switches to its type and takes
 * its proportions and colour. Returns an error message, or null.
 */
export async function importReferenceModel(file: File, projectId: string | null): Promise<string | null> {
  if (!/\.glb$/i.test(file.name)) return 'Use a .glb file (Meshy: Download → GLB).';
  if (file.size > MAX_MODEL_BYTES) return 'The model is larger than 60 MB.';
  const buf = await file.arrayBuffer();
  if (new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'glTF') return 'Not a GLB file.';
  try {
    await parseReference(buf.slice(0));
  } catch (e) {
    return `Could not read the model: ${(e as Error).message}`;
  }
  try {
    const url = await storeGlb(buf, file.name, projectId);
    await useStudio.getState().setReference({ url, name: file.name });
  } catch (e) {
    return `Could not use the model: ${(e as Error).message}`;
  }
  return null;
}

/** The printable panel most facing the camera, used for click-to-place. */
export function facingPanel(): string {
  const cam = bridge.camera;
  const p = cam?.position;
  const panels = useStudio.getState().build.panels;
  const side = !p || Math.abs(p.x) > Math.abs(p.z) * 1.6 ? null : p.z >= 0 ? 'front' : 'back';
  let want = !p ? 'front' : !side ? (p.x > 0 ? 'sleeve-left' : 'sleeve-right') : side;
  // Bottoms: the leg piece on the camera's side (wearer's left is +x).
  if (panels.some((x) => x.id === 'front-left')) want = `${side ?? (p && p.z < 0 ? 'back' : 'front')}-${p && p.x < 0 ? 'right' : 'left'}`;
  // Imported models may name their pieces differently: fall back to the largest piece.
  if (panels.some((x) => x.id === want) || !panels.length) return want;
  return panels.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a)).id;
}

export function placeAsset(assetId: string, at?: PanelPoint, panelId?: string) {
  const s = useStudio.getState();
  const asset = s.doc.assets.find((a) => a.id === assetId);
  if (!asset) return;
  let point = at;
  let zone = point ? zoneAt(s.build.zones, point) : null;
  if (!point) {
    zone = primaryZone(s.build.zones, panelId ?? facingPanel());
    if (!zone) return;
    point = { panelId: zone.panelId, ...zone.anchor };
  }
  s.addLayer(createImageLayer(asset, point, zone));
}

export function addTextLayer(text: string, fontFamily: string, color: string, panelId?: string) {
  const s = useStudio.getState();
  const zone = primaryZone(s.build.zones, panelId ?? facingPanel());
  if (!zone) return;
  const base = { text, fontFamily, fontWeight: 800, italic: false };
  const layer = { ...createTextLayer(text, { panelId: zone.panelId, ...zone.anchor }, zone, measureTextAspect(base)), fontFamily, color };
  s.addLayer(layer, 'Add text');
}

// ───────────────────────────── library → garment drag ─────────────────────────────

/**
 * Start dragging an asset from the library. While the pointer moves, the garment surface under
 * the cursor is raycast every animation frame and the store's transient `drag` state drives a
 * live, UV-mapped preview on the fabric. Releasing over a printable zone commits a layer.
 */
export function startLibraryDrag(assetId: string, e: React.PointerEvent) {
  if (e.button !== 0) return;
  e.preventDefault();
  const startX = e.clientX;
  const startY = e.clientY;
  let moved = false;
  let raf = 0;
  let last = { x: e.clientX, y: e.clientY };
  const store = useStudio.getState();
  store.select(null);
  store.setDrag({ assetId, hit: null, clientX: e.clientX, clientY: e.clientY, overCanvas: false });

  const update = () => {
    raf = 0;
    const over = bridge.isOverCanvas(last.x, last.y);
    const zones = useStudio.getState().build.zones;
    const hit3d = over ? bridge.raycast(last.x, last.y) : null;
    // Not over the 3D garment: maybe over a piece in the 2D pattern editor (any point on a piece is printable there).
    const hit2d = hit3d ? null : bridge.patternPick?.(last.x, last.y) ?? null;
    const hit = hit3d ?? hit2d;
    const zone = hit ? zoneAt(zones, hit) : null;
    useStudio.getState().setDrag({ assetId, hit: hit ? { panelId: hit.panelId, x: hit.x, y: hit.y, zone, onPattern: !!hit2d } : null, clientX: last.x, clientY: last.y, overCanvas: over || !!hit2d });
  };
  const onMove = (ev: PointerEvent) => {
    last = { x: ev.clientX, y: ev.clientY };
    if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 4) moved = true;
    if (!raf) raf = requestAnimationFrame(update);
  };
  const onUp = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('keydown', onKey);
    if (raf) cancelAnimationFrame(raf);
    last = { x: ev.clientX, y: ev.clientY };
    if (!moved) {
      useStudio.getState().setDrag(null);
      placeAsset(assetId); // click = place on the panel facing the camera
      return;
    }
    update();
    const d = useStudio.getState().drag;
    useStudio.getState().setDrag(null);
    if (d?.hit && (d.hit.zone || d.hit.onPattern)) placeAsset(assetId, { panelId: d.hit.panelId, x: d.hit.x, y: d.hit.y });
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey);
      useStudio.getState().setDrag(null);
    }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('keydown', onKey);
}

// ───────────────────────────── screenshot export ─────────────────────────────

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Render a clean frame (no handles, grid or zone guides) and return it as a PNG data URL. */
export async function captureMockup(opts: { transparent: boolean }): Promise<string> {
  const gl = bridge.gl;
  if (!gl) throw new Error('Viewport not ready');
  const s = useStudio.getState();
  s.setCapturing(true, opts.transparent);
  try {
    await nextFrame();
    await nextFrame();
    await nextFrame();
    const src = gl.domElement;
    // Transparent export, or the photo scene (whose backdrop is part of the render): the canvas is the image.
    if (opts.transparent || s.viewport.scene === 'photo') return src.toDataURL('image/png');
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d')!;
    const bg = s.viewport.background;
    const grad = ctx.createRadialGradient(out.width / 2, out.height * 0.4, 0, out.width / 2, out.height * 0.4, Math.max(out.width, out.height) * 0.75);
    grad.addColorStop(0, shade(bg, 14));
    grad.addColorStop(1, bg);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    return out.toDataURL('image/png');
  } finally {
    useStudio.getState().setCapturing(false);
  }
}

/** Re-encode a capture as PNG or JPG, scaled down so its long edge fits `maxPx` (the plan's export limit). */
export async function encodeCapture(dataUrl: string, format: 'png' | 'jpg', maxPx: number): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImage(dataUrl);
  const s = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s);
  c.height = Math.round(img.naturalHeight * s);
  const g = c.getContext('2d')!;
  if (format === 'jpg') {
    // JPG has no alpha: flatten onto the studio backdrop.
    g.fillStyle = useStudio.getState().viewport.background;
    g.fillRect(0, 0, c.width, c.height);
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('Could not encode the image'))), format === 'jpg' ? 'image/jpeg' : 'image/png', 0.92));
  return { blob, width: c.width, height: c.height };
}

/** Wait until the camera has finished its transition (or a timeout). */
async function cameraSettled(timeoutMs = 2500) {
  const t0 = performance.now();
  await nextFrame();
  await nextFrame();
  while (bridge.controls?.active && performance.now() - t0 < timeoutMs) await nextFrame();
  await nextFrame();
}

/** Front, back and side renders for the tech pack; the camera returns to where it was. */
export async function captureViews(maxPx: number): Promise<{ front: Blob; back: Blob; side: Blob }> {
  const c = bridge.controls;
  if (!c) throw new Error('Viewport not ready');
  const s = useStudio.getState();
  const pos = c.getPosition(new THREE.Vector3());
  const target = c.getTarget(new THREE.Vector3());
  const zoom = c.camera.zoom;
  const spin = s.viewport.autoRotate;
  if (spin) s.setViewport({ autoRotate: false });
  try {
    const out: Record<'front' | 'back' | 'side', Blob> = {} as never;
    for (const [key, view] of [['front', 'front'], ['back', 'back'], ['side', 'left']] as const) {
      useStudio.getState().requestView(view);
      await cameraSettled();
      out[key] = (await encodeCapture(await captureMockup({ transparent: false }), 'png', Math.min(maxPx, 1600))).blob;
    }
    return out;
  } finally {
    await c.setLookAt(pos.x, pos.y, pos.z, target.x, target.y, target.z, false);
    await c.zoomTo(zoom, false);
    if (spin) useStudio.getState().setViewport({ autoRotate: true });
  }
}

function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, v + amt));
  return `rgb(${c(n >> 16)}, ${c((n >> 8) & 255)}, ${c(n & 255)})`;
}

// ───────────────────────────── designer pattern sheet → garment ─────────────────────────────

const PATTERN_PRINT = 'Pattern print · ';

/**
 * Cut a rendered pattern-sheet design into its pieces and print each on its garment panel, filling the
 * piece exactly as drawn. Replaces the previous pattern print. Returns the number of pieces printed.
 */
export async function placePatternPrint(file: File, spec: GarmentCanvas, projectId: string | null): Promise<number> {
  const img = await createImageBitmap(file);
  const sx = img.width / spec.width, sy = img.height / spec.height;
  const panels = useStudio.getState().build.panels;
  const cuts: { piece: GarmentCanvas['pieces'][number]; file: File }[] = [];
  for (const p of spec.pieces) {
    if (!panels.some((x) => x.id === p.id)) continue;
    const w = Math.max(1, Math.round(p.w * sx)), h = Math.max(1, Math.round(p.h * sy));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, p.x * sx, p.y * sy, p.w * sx, p.h * sy, 0, 0, w, h);
    // Nothing drawn on this piece: leave it plain.
    const px = ctx.getImageData(0, 0, w, h).data;
    let used = false;
    for (let i = 3; i < px.length && !used; i += 4 * 7) used = px[i]! > 6;
    if (!used) continue;
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the print'))), 'image/png'));
    cuts.push({ piece: p, file: new File([blob], `${PATTERN_PRINT}${p.label}.png`, { type: 'image/png' }) });
  }
  img.close();
  const r = cuts.length ? await importArtworkFiles(cuts.map((c) => c.file), projectId) : { added: [], errors: [] };
  if (r.errors.length) throw new Error(r.errors[0]);
  const s = useStudio.getState();
  const layers = r.added.map((asset, i) => {
    const { piece } = cuts[i]!;
    const l = createImageLayer(asset, { panelId: piece.id, x: piece.panel.x, y: piece.panel.y }, null, { width: piece.panel.width, height: piece.panel.height });
    return { ...l, name: `${PATTERN_PRINT}${piece.label}`, technique: 'dtg' as const };
  });
  const old = s.doc.layers.filter((l) => l.name.startsWith(PATTERN_PRINT));
  const oldAssets = new Set(old.flatMap((l) => (l.kind === 'image' ? [l.assetId] : [])));
  s.commit('Place pattern print', (d) => ({
    ...d,
    layers: [...d.layers.filter((l) => !l.name.startsWith(PATTERN_PRINT)), ...layers],
    assets: d.assets.filter((a) => !oldAssets.has(a.id) || layers.some((l) => l.assetId === a.id)),
  }));
  return layers.length;
}
