/**
 * Artwork Designer state (Zustand).
 *
 * `doc` is immutable; every committed edit pushes the previous doc (with page + selection) onto `past`.
 * Continuous gestures use a transaction (`beginTx` → `updateTx`* → `endTx`) so a drag is one undo step;
 * panel scrubs pass a `mergeKey` and merge within a short window.
 */
import { create } from 'zustand';
import {
  ADJUSTMENT_RANGES,
  alignNodes,
  canGroup,
  clonePage,
  copyPayload,
  createDocument,
  createEffect,
  createPage,
  distribute,
  duplicateNodes,
  findNode,
  flatten,
  flipNodes,
  groupNodes,
  insertNodes,
  locate,
  moveBy,
  moveNodeTo,
  normalizeAncestors,
  pastePayload,
  removeNodes,
  reorder,
  rotateNodes,
  topLevelSelection,
  ungroup,
  updateNode,
  updateNodes,
  walk,
  type Adjustments,
  type AlignMode,
  type AssetMeta,
  type CanvasDocument,
  type ClipboardPayload,
  type DesignNode,
  type Effect,
  type EffectType,
  type Page,
  type ReorderDir,
  type SnapGuide,
  type TextNode,
} from '@loomcad/canvas-engine';
import { fitText } from './text';

export type ToolId =
  | 'select'
  | 'hand'
  | 'marquee'
  | 'lasso'
  | 'wand'
  | 'text'
  | 'rect'
  | 'ellipse'
  | 'triangle'
  | 'polygon'
  | 'star'
  | 'line'
  | 'arrow'
  | 'pen'
  | 'pencil'
  | 'brush'
  | 'eraser'
  | 'bucket'
  | 'eyedropper'
  | 'gradient'
  | 'clone'
  | 'heal'
  | 'dodge'
  | 'burn'
  | 'smudge'
  | 'liquify';

export interface ToolOptions {
  brushSize: number;
  hardness: number;
  flow: number;
  tolerance: number;
  contiguous: boolean;
  pencilWidth: number;
  exposure: number;
  strength: number;
  sides: number;
}

export interface PixelSelection {
  nodeId: string;
  width: number;
  height: number;
  mask: Uint8Array;
  rev: number;
}

interface HistoryEntry {
  label: string;
  doc: CanvasDocument;
  pageId: string;
  selection: string[];
  at: number;
  mergeKey?: string;
}

export interface ViewState {
  zoom: number;
  panX: number;
  panY: number;
}

export interface EditorSettings {
  grid: boolean;
  gridSize: number;
  snapGrid: boolean;
  snapObjects: boolean;
  rulers: boolean;
  guides: boolean;
  theme: 'dark' | 'light';
}

export interface DesignerState {
  doc: CanvasDocument;
  pageId: string;
  selection: string[];
  /** Group whose children are being edited directly (double-clicked into). */
  enteredGroupId: string | null;
  editingTextId: string | null;
  cropNodeId: string | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  txStart: HistoryEntry | null;
  dirty: boolean;
  lastSavedAt: string | null;
  saveError: string | null;

  tool: ToolId;
  toolOptions: ToolOptions;
  fg: string;
  bg: string;
  view: ViewState;
  fitNonce: number;
  settings: EditorSettings;
  snapGuides: SnapGuide[];
  pixelSelection: PixelSelection | null;
  /** Paint into the selected layer's mask instead of its pixels. */
  editMask: boolean;
  /** Bumped when fonts/assets finish loading so text and images re-render. */
  revision: number;
  clipboard: (ClipboardPayload & { assets: AssetMeta[] }) | null;
  /** Busy indicator text for long raster operations. */
  busy: string | null;
  toast: { text: string; tone: 'info' | 'error' } | null;

