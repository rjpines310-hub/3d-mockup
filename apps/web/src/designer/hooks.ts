import { useEffect, useRef } from 'react';
import { useGarmentCanvas } from './garment';
import { addVersion, getMeta, loadDocRecord, saveDocRecord, setMeta } from './db';
import { runCommand, handlePasteEvent, writeClipboardEvent } from './commands';
import { currentPage, useDesigner, type ToolId } from './store';
import { useTransient } from './transient';
import { canvasToBlob, prepareDocument, rasterizePage } from './io';
import { blobToDataUrl } from './db';
import type { CanvasDocument } from '@loomcad/canvas-engine';

const isTyping = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable=true]');

const TOOL_KEYS: Record<string, ToolId> = {
  v: 'select',
  h: 'hand',
  m: 'marquee',
  l: 'lasso',
  w: 'wand',
  t: 'text',
  r: 'rect',
  o: 'ellipse',
  p: 'pen',
  n: 'pencil',
  b: 'brush',
  e: 'eraser',
  g: 'bucket',
  i: 'eyedropper',
  s: 'clone',
  j: 'heal',
};

/** Global editor shortcuts (ignored while typing in a field). */
export function useDesignerShortcuts(onSave: () => void, enabled: () => boolean = () => true) {
  const save = useRef(onSave);
  save.current = onSave;
  const on = useRef(enabled);
  on.current = enabled;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || !on.current()) return;
      const s = useDesigner.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const run = (id: string) => {
        e.preventDefault();
        runCommand(id);
      };
      if (mod) {
        if (k === 'z') return run(e.shiftKey ? 'redo' : 'undo');
        if (k === 'y') return run('redo');
        if (k === 'c' || k === 'x') {
          // The copy/cut event writes the system clipboard; keep the internal one in sync too.
          if (s.selection.length) void s.copy();
          return;
        }
        if (k === 'v') return; // handled by the paste event
        if (k === 'd') return run('duplicate');
        if (k === 'a') return run('select-all');
        if (k === 'g') return run(e.altKey ? 'clip-mask' : e.shiftKey ? 'ungroup' : 'group');
        if (e.key === ']' || e.code === 'BracketRight') return run(e.shiftKey ? 'front' : 'forward');
        if (e.key === '[' || e.code === 'BracketLeft') return run(e.shiftKey ? 'back' : 'backward');
        if (k === 'l') return run(e.shiftKey ? 'unlock' : 'lock');
        if (k === 'h') return run('hide');
        if (k === 's') {
          e.preventDefault();
          return save.current();
        }
        if (k === 'e') return run('export');
        if (k === '0') return run('zoom-fit');
        if (k === '1') return run('zoom-100');
        if (k === '=' || k === '+') return run('zoom-in');
        if (k === '-') return run('zoom-out');
        if (e.key === "'") return run('grid');
        if (k === 'r') return run('rulers');
        if (e.key === ';') return run('guides');
        return;
      }
      if (e.altKey) {
        const map: Record<string, string> = { a: 'align-left', h: e.shiftKey ? 'dist-h' : 'align-hcenter', d: 'align-right', w: 'align-top', v: e.shiftKey ? 'dist-v' : 'align-vcenter', s: 'align-bottom' };
        const id = map[e.code.replace('Key', '').toLowerCase()];
        if (id) return run(id);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') return run('delete');
      if (e.key === 'Escape') {
        const t = useTransient.getState();
        if (t.perspective) return t.set({ perspective: null });
        if (s.txStart) return s.cancelTx();
        if (s.pixelSelection) return s.setPixelSelection(null);
        if (s.tool !== 'select' && !s.selection.length) return s.setTool('select');
        return runCommand('deselect');
      }
      if (e.key === 'Enter' && s.selection.length === 1) return run('edit-text');
      if (e.key.startsWith('Arrow') && s.selection.length) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        s.nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0);
        return;
      }
      if (e.key === '?') return run('shortcuts');
      if (e.shiftKey && k === 'h') return run('flip-h');
      if (e.shiftKey && k === 'v') return run('flip-v');
      if (e.key === '[' || e.key === ']') {
        const o = s.toolOptions;
        s.setToolOptions({ brushSize: Math.max(1, Math.min(500, Math.round(o.brushSize * (e.key === ']' ? 1.2 : 1 / 1.2)))) });
        return;
      }
      if (k === 'x') return s.setColors({ fg: s.bg, bg: s.fg });
      if (k === 'd' && !e.shiftKey) return s.setColors({ fg: '#111318', bg: '#ffffff' });
      const tool = !e.shiftKey ? TOOL_KEYS[k] : undefined;
      if (tool) {
        e.preventDefault();
        s.setTool(tool);
      }
    };
    const onCopy = (e: ClipboardEvent) => !isTyping(e.target) && on.current() && void writeClipboardEvent(e, false);
    const onCut = (e: ClipboardEvent) => !isTyping(e.target) && on.current() && void writeClipboardEvent(e, true);
    const onPaste = (e: ClipboardEvent) => !isTyping(e.target) && on.current() && void handlePasteEvent(e);
    window.addEventListener('keydown', onKey);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
}

