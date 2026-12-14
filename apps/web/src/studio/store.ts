/**
 * Design Studio editor state (Zustand).
 *
 * - `doc` is the persisted DesignDocument. Every committed change goes through `commit()`,
 *   which records an undo snapshot.
 * - Continuous interactions (dragging/resizing/rotating in 3D, scrubbing sliders) use a
 *   transaction: `beginTx()` → many `updateTx()` (no history) → `endTx()` (one history entry).
 * - `preview` is transient render state for drag-from-library placement; it never touches `doc`
 *   until the pointer is released.
 */
import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import type { ArtworkAsset, CustomModelRef, DesignDocument, MeasurementValues, DesignLayer, DesignZone, FitProfile, GarmentCut, GarmentShape, LayerTransform, PanelPoint, SizeCode } from '@loomcad/shared-types';
import { buildGarment, defaultDesignDocument, fabricDrape, getTemplate, templateStartColor, type GarmentBuild, type GarmentForm, type GarmentTemplate } from '@loomcad/garment-engine';
import { FABRICS, resolveFabric } from '@loomcad/material-engine';
import { customBuildFor, loadCustomModel, shareCustomMaps } from './customModel';
import { detectTemplate, loadReference, matchProportions, morphBuild, referenceMeshFor } from './reference';

function hexRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] as const;
}
const hexLightness = (hex: string) => {
  const [r, g, b] = hexRgb(hex);
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
};
const hexChroma = (hex: string) => {
  const [r, g, b] = hexRgb(hex);
  return Math.max(r, g, b) - Math.min(r, g, b);
};

/**
 * Switching garment type moves the design onto that garment's recommended fabric. The colour follows
 * too, unless the user picked their own (one that is neither the old garment's start colour nor the old
 * fabric's natural colour).
 */
function recommendedFabric(d: DesignDocument, t: GarmentTemplate): Partial<DesignDocument> {
  if (d.fabricId === t.defaultFabricId) return {};
  const prevT = getTemplate(d.garmentTemplateId);
  const prevF = FABRICS.find((f) => f.id === d.fabricId);
  const c = d.colorHex.toLowerCase();
  const untouched = (prevT && templateStartColor(prevT) === c) || (prevF && prevF.defaultColor.toLowerCase() === c);
  return { fabricId: t.defaultFabricId, fabricOverrides: {}, ...(untouched ? { colorHex: templateStartColor(t), panelColors: {} } : {}) };
}
import { applyCut, applyMeasurementChange, gradeMeasurements, getSchema } from '@loomcad/measurement-engine';
import { alignInZone, duplicateLayer, moveLayerOrder, primaryZone, type Alignment } from '@loomcad/design-engine';

export type ViewName = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom' | 'three-quarter';
export type PanelTab = 'layers' | 'patterns' | 'measurements' | 'simulation' | 'history';

interface HistoryEntry {
  label: string;
  doc: DesignDocument;
  at: number;
  mergeKey?: string;
}

export interface DragPreview {
  assetId: string | null;
  /** Kind of drag: a new asset from the library, or a pending text layer */
  hit: (PanelPoint & { zone: DesignZone | null; onPattern?: boolean }) | null;
  clientX: number;
  clientY: number;
  overCanvas: boolean;
}

export interface ViewportSettings {
  wireframe: boolean;
  grid: boolean;
  showZones: boolean;
  orthographic: boolean;
  shadows: boolean;
  environment: 'studio' | 'soft' | 'contrast';
  background: string;
  autoRotate: boolean;
  /** How the garment is presented (rebuilds geometry): on a hanger or as a ghost mannequin. */
  presentation: GarmentForm;
  /** `photo`: lit set with a backdrop wall and projected light patterns. `studio`: dark editing viewport. */
  scene: 'photo' | 'studio';
  /** Light pattern projected by the key light in the photo scene. */
  gobo: 'leaves' | 'blinds' | 'none';
  /** Backdrop wall colour in the photo scene. */
  backdrop: string;
  /** Ambient occlusion + filmic post-processing in the photo scene. */
  postFx: boolean;
  /** Physically simulated drape (hanger presentation): gravity, inertia when the garment turns. */
  cloth: boolean;
  /** Wind strength 0..1 (animates the cloth). */
  wind: number;
  /** Hand tool: dragging on the garment pulls the cloth (the drape keeps the adjustment). */
  grabCloth: boolean;
  /** Worn: the invisible wearer walks in place (arm swing, stride, bob) and the cloth moves with it. */
  walk: boolean;
  /** Worn: drape on the 3D body model (male / female by fit, scaled to the size). */
  bodyModel: boolean;
  /** Worn: draw the body model (off: the garment is worn by an invisible body). */
  showBody: boolean;
  /** Fabric colour texture (heather) strength 0..1. */
  fabricTexture: number;
  /** Knit scale multiplier: 1 = true scale, larger = more visible knit / heather. */
  knitScale: number;
  /** Reference model display: hidden, see-through over the garment, or beside it. */
  reference: 'off' | 'overlay' | 'beside';
}