  // document
  load(doc: CanvasDocument): void;
  commit(label: string, mutate: (d: CanvasDocument) => CanvasDocument, opts?: { mergeKey?: string; selection?: string[]; pageId?: string }): void;
  editNodes(label: string, mutate: (nodes: DesignNode[]) => DesignNode[], opts?: { mergeKey?: string; selection?: string[] }): void;
  beginTx(label: string): void;
  updateTx(mutate: (d: CanvasDocument) => CanvasDocument): void;
  updateNodesTx(mutate: (nodes: DesignNode[]) => DesignNode[]): void;
  endTx(): void;
  cancelTx(): void;
  undo(): void;
  redo(): void;
  markSaved(at: string): void;
  setSaveError(e: string | null): void;
  rename(name: string): void;
  refitAllText(): void;

  // selection
  select(ids: string[], mode?: 'replace' | 'add' | 'toggle'): void;
  selectAll(): void;
  deselect(): void;
  enterGroup(id: string | null): void;
  setEditingText(id: string | null): void;
  setCrop(id: string | null): void;

  // structure
  addNodes(nodes: DesignNode[], label?: string, parentId?: string | null): void;
  addAsset(meta: AssetMeta): void;
  deleteSelection(): void;
  duplicateSelection(): void;
  copy(): ClipboardPayload & { assets: AssetMeta[] };
  cut(): void;
  paste(payload?: ClipboardPayload & { assets?: AssetMeta[] }): void;
  group(): void;
  ungroupSelection(): void;
  reorderSelection(dir: ReorderDir): void;
  moveLayer(id: string, parentId: string | null, index: number): void;
  align(mode: AlignMode, toPage?: boolean): void;
  distribute(axis: 'x' | 'y'): void;
  flip(axis: 'x' | 'y'): void;
  rotateSelection(deg: number): void;
  nudge(dx: number, dy: number): void;
  setProps(ids: string[], patch: Partial<DesignNode> | ((n: DesignNode) => DesignNode), label: string, mergeKey?: string): void;
  toggleFlag(ids: string[], flag: 'locked' | 'visible'): void;
  renameNode(id: string, name: string): void;

  // effects / adjustments
  addEffect(id: string, type: EffectType): void;
  updateEffect(id: string, fxId: string, patch: Partial<Effect>, mergeKey?: string): void;
  removeEffect(id: string, fxId: string): void;
  setAdjustment(ids: string[], key: keyof Adjustments, value: number): void;
  setAdjustments(ids: string[], a: Partial<Adjustments> | undefined, label: string): void;

  // pages
  setPage(id: string): void;
  addPage(after?: string): void;
  duplicatePage(id: string): void;
  deletePage(id: string): void;
  movePage(id: string, dir: -1 | 1): void;
  renamePage(id: string, name: string): void;
  updatePage(id: string, patch: Partial<Page>, label: string, mergeKey?: string): void;

  // ui
  setTool(t: ToolId): void;
  setToolOptions(p: Partial<ToolOptions>): void;
  setColors(p: { fg?: string; bg?: string }): void;
  setView(p: Partial<ViewState>): void;
  requestFit(): void;
  setSettings(p: Partial<EditorSettings>): void;
  setSnapGuides(g: SnapGuide[]): void;
  setPixelSelection(s: PixelSelection | null): void;
  setEditMask(v: boolean): void;
  bump(): void;
  setBusy(b: string | null): void;
  notify(text: string, tone?: 'info' | 'error'): void;
}

const MAX_HISTORY = 120;
const MERGE_MS = 900;

export const currentPage = (s: Pick<DesignerState, 'doc' | 'pageId'>): Page => s.doc.pages.find((p) => p.id === s.pageId) ?? s.doc.pages[0]!;

const mapPage = (d: CanvasDocument, pageId: string, f: (p: Page) => Page): CanvasDocument => ({ ...d, pages: d.pages.map((p) => (p.id === pageId ? f(p) : p)) });