const AUTOSAVE_MS = 1200;
const AUTO_VERSION_MS = 10 * 60 * 1000;

async function thumbnail(doc: CanvasDocument): Promise<string | null> {
  try {
    const p = doc.pages[0]!;
    const c = await rasterizePage(doc, p, { scale: Math.min(1, 320 / Math.max(p.width, p.height)), fill: p.background.color ? undefined : '#ffffff' });
    return await blobToDataUrl(await canvasToBlob(c, 'image/jpeg', 0.8));
  } catch {
    return null;
  }
}

export async function persistNow(label?: string) {
  const s = useDesigner.getState();
  const doc = s.doc;
  // Decided now: the garment design may be closing while this save is still in flight.
  const isGarment = useGarmentCanvas.getState().docId === doc.id;
  try {
    const thumb = await thumbnail(doc);
    await saveDocRecord({ id: doc.id, name: doc.name, updatedAt: doc.updatedAt, doc, thumb });
    if (!isGarment) await setMeta('lastDocId', doc.id);
    if (label) await addVersion({ docId: doc.id, at: new Date().toISOString(), label, doc });
    if (useDesigner.getState().doc === doc) useDesigner.getState().markSaved(new Date().toISOString());
  } catch (e) {
    useDesigner.getState().setSaveError((e as Error).message);
  }
}

/** Debounced autosave to IndexedDB, plus an automatic version snapshot every 10 minutes of editing. */
export function useAutosave() {
  useEffect(() => {
    let timer = 0;
    let lastVersion = Date.now();
    const unsub = useDesigner.subscribe((s, prev) => {
      if (s.doc === prev.doc || !s.dirty || s.txStart) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const due = Date.now() - lastVersion > AUTO_VERSION_MS;
        if (due) lastVersion = Date.now();
        void persistNow(due ? 'Autosave' : undefined);
      }, AUTOSAVE_MS);
    });
    const flush = () => {
      if (useDesigner.getState().dirty) void persistNow();
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      unsub();
      window.clearTimeout(timer);
      window.removeEventListener('beforeunload', flush);
    };
  }, []);
}

/** Open a stored design (or the last one edited), loading its assets and fonts first. */
export async function openDesign(id?: string): Promise<boolean> {
  const docId = id ?? (await getMeta<string>('lastDocId'));
  if (!docId) return false;
  const rec = await loadDocRecord(docId);
  if (!rec) return false;
  await openDocument(rec.doc);
  return true;
}

export async function openDocument(doc: CanvasDocument, opts: { save?: boolean } = {}) {
  const s = useDesigner.getState();
  s.setBusy('Opening design');
  try {
    const missing = await prepareDocument(doc);
    useDesigner.getState().load(doc);
    if (missing.length) useDesigner.getState().notify(`Missing files: ${missing.slice(0, 3).join(', ')}`, 'error');
    if (opts.save) await persistNow();
    else if (useGarmentCanvas.getState().docId !== doc.id) await setMeta('lastDocId', doc.id);
  } finally {
    useDesigner.getState().setBusy(null);
    useDesigner.getState().bump();
  }
}

export { currentPage };