export type DrapeStatus = 'off' | 'draping' | 'live';
/** The 3D body model a worn drape uses: which one, its scale and offset into garment space (cm). */
export interface Wearer {
  body: 'male' | 'female';
  k: number;
  offset: [number, number, number];
}

export interface StudioState {
  doc: DesignDocument;
  build: GarmentBuild;
  selectedId: string | null;
  /** Piece being coloured (shared by the colour panel and the pattern sheet); null = whole garment. */
  colorPart: string | null;
  /** Which face of the fabric colour edits apply to. */
  colorFace: 'outside' | 'inside';
  /** Copied artwork layer (Ctrl+C / Ctrl+X), pasted with Ctrl+V. */
  clipboard: DesignLayer | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  txStart: { label: string; doc: DesignDocument } | null;
  dirty: boolean;
  drag: DragPreview | null;
  hoverHandle: string | null;
  capturing: boolean;
  drapeStatus: DrapeStatus;
  setDrapeStatus(s: DrapeStatus): void;
  /** Where the drape placed the body model (garment cm), or null when none is worn. */
  wearer: Wearer | null;
  setWearer(w: Wearer | null): void;
  /** Bumped to re-drape the garment from scratch (clears crumples and hand adjustments). */
  drapeNonce: number;
  resetDrape(): void;
  /** True while a transparent-background export frame is rendered (backdrop hidden). */
  captureTransparent: boolean;
  viewport: ViewportSettings;
  cameraRequest: { view: ViewName | 'reset'; nonce: number } | null;
  bottomTab: PanelTab;
  /** Text rasterisation revision; bumps when a web font finishes loading. */
  textRevision: number;

  load(doc: DesignDocument): void;
  commit(label: string, mutate: (d: DesignDocument) => DesignDocument, opts?: { mergeKey?: string }): void;
  beginTx(label: string): void;
  updateTx(mutate: (d: DesignDocument) => DesignDocument): void;
  endTx(): void;
  cancelTx(): void;
  undo(): void;
  redo(): void;
  markSaved(): void;

  select(id: string | null): void;
  setColorTarget(t: { part?: string | null; face?: 'outside' | 'inside' }): void;
  addAsset(a: ArtworkAsset): void;
  removeAsset(id: string): void;
  addLayer(l: DesignLayer, label?: string): void;
  updateLayer(id: string, patch: Partial<DesignLayer>, label: string, mergeKey?: string): void;
  setTransform(id: string, t: Partial<LayerTransform>, label?: string): void;
  deleteLayer(id: string): void;
  duplicateLayer(id: string): void;
  copyLayer(id: string): void;
  cutLayer(id: string): void;
  /** Paste the clipboard onto `panelId` (default: the selected colour piece, else the copied layer's piece). */
  pasteLayer(panelId?: string): void;
  reorder(id: string, dir: 'up' | 'down' | 'top' | 'bottom'): void;
  align(id: string, a: Alignment): void;