/** Re-fit text boxes whose node object changed (wrapping, font, size…). */
function refitTexts(prev: CanvasDocument | null, next: CanvasDocument, force = false): CanvasDocument {
  const seen = new WeakSet<object>();
  if (prev && !force) for (const p of prev.pages) walk(p.nodes, (n) => void seen.add(n));
  let changed = false;
  const pages = next.pages.map((p) => {
    if (!force && prev?.pages.some((q) => q.nodes === p.nodes)) return p;
    let nodes = p.nodes;
    const texts: TextNode[] = [];
    walk(p.nodes, (n) => {
      if (n.type === 'text' && !seen.has(n)) texts.push(n);
    });
    for (const t of texts) {
      const f = fitText(t);
      if (f !== t) {
        nodes = updateNode(nodes, t.id, () => f);
        nodes = normalizeAncestors(nodes, t.id);
      }
    }
    if (nodes === p.nodes) return p;
    changed = true;
    return { ...p, nodes };
  });
  return changed ? { ...next, pages } : next;
}

const DEFAULT_TOOL_OPTIONS: ToolOptions = { brushSize: 24, hardness: 0.6, flow: 1, tolerance: 32, contiguous: true, pencilWidth: 4, exposure: 0.5, strength: 0.6, sides: 6 };

function readSettings(): EditorSettings {
  const d: EditorSettings = { grid: false, gridSize: 20, snapGrid: false, snapObjects: true, rulers: true, guides: true, theme: 'dark' };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem('loomcad.designer.settings') ?? '{}') };
  } catch {
    return d;
  }
}

const initial = createDocument();