  setColor(hex: string, transient?: boolean): void;
  /** Neck rib colour (`null` = match the body). */
  setTrimColor(hex: string | null): void;
  setInsideColor(hex: string | null): void;
  setInsidePanelColor(panelId: string, hex: string | null): void;
  /** Colour one garment piece (`null` = back to the body colour). */
  setPanelColor(panelId: string, hex: string | null): void;
  setFabric(id: string): void;
  setFabricOverride(key: string, value: number | undefined): void;
  setMeasurement(key: string, value: number): void;
  setSize(size: SizeCode, fit?: FitProfile): void;
  setCut(cut: GarmentCut): void;
  /** Switch garment type: graded measurements for the current size, artwork kept on pieces that still exist. */
  setTemplate(templateId: string): void;
  /**
   * Use a reference model: switch to its garment type and take its proportions (anchored to the chosen
   * size) and colour. `null` removes the reference (the garment keeps its shape).
   */
  setReference(ref: CustomModelRef | null, opts?: { color?: boolean }): Promise<void>;
  /** Patch the 3D shape controls (undefined/null value = automatic). */
  setShape(patch: Partial<GarmentShape> | null): void;
  /** Use an imported 3D model instead of the parametric garment (`null` = back to parametric). */
  setCustomModel(ref: CustomModelRef | null): void;
  /** Re-derive the garment build (e.g. after an imported model finished loading). */
  refreshBuild(): void;
  setFit(fit: FitProfile): void;
  setUnit(u: 'cm' | 'in'): void;

  setDrag(d: DragPreview | null): void;
  setViewport(p: Partial<ViewportSettings>): void;
  requestView(v: ViewName | 'reset'): void;
  setBottomTab(t: PanelTab): void;
  setCapturing(c: boolean, transparent?: boolean): void;
  bumpTextRevision(): void;
}

const MAX_HISTORY = 150;
const MERGE_WINDOW_MS = 900;

/** Fold depth for the document's fabric (fluid fabrics fold more). */
export function foldAmountFor(doc: DesignDocument): number {
  return fabricDrape(resolveFabric(doc.fabricId, doc.fabricOverrides).physical).foldAmount;
}

/** Geometry options for the document: fabric folds plus the 3D shape controls. */
export function buildOptionsFor(doc: DesignDocument, form: GarmentForm) {
  const phys = resolveFabric(doc.fabricId, doc.fabricOverrides).physical;
  return {
    form,
    foldAmount: foldAmountFor(doc),
    shape: { ...doc.shape, stiffness: phys.stiffness, thicknessMm: phys.thicknessMm },
  };
}

/** Imported model reshaped by the measurements (cached: rebuilt only when they change). */
const morphCache = new WeakMap<GarmentBuild, { base: MeasurementValues; m: MeasurementValues; out: GarmentBuild }>();
function morphedCustom(b: GarmentBuild, base: MeasurementValues, m: MeasurementValues): GarmentBuild {
  const hit = morphCache.get(b);
  if (hit && hit.m === m && JSON.stringify(hit.base) === JSON.stringify(base)) return hit.out;
  const out = morphBuild(b, base, m);
  shareCustomMaps(b, out);
  morphCache.set(b, { base, m, out });
  return out;
}

function buildFor(doc: DesignDocument, form: GarmentForm): GarmentBuild {
  // Imported model: its converted build once loaded (the parametric garment shows meanwhile).
  if (doc.customModel) {
    const ref = doc.customModel;
    const b = customBuildFor(ref);
    if (b) return morphedCustom(b, ref.base ?? gradeMeasurements(getSchema(doc.garmentTemplateId).garmentTemplateId, doc.fit, doc.size === 'custom' ? 'M' : doc.size), doc.measurements);
    loadCustomModel(ref)
      .then(() => useStudio.getState().refreshBuild())
      .catch(() => useStudio.getState().refreshBuild());
  }
  return buildGarment(doc.garmentTemplateId, doc.measurements, buildOptionsFor(doc, form));
}

function rebuild(doc: DesignDocument, form: GarmentForm, prev?: { doc: DesignDocument; build: GarmentBuild }): GarmentBuild {
  if (doc.customModel || prev?.doc.customModel) return buildFor(doc, form);
  if (
    prev &&
    prev.doc.measurements === doc.measurements &&
    prev.doc.garmentTemplateId === doc.garmentTemplateId &&
    JSON.stringify(buildOptionsFor(prev.doc, form)) === JSON.stringify(buildOptionsFor(doc, form))
  )
    return prev.build;
  return buildFor(doc, form);
}