export const useDesigner = create<DesignerState>()((set, get) => {
  /** Apply a new doc, keeping selection valid for the current page. */
  const applyDoc = (doc: CanvasDocument, extra: Partial<DesignerState> = {}) => {
    const s = get();
    const fitted = refitTexts(s.doc, doc);
    const pageId = extra.pageId ?? s.pageId;
    const page = fitted.pages.find((p) => p.id === pageId) ?? fitted.pages[0]!;
    const sel = (extra.selection ?? s.selection).filter((id) => !!locate(page.nodes, id));
    const entered = s.enteredGroupId && locate(page.nodes, s.enteredGroupId) ? s.enteredGroupId : null;
    set({ doc: fitted, ...extra, pageId: page.id, selection: sel, enteredGroupId: entered });
  };

  const snapshot = (s: DesignerState, label: string, mergeKey?: string): HistoryEntry => ({ label, doc: s.doc, pageId: s.pageId, selection: s.selection, at: Date.now(), mergeKey });

  const nodesOf = () => currentPage(get()).nodes;
  const sel = () => topLevelSelection(nodesOf(), get().selection);
  const pageRect = () => {
    const p = currentPage(get());
    return { x: 0, y: 0, width: p.width, height: p.height };
  };

  return {
    doc: initial,
    pageId: initial.pages[0]!.id,
    selection: [],
    enteredGroupId: null,
    editingTextId: null,
    cropNodeId: null,
    past: [],
    future: [],
    txStart: null,
    dirty: false,
    lastSavedAt: null,
    saveError: null,
    tool: 'select',
    toolOptions: DEFAULT_TOOL_OPTIONS,
    fg: '#111318',
    bg: '#ffffff',
    view: { zoom: 0.5, panX: 0, panY: 0 },
    fitNonce: 0,
    settings: readSettings(),
    snapGuides: [],
    pixelSelection: null,
    editMask: false,
    revision: 0,
    clipboard: null,
    busy: null,
    toast: null,

    load(doc) {
      set({
        doc: refitTexts(null, doc, true),
        pageId: doc.pages[0]!.id,
        selection: [],
        enteredGroupId: null,
        editingTextId: null,
        past: [],
        future: [],
        txStart: null,
        dirty: false,
        pixelSelection: null,
        fitNonce: get().fitNonce + 1,
      });
    },

    commit(label, mutate, opts) {
      const s = get();
      if (s.txStart) {
        s.updateTx(mutate);
        return;
      }
      const next = mutate(s.doc);
      if (next === s.doc) {
        if (opts?.selection) set({ selection: opts.selection });
        return;
      }
      const top = s.past[s.past.length - 1];
      const now = Date.now();
      const merge = !!opts?.mergeKey && top?.mergeKey === opts.mergeKey && now - top.at < MERGE_MS;
      const past = merge ? s.past.map((e, i) => (i === s.past.length - 1 ? { ...e, at: now } : e)) : [...s.past, snapshot(s, label, opts?.mergeKey)].slice(-MAX_HISTORY);
      applyDoc({ ...next, updatedAt: new Date().toISOString() }, { past, future: [], dirty: true, ...(opts?.selection ? { selection: opts.selection } : {}), ...(opts?.pageId ? { pageId: opts.pageId } : {}) });
    },

    editNodes(label, mutate, opts) {
      const pid = get().pageId;
      get().commit(label, (d) => mapPage(d, pid, (p) => {
        const nodes = mutate(p.nodes);
        return nodes === p.nodes ? p : { ...p, nodes };
      }), opts);
    },

    beginTx(label) {
      const s = get();
      if (!s.txStart) set({ txStart: snapshot(s, label) });
    },
    updateTx(mutate) {
      const s = get();
      if (!s.txStart) return;
      applyDoc(mutate(s.doc));
    },
    updateNodesTx(mutate) {
      const pid = get().pageId;
      get().updateTx((d) => mapPage(d, pid, (p) => ({ ...p, nodes: mutate(p.nodes) })));
    },
    endTx() {
      const s = get();
      if (!s.txStart) return;
      if (s.txStart.doc !== s.doc) set({ past: [...s.past, { ...s.txStart, at: Date.now() }].slice(-MAX_HISTORY), future: [], txStart: null, dirty: true, doc: { ...s.doc, updatedAt: new Date().toISOString() } });
      else set({ txStart: null });
      set({ snapGuides: [] });
    },
    cancelTx() {
      const s = get();
      if (!s.txStart) return;
      applyDoc(s.txStart.doc, { txStart: null, snapGuides: [] });
    },
    undo() {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev || s.txStart) return;
      applyDoc(prev.doc, { past: s.past.slice(0, -1), future: [{ ...snapshot(s, prev.label) }, ...s.future], dirty: true, pageId: prev.pageId, selection: prev.selection, editingTextId: null, pixelSelection: null });
    },
    redo() {
      const s = get();
      const next = s.future[0];
      if (!next || s.txStart) return;
      applyDoc(next.doc, { past: [...s.past, snapshot(s, next.label)], future: s.future.slice(1), dirty: true, pageId: next.pageId, selection: next.selection, editingTextId: null, pixelSelection: null });
    },
    markSaved(at) {
      set({ dirty: false, lastSavedAt: at, saveError: null });
    },
    setSaveError(saveError) {
      set({ saveError });
    },
    rename(name) {
      get().commit('Rename design', (d) => ({ ...d, name }), { mergeKey: 'doc-name' });
    },
    refitAllText() {
      const s = get();
      const doc = refitTexts(null, s.doc, true);
      if (doc !== s.doc) set({ doc });
      set({ revision: s.revision + 1 });
    },

    select(ids, mode = 'replace') {
      const s = get();
      let next: string[];
      if (mode === 'replace') next = ids;
      else if (mode === 'add') next = [...new Set([...s.selection, ...ids])];
      else {
        const cur = new Set(s.selection);
        ids.forEach((id) => (cur.has(id) ? cur.delete(id) : cur.add(id)));
        next = [...cur];
      }
      set({ selection: next, editingTextId: s.editingTextId && next.includes(s.editingTextId) ? s.editingTextId : null });
    },
    selectAll() {
      const s = get();
      const page = currentPage(s);
      const scope = s.enteredGroupId ? ((findNode(page.nodes, s.enteredGroupId) as { children?: DesignNode[] })?.children ?? page.nodes) : page.nodes;
      set({ selection: scope.filter((n) => !n.locked && n.visible).map((n) => n.id) });
    },
    deselect() {
      set({ selection: [], editingTextId: null, pixelSelection: null });
    },
    enterGroup(enteredGroupId) {
      set({ enteredGroupId });
    },
    setEditingText(editingTextId) {
      set({ editingTextId });
    },
    setCrop(cropNodeId) {
      set({ cropNodeId });
    },

    addNodes(nodes, label = 'Add element', parentId = null) {
      const s = get();
      const target = parentId ?? s.enteredGroupId;
      get().editNodes(label, (ns) => insertNodes(ns, target, undefined, nodes), { selection: nodes.map((n) => n.id) });
      if (target) get().editNodes(label, (ns) => normalizeAncestors(ns, nodes[0]!.id));
    },
    addAsset(meta) {
      if (get().doc.assets[meta.id]) return;
      // Asset registration is part of the next edit; record it without its own undo step.
      set({ doc: { ...get().doc, assets: { ...get().doc.assets, [meta.id]: meta } } });
    },
    deleteSelection() {
      const ids = sel().filter((id) => !findNode(nodesOf(), id)?.locked);
      if (!ids.length) return;
      get().editNodes(ids.length > 1 ? `Delete ${ids.length} layers` : 'Delete layer', (ns) => removeNodes(ns, new Set(ids)), { selection: [] });
    },
    duplicateSelection() {
      const ids = sel();
      if (!ids.length) return;
      const r = duplicateNodes(nodesOf(), ids);
      get().editNodes('Duplicate', () => r.nodes, { selection: r.ids });
    },
    copy() {
      const s = get();
      const payload = copyPayload(nodesOf(), sel());
      const clip = { ...payload, assets: payload.assetIds.map((id) => s.doc.assets[id]).filter((a): a is AssetMeta => !!a) };
      set({ clipboard: clip });
      return clip;
    },
    cut() {
      if (!sel().length) return;
      get().copy();
      get().deleteSelection();
    },
    paste(payload) {
      const s = get();
      const p = payload ?? s.clipboard;
      if (!p || !p.nodes.length) return;
      // Paste in place when the originals are gone or on another page, else offset.
      const exists = p.nodes.some((n) => locate(nodesOf(), n.id));
      const off = exists ? 20 : 0;
      const r = pastePayload(nodesOf(), p, off, off);
      const assets = { ...s.doc.assets };
      for (const a of p.assets ?? []) assets[a.id] ??= a;
      const pid = s.pageId;
      get().commit('Paste', (d) => mapPage({ ...d, assets }, pid, (pg) => ({ ...pg, nodes: r.nodes })), { selection: r.ids });
      if (exists && s.clipboard === p) {
        // Successive pastes cascade.
        set({ clipboard: { ...p, assets: p.assets ?? [], nodes: p.nodes.map((n) => ({ ...n, x: n.x + off, y: n.y + off })) } });
      }
    },
    group() {
      const r = groupNodes(nodesOf(), get().selection);
      if (!r) return;
      get().editNodes('Group', () => r.nodes, { selection: [r.groupId] });
    },
    ungroupSelection() {
      let nodes = nodesOf();
      const next: string[] = [];
      let any = false;
      for (const id of sel()) {
        const r = findNode(nodes, id)?.type === 'group' ? ungroup(nodes, id) : null;
        if (r) {
          nodes = r.nodes;
          next.push(...r.childIds);
          any = true;
        } else next.push(id);
      }
      if (any) get().editNodes('Ungroup', () => nodes, { selection: next });
    },
    reorderSelection(dir) {
      const labels = { forward: 'Bring forward', backward: 'Send backward', front: 'Bring to front', back: 'Send to back' };
      get().editNodes(labels[dir], (ns) => reorder(ns, get().selection, dir));
    },
    moveLayer(id, parentId, index) {
      get().editNodes('Move layer', (ns) => moveNodeTo(ns, id, parentId, index));
    },
    align(mode, toPage) {
      const ids = sel();
      if (!ids.length) return;
      const target = toPage || ids.length === 1 ? pageRect() : undefined;
      get().editNodes(`Align ${mode}`, (ns) => alignNodes(ns, ids, mode, target));
    },
    distribute(axis) {
      get().editNodes(axis === 'x' ? 'Distribute horizontally' : 'Distribute vertically', (ns) => distribute(ns, sel(), axis));
    },
    flip(axis) {
      get().editNodes(axis === 'x' ? 'Flip horizontal' : 'Flip vertical', (ns) => flipNodes(ns, sel(), axis));
    },
    rotateSelection(deg) {
      get().editNodes('Rotate', (ns) => rotateNodes(ns, sel(), deg), { mergeKey: 'rotate-step' });
    },
    nudge(dx, dy) {
      const ids = sel().filter((id) => !findNode(nodesOf(), id)?.locked);
      if (ids.length) get().editNodes('Nudge', (ns) => moveBy(ns, ids, dx, dy), { mergeKey: `nudge:${ids.join(',')}` });
    },
    setProps(ids, patch, label, mergeKey) {
      const f = typeof patch === 'function' ? patch : (n: DesignNode) => ({ ...n, ...patch }) as DesignNode;
      get().editNodes(label, (ns) => {
        let out = updateNodes(ns, ids, f);
        for (const id of ids) out = normalizeAncestors(out, id);
        return out;
      }, { mergeKey: mergeKey ? `${ids.join(',')}:${mergeKey}` : undefined });
    },
    toggleFlag(ids, flag) {
      const nodes = nodesOf();
      const first = findNode(nodes, ids[0] ?? '');
      if (!first) return;
      const value = !first[flag];
      const label = flag === 'locked' ? (value ? 'Lock' : 'Unlock') : value ? 'Show' : 'Hide';
      get().editNodes(label, (ns) => updateNodes(ns, ids, (n) => ({ ...n, [flag]: value })), {
        // Locking or hiding drops the node from the selection so it can't be edited by accident.
        selection: (flag === 'locked' && value) || (flag === 'visible' && !value) ? get().selection.filter((id) => !ids.includes(id)) : undefined,
      });
    },
    renameNode(id, name) {
      get().editNodes('Rename layer', (ns) => updateNode(ns, id, (n) => ({ ...n, name })));
    },

    addEffect(id, type) {
      get().setProps([id], (n) => ({ ...n, effects: [...n.effects.filter((e) => e.type !== type), createEffect(type)] }), `Add ${type}`);
    },
    updateEffect(id, fxId, patch, mergeKey) {
      get().setProps([id], (n) => ({ ...n, effects: n.effects.map((e) => (e.id === fxId ? ({ ...e, ...patch } as Effect) : e)) }), 'Edit effect', mergeKey ? `fx:${fxId}:${mergeKey}` : undefined);
    },
    removeEffect(id, fxId) {
      get().setProps([id], (n) => ({ ...n, effects: n.effects.filter((e) => e.id !== fxId) }), 'Remove effect');
    },
    setAdjustment(ids, key, value) {
      const [lo, hi] = ADJUSTMENT_RANGES[key];
      const v = Math.max(lo, Math.min(hi, value));
      get().setProps(ids, (n) => ({ ...n, adjustments: { ...n.adjustments, [key]: v } }), `Adjust ${key}`, `adj:${key}`);
    },
    setAdjustments(ids, a, label) {
      get().setProps(ids, (n) => ({ ...n, adjustments: a }), label);
    },

    setPage(pageId) {
      if (pageId === get().pageId) return;
      set({ pageId, selection: [], enteredGroupId: null, editingTextId: null, pixelSelection: null, fitNonce: get().fitNonce + 1 });
    },
    addPage(after) {
      const s = get();
      const cur = currentPage(s);
      const p = { ...createPage(cur.width, cur.height, `Page ${s.doc.pages.length + 1}`), background: { ...cur.background, assetId: null } };
      const idx = s.doc.pages.findIndex((x) => x.id === (after ?? s.pageId));
      get().commit('Add page', (d) => {
        const pages = d.pages.slice();
        pages.splice(idx + 1, 0, p);
        return { ...d, pages };
      }, { pageId: p.id, selection: [] });
      set({ fitNonce: get().fitNonce + 1 });
    },
    duplicatePage(id) {
      const s = get();
      const src = s.doc.pages.find((p) => p.id === id);
      if (!src) return;
      const copy = clonePage(src);
      get().commit('Duplicate page', (d) => {
        const pages = d.pages.slice();
        pages.splice(pages.findIndex((p) => p.id === id) + 1, 0, copy);
        return { ...d, pages };
      }, { pageId: copy.id, selection: [] });
    },
    deletePage(id) {
      const s = get();
      if (s.doc.pages.length < 2) return;
      const idx = s.doc.pages.findIndex((p) => p.id === id);
      const nextPage = s.doc.pages[idx + 1] ?? s.doc.pages[idx - 1]!;
      get().commit('Delete page', (d) => ({ ...d, pages: d.pages.filter((p) => p.id !== id) }), { pageId: s.pageId === id ? nextPage.id : s.pageId, selection: [] });
    },
    movePage(id, dir) {
      get().commit('Reorder pages', (d) => {
        const i = d.pages.findIndex((p) => p.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= d.pages.length) return d;
        const pages = d.pages.slice();
        [pages[i], pages[j]] = [pages[j]!, pages[i]!];
        return { ...d, pages };
      });
    },
    renamePage(id, name) {
      get().commit('Rename page', (d) => mapPage(d, id, (p) => ({ ...p, name })));
    },
    updatePage(id, patch, label, mergeKey) {
      get().commit(label, (d) => mapPage(d, id, (p) => ({ ...p, ...patch })), { mergeKey });
    },

    setTool(tool) {
      set({ tool, editingTextId: null });
    },
    setToolOptions(p) {
      set({ toolOptions: { ...get().toolOptions, ...p } });
    },
    setColors(p) {
      set(p);
    },
    setView(p) {
      set({ view: { ...get().view, ...p } });
    },
    requestFit() {
      set({ fitNonce: get().fitNonce + 1 });
    },
    setSettings(p) {
      const settings = { ...get().settings, ...p };
      try {
        localStorage.setItem('loomcad.designer.settings', JSON.stringify(settings));
      } catch {
        /* ignore */
      }
      set({ settings });
    },
    setSnapGuides(snapGuides) {
      set({ snapGuides });
    },
    setPixelSelection(pixelSelection) {
      set({ pixelSelection });
    },
    setEditMask(editMask) {
      set({ editMask });
    },
    bump() {
      set({ revision: get().revision + 1 });
    },
    setBusy(busy) {
      set({ busy });
    },
    notify(text, tone = 'info') {
      set({ toast: { text, tone } });
      setTimeout(() => {
        if (get().toast?.text === text) set({ toast: null });
      }, 3200);
    },
  };
});

// ───────────────────────────── selectors ─────────────────────────────

export const usePage = () => useDesigner((s) => currentPage(s));

export function selectedNodes(s: DesignerState): DesignNode[] {
  const nodes = currentPage(s).nodes;
  return s.selection.map((id) => findNode(nodes, id)).filter((n): n is DesignNode => !!n);
}

export const canGroupSelection = (s: DesignerState) => canGroup(currentPage(s).nodes, s.selection);

export { flatten };