const DEFAULT_VIEWPORT: ViewportSettings = {
  wireframe: false,
  grid: false,
  showZones: false,
  orthographic: false,
  shadows: true,
  environment: 'studio',
  background: '#15171b',
  autoRotate: false,
  presentation: 'ghost',
  scene: 'photo',
  gobo: 'leaves',
  backdrop: '#a9b8a3',
  postFx: true,
  cloth: true,
  wind: 0,
  grabCloth: false,
  walk: false,
  bodyModel: true,
  showBody: false,
  fabricTexture: 0.6,
  knitScale: 2.5,
  reference: 'beside',
};

const initialDoc = defaultDesignDocument('tshirt-classic');

export const useStudio = create<StudioState>()(
  subscribeWithSelector((set, get) => {
    /** Apply a new doc, recomputing derived garment geometry only when measurements changed. */
    const applyDoc = (doc: DesignDocument, extra: Partial<StudioState> = {}) => {
      const s = get();
      const build = rebuild(doc, s.viewport.presentation, { doc: s.doc, build: s.build });
      const selectedId = s.selectedId && doc.layers.some((l) => l.id === s.selectedId) ? s.selectedId : null;
      set({ doc, build, selectedId, ...extra });
    };

    const mapLayer = (id: string, f: (l: DesignLayer) => DesignLayer) => (d: DesignDocument): DesignDocument => ({
      ...d,
      layers: d.layers.map((l) => (l.id === id ? f(l) : l)),
    });

    return {
      doc: initialDoc,
      build: buildFor(initialDoc, DEFAULT_VIEWPORT.presentation),
      selectedId: null,
      colorPart: null,
      colorFace: 'outside',
      clipboard: null,
      past: [],
      future: [],
      txStart: null,
      dirty: false,
      drag: null,
      hoverHandle: null,
      capturing: false,
      captureTransparent: false,
      drapeStatus: 'off',
      wearer: null,
      setWearer(wearer) {
        set({ wearer });
      },
      drapeNonce: 0,
      resetDrape() {
        set({ drapeNonce: get().drapeNonce + 1 });
      },
      setDrapeStatus(drapeStatus) {
        if (get().drapeStatus !== drapeStatus) set({ drapeStatus });
      },
      viewport: DEFAULT_VIEWPORT,
      cameraRequest: null,
      bottomTab: 'layers',
      textRevision: 0,

      load(loaded) {
        // The Boxy / Oversized cut buttons are now T-shirt templates of their own: move old T-shirt
        // documents onto them. Measurements already carry the cut, so they are kept as they are.
        const { cut, ...rest } = loaded;
        const doc: DesignDocument =
          cut && cut !== 'regular' ? { ...rest, garmentTemplateId: rest.garmentTemplateId === 'tshirt-classic' ? `tshirt-${cut}` : rest.garmentTemplateId } : loaded;
        set({ doc, build: buildFor(doc, get().viewport.presentation), selectedId: null, past: [], future: [], txStart: null, dirty: false });
      },

      commit(label, mutate, opts) {
        const s = get();
        const next = mutate(s.doc);
        if (next === s.doc) return;
        const top = s.past[s.past.length - 1];
        const now = Date.now();
        const merge = opts?.mergeKey && top?.mergeKey === opts.mergeKey && now - top.at < MERGE_WINDOW_MS;
        const past = merge ? s.past.map((e, i) => (i === s.past.length - 1 ? { ...e, at: now } : e)) : [...s.past, { label, doc: s.doc, at: now, mergeKey: opts?.mergeKey }].slice(-MAX_HISTORY);
        applyDoc(next, { past, future: [], dirty: true });
      },

      beginTx(label) {
        set({ txStart: { label, doc: get().doc } });
      },
      updateTx(mutate) {
        const s = get();
        if (!s.txStart) return;
        applyDoc(mutate(s.doc));
      },
      endTx() {
        const s = get();
        if (!s.txStart) return;
        if (s.txStart.doc !== s.doc) {
          set({ past: [...s.past, { label: s.txStart.label, doc: s.txStart.doc, at: Date.now() }].slice(-MAX_HISTORY), future: [], txStart: null, dirty: true });
        } else set({ txStart: null });
      },
      cancelTx() {
        const s = get();
        if (!s.txStart) return;
        applyDoc(s.txStart.doc, { txStart: null });
      },
      undo() {
        const s = get();
        const prev = s.past[s.past.length - 1];
        if (!prev || s.txStart) return;
        applyDoc(prev.doc, { past: s.past.slice(0, -1), future: [{ ...prev, doc: s.doc }, ...s.future], dirty: true });
      },
      redo() {
        const s = get();
        const next = s.future[0];
        if (!next || s.txStart) return;
        applyDoc(next.doc, { past: [...s.past, { ...next, doc: s.doc }], future: s.future.slice(1), dirty: true });
      },
      markSaved() {
        set({ dirty: false });
      },

      select(id) {
        set({ selectedId: id });
      },
      setColorTarget(t) {
        set({ ...(t.part !== undefined ? { colorPart: t.part } : {}), ...(t.face ? { colorFace: t.face } : {}) });
      },
      addAsset(a) {
        get().commit(`Upload ${a.name}`, (d) => ({ ...d, assets: [...d.assets.filter((x) => x.id !== a.id), a] }));
      },
      removeAsset(id) {
        get().commit('Remove asset', (d) => ({ ...d, assets: d.assets.filter((a) => a.id !== id), layers: d.layers.filter((l) => !(l.kind === 'image' && l.assetId === id)) }));
      },
      addLayer(l, label = `Place ${l.name}`) {
        get().commit(label, (d) => ({ ...d, layers: [...d.layers, l] }));
        set({ selectedId: l.id });
      },
      updateLayer(id, patch, label, mergeKey) {
        get().commit(label, mapLayer(id, (l) => ({ ...l, ...patch }) as DesignLayer), { mergeKey: mergeKey ? `${id}:${mergeKey}` : undefined });
      },
      setTransform(id, t, label = 'Transform') {
        get().commit(label, mapLayer(id, (l) => ({ ...l, transform: { ...l.transform, ...t } })), { mergeKey: `${id}:transform:${Object.keys(t).join(',')}` });
      },
      deleteLayer(id) {
        get().commit('Delete layer', (d) => ({ ...d, layers: d.layers.filter((l) => l.id !== id) }));
        if (get().selectedId === id) set({ selectedId: null });
      },
      copyLayer(id) {
        const l = get().doc.layers.find((x) => x.id === id);
        if (l) set({ clipboard: l });
      },
      cutLayer(id) {
        const l = get().doc.layers.find((x) => x.id === id);
        if (!l) return;
        set({ clipboard: l });
        get().commit('Cut layer', (d) => ({ ...d, layers: d.layers.filter((x) => x.id !== id) }));
        if (get().selectedId === id) set({ selectedId: null });
      },
      pasteLayer(panelId) {
        const clip = get().clipboard;
        if (!clip) return;
        const part = get().colorPart;
        const pieces = get().build.panels.map((p) => p.id);
        const target = panelId ?? (part && pieces.includes(part) ? part : clip.panelId);
        const sameSpot = target === clip.panelId && get().doc.layers.some((l) => l.panelId === target && Math.abs(l.transform.x - clip.transform.x) < 0.01 && Math.abs(l.transform.y - clip.transform.y) < 0.01);
        const copy = duplicateLayer(clip, sameSpot ? 2 : 0);
        const layer = { ...copy, name: clip.name, panelId: target, zoneId: target === clip.panelId ? clip.zoneId : null } as DesignLayer;
        get().addLayer(layer, 'Paste');
        set({ clipboard: layer });
      },
      duplicateLayer(id) {
        const l = get().doc.layers.find((x) => x.id === id);
        if (!l) return;
        const copy = duplicateLayer(l);
        get().commit('Duplicate layer', (d) => {
          const i = d.layers.findIndex((x) => x.id === id);
          const layers = d.layers.slice();
          layers.splice(i + 1, 0, copy);
          return { ...d, layers };
        });
        set({ selectedId: copy.id });
      },
      reorder(id, dir) {
        get().commit('Reorder layers', (d) => ({ ...d, layers: moveLayerOrder(d.layers, id, dir) }));
      },
      align(id, a) {
        const s = get();
        const l = s.doc.layers.find((x) => x.id === id);
        if (!l) return;
        const zone = (l.zoneId && s.build.zones.find((z) => z.id === l.zoneId)) || primaryZone(s.build.zones, l.panelId);
        if (!zone) return;
        get().commit(`Align ${a}`, mapLayer(id, (x) => ({ ...x, transform: alignInZone(x.transform, zone, a) })));
      },

      setPanelColor(panelId, hex) {
        get().commit(
          'Piece colour',
          (d) => {
            const panelColors = { ...(d.panelColors ?? {}) };
            if (hex) panelColors[panelId] = hex;
            else delete panelColors[panelId];
            return { ...d, panelColors };
          },
          { mergeKey: `pcolor-${panelId}` },
        );
      },
      setInsidePanelColor(panelId, hex) {
        get().commit(
          'Inside colour',
          (d) => {
            const insidePanelColors = { ...(d.insidePanelColors ?? {}) };
            if (hex) insidePanelColors[panelId] = hex;
            else delete insidePanelColors[panelId];
            return { ...d, insidePanelColors };
          },
          { mergeKey: `icolor-${panelId}` },
        );
      },
      setInsideColor(hex) {
        get().commit(
          'Inside colour',
          (d) => {
            const { insideColorHex: _drop, ...rest } = d;
            return hex ? { ...rest, insideColorHex: hex } : rest;
          },
          { mergeKey: 'inside-color' },
        );
      },
      setTrimColor(hex) {
        get().commit(
          'Rib colour',
          (d) => {
            const { trimColorHex: _drop, ...rest } = d;
            return hex ? { ...rest, trimColorHex: hex } : rest;
          },
          { mergeKey: 'trim-color' },
        );
      },
      setColor(hex, transient) {
        if (transient && get().txStart) get().updateTx((d) => ({ ...d, colorHex: hex }));
        else get().commit('Garment colour', (d) => ({ ...d, colorHex: hex }), { mergeKey: 'color' });
      },
      setFabric(id) {
        // Fabrics with a characteristic colour (denim, canvas, linen, wool…) switch the garment to it, as
        // does any fabric when the garment still shows the previous fabric's natural colour.
        get().commit('Change fabric', (d) => {
          const prev = FABRICS.find((f) => f.id === d.fabricId);
          const next = FABRICS.find((f) => f.id === id);
          const characteristic = next ? hexLightness(next.defaultColor) < 0.88 || hexChroma(next.defaultColor) > 0.05 : false;
          const wasNatural = !!prev && prev.defaultColor.toLowerCase() === d.colorHex.toLowerCase();
          const recolor = next && (characteristic || wasNatural);
          return { ...d, fabricId: id, fabricOverrides: {}, ...(recolor ? { colorHex: next.defaultColor.toLowerCase(), panelColors: {} } : {}) };
        });
      },
      setFabricOverride(key, value) {
        get().commit('Fabric property', (d) => {
          const o = { ...d.fabricOverrides } as Record<string, number>;
          if (value === undefined) delete o[key];
          else o[key] = value;
          return { ...d, fabricOverrides: o };
        }, { mergeKey: `fabric:${key}` });
      },
      setMeasurement(key, value) {
        get().commit('Edit measurement', (d) => ({ ...d, size: 'custom', measurements: applyMeasurementChange(d.garmentTemplateId, d.measurements, key, value) }), { mergeKey: `m:${key}` });
      },
      setSize(size, fit) {
        get().commit(`Size ${size}`, (d) => {
          const f = fit ?? d.fit;
          const schemaId = getSchema(d.garmentTemplateId).garmentTemplateId;
          const base = applyCut(gradeMeasurements(schemaId, f, size), d.cut);
          // With a reference, the new size keeps the reference's proportions.
          const ref = d.referenceModel && referenceMeshFor(d.referenceModel);
          return { ...d, size, fit: f, measurements: ref ? matchProportions(d.garmentTemplateId, base, ref) : base };
        });
      },
      setCut(cut) {
        get().commit(`${cut[0]!.toUpperCase()}${cut.slice(1)} cut`, (d) => {
          const size = d.size === 'custom' ? 'M' : d.size;
          const schemaId = getSchema(d.garmentTemplateId).garmentTemplateId;
          return { ...d, cut, size, measurements: applyCut(gradeMeasurements(schemaId, d.fit, size), cut) };
        });
      },
      setTemplate(templateId) {
        const t = getTemplate(templateId);
        if (!t || t.status !== 'available') return;
        get().commit(`Garment: ${t.name}`, (d) => {
          if (d.garmentTemplateId === templateId) return d;
          const size = d.size === 'custom' ? 'M' : d.size;
          const keep = new Set(t.panels);
          const pick = (o?: Record<string, string>) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => keep.has(k))) : o);
          return {
            ...d,
            garmentTemplateId: templateId,
            size,
            measurements: applyCut(gradeMeasurements(getSchema(templateId).garmentTemplateId, d.fit, size), d.cut),
            layers: d.layers.filter((l) => keep.has(l.panelId)),
            panelColors: pick(d.panelColors),
            insidePanelColors: pick(d.insidePanelColors),
            ...recommendedFabric(d, t),
          };
        });
        const part = get().colorPart;
        if (part && part !== 'rib' && !t.panels.includes(part)) get().setColorTarget({ part: null });
        get().requestView('reset');
      },
      async setReference(ref, opts) {
        if (!ref) {
          get().commit('Remove reference', (d) => ({ ...d, referenceModel: undefined }));
          return;
        }
        const mesh = await loadReference(ref);
        const d0 = get().doc;
        const templateId = detectTemplate(mesh, d0.garmentTemplateId);
        const t = getTemplate(templateId)!;
        const size = d0.size === 'custom' ? 'M' : d0.size;
        const base = applyCut(gradeMeasurements(getSchema(templateId).garmentTemplateId, d0.fit, size), d0.cut);
        const measurements = matchProportions(templateId, base, mesh);
        const keep = new Set(t.panels);
        const pick = (o?: Record<string, string>) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => keep.has(k))) : o);
        get().commit(`Reference: ${ref.name}`, (d) => ({
          ...d,
          referenceModel: ref,
          garmentTemplateId: templateId,
          size,
          measurements,
          ...(opts?.color !== false && mesh.colorHex ? { colorHex: mesh.colorHex } : {}),
          ...(templateId !== d.garmentTemplateId ? { layers: d.layers.filter((l) => keep.has(l.panelId)), panelColors: pick(d.panelColors), insidePanelColors: pick(d.insidePanelColors) } : {}),
        }));
        get().requestView('reset');
      },
      setShape(patch) {
        get().commit('Garment shape', (d) => {
          if (!patch) return { ...d, shape: undefined };
          const o: GarmentShape = { ...d.shape, ...patch };
          for (const k of Object.keys(o) as (keyof GarmentShape)[]) if (o[k] == null) delete o[k];
          return { ...d, shape: Object.keys(o).length ? o : undefined };
        }, { mergeKey: `shape:${patch ? Object.keys(patch).join(',') : 'reset'}` });
      },
      setCustomModel(ref) {
        get().commit(ref ? `Import ${ref.name}` : 'Parametric garment', (d) => ({ ...d, customModel: ref ?? undefined }));
      },
      refreshBuild() {
        const s = get();
        const build = buildFor(s.doc, s.viewport.presentation);
        if (build !== s.build) set({ build });
      },
      setFit(fit) {
        const d = get().doc;
        get().setSize(d.size === 'custom' ? 'M' : d.size, fit);
      },
      setUnit(unit) {
        get().commit('Units', (d) => ({ ...d, unit }));
      },

      setDrag(drag) {
        set({ drag });
      },
      setViewport(p) {
        const s = get();
        const viewport = { ...s.viewport, ...p };
        if (viewport.presentation !== s.viewport.presentation) {
          set({ viewport, build: buildFor(s.doc, viewport.presentation) });
        } else set({ viewport });
      },
      requestView(view) {
        set({ cameraRequest: { view, nonce: Date.now() + Math.random() } });
      },
      setBottomTab(bottomTab) {
        set({ bottomTab });
      },
      setCapturing(capturing, transparent = false) {
        set({ capturing, captureTransparent: capturing && transparent });
      },
      bumpTextRevision() {
        set({ textRevision: get().textRevision + 1 });
      },
    };
  }),
);

export const selectedLayer = (s: StudioState) => s.doc.layers.find((l) => l.id === s.selectedId) ?? null;
