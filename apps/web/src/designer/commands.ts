/**
 * Every editor command in one place: menus, toolbars, the context menu, keyboard shortcuts and the
 * shortcuts panel all use these, so availability and behaviour are consistent everywhere.
 */
import { canGroup, createEffect, createText, findNode, isClipboardPayload, locate, solid, topLevelSelection, worldCorners, type DesignNode } from '@loomcad/canvas-engine';
import { currentPage, useDesigner, type DesignerState } from './store';
import { useTransient } from './transient';
import { assetDataUrl } from './db';
import { importImages } from './io';
import { rasterTarget, rasterizeNode, revertOriginal, deleteSelectedPixels } from './raster';

export interface Command {
  id: string;
  label: string;
  /** Display string, e.g. "Ctrl+C". */
  keys?: string;
  group: 'Edit' | 'Arrange' | 'Align' | 'Object' | 'View' | 'Page' | 'File' | 'Tools';
  enabled?(s: DesignerState): boolean;
  run(s: DesignerState): void;
}

const hasSel = (s: DesignerState) => s.selection.length > 0;
const nodes = (s: DesignerState) => currentPage(s).nodes;
const selNodes = (s: DesignerState) => topLevelSelection(nodes(s), s.selection).map((id) => findNode(nodes(s), id)).filter((n): n is DesignNode => !!n);
const multi = (s: DesignerState) => topLevelSelection(nodes(s), s.selection).length > 1;
const zoomBy = (k: number) => {
  const s = useDesigner.getState();
  const el = document.querySelector('[data-testid="workspace"]') as HTMLElement | null;
  const w = el?.clientWidth ?? 800, h = el?.clientHeight ?? 600;
  const v = s.view;
  const zoom = Math.max(0.02, Math.min(32, v.zoom * k));
  s.setView({ zoom, panX: w / 2 - ((w / 2 - v.panX) / v.zoom) * zoom, panY: h / 2 - ((h / 2 - v.panY) / v.zoom) * zoom });
};

export const COMMANDS: Command[] = [
  { id: 'undo', label: 'Undo', keys: 'Ctrl+Z', group: 'Edit', enabled: (s) => s.past.length > 0, run: (s) => s.undo() },
  { id: 'redo', label: 'Redo', keys: 'Ctrl+Y', group: 'Edit', enabled: (s) => s.future.length > 0, run: (s) => s.redo() },
  { id: 'copy', label: 'Copy', keys: 'Ctrl+C', group: 'Edit', enabled: hasSel, run: (s) => void s.copy() },
  { id: 'cut', label: 'Cut', keys: 'Ctrl+X', group: 'Edit', enabled: hasSel, run: (s) => s.cut() },
  { id: 'paste', label: 'Paste', keys: 'Ctrl+V', group: 'Edit', enabled: (s) => !!s.clipboard, run: (s) => s.paste() },
  { id: 'duplicate', label: 'Duplicate', keys: 'Ctrl+D', group: 'Edit', enabled: hasSel, run: (s) => s.duplicateSelection() },
  {
    id: 'delete',
    label: 'Delete',
    keys: 'Delete',
    group: 'Edit',
    enabled: (s) => hasSel(s) || !!s.pixelSelection,
    run: (s) => (s.pixelSelection && rasterTarget() ? void deleteSelectedPixels() : s.deleteSelection()),
  },
  { id: 'select-all', label: 'Select all', keys: 'Ctrl+A', group: 'Edit', run: (s) => s.selectAll() },
  { id: 'deselect', label: 'Deselect', keys: 'Esc', group: 'Edit', run: (s) => (s.enteredGroupId && !s.selection.length ? s.enterGroup(null) : s.deselect()) },

  { id: 'group', label: 'Group', keys: 'Ctrl+G', group: 'Object', enabled: (s) => canGroup(nodes(s), s.selection), run: (s) => s.group() },
  { id: 'ungroup', label: 'Ungroup', keys: 'Ctrl+Shift+G', group: 'Object', enabled: (s) => selNodes(s).some((n) => n.type === 'group'), run: (s) => s.ungroupSelection() },
  { id: 'lock', label: 'Lock', keys: 'Ctrl+L', group: 'Object', enabled: (s) => selNodes(s).some((n) => !n.locked), run: (s) => s.setProps(s.selection, { locked: true }, 'Lock') },
  { id: 'unlock', label: 'Unlock', keys: 'Ctrl+Shift+L', group: 'Object', enabled: (s) => selNodes(s).some((n) => n.locked), run: (s) => s.setProps(s.selection, { locked: false }, 'Unlock') },
  { id: 'hide', label: 'Hide', keys: 'Ctrl+H', group: 'Object', enabled: (s) => selNodes(s).some((n) => n.visible), run: (s) => s.toggleFlag(s.selection, 'visible') },
  {
    id: 'show-all',
    label: 'Show all hidden',
    group: 'Object',
    run: (s) => {
      const hidden: string[] = [];
      const visit = (ns: DesignNode[]) => ns.forEach((n) => (!n.visible && hidden.push(n.id), n.type === 'group' && visit(n.children)));
      visit(nodes(s));
      if (hidden.length) s.setProps(hidden, { visible: true }, 'Show all');
    },
  },
  { id: 'flip-h', label: 'Flip horizontal', keys: 'Shift+H', group: 'Object', enabled: hasSel, run: (s) => s.flip('x') },
  { id: 'flip-v', label: 'Flip vertical', keys: 'Shift+V', group: 'Object', enabled: hasSel, run: (s) => s.flip('y') },
  { id: 'rotate-cw', label: 'Rotate 90° right', group: 'Object', enabled: hasSel, run: (s) => s.rotateSelection(90) },
  { id: 'rotate-ccw', label: 'Rotate 90° left', group: 'Object', enabled: hasSel, run: (s) => s.rotateSelection(-90) },
  {
    id: 'shadow',
    label: 'Add shadow',
    group: 'Object',
    enabled: (s) => selNodes(s).length > 0,
    run: (s) => s.setProps(s.selection, (n) => (n.effects.some((e) => e.type === 'dropShadow') ? n : { ...n, effects: [...n.effects, createEffect('dropShadow')] }), 'Add shadow'),
  },
  {
    id: 'clip-mask',
    label: 'Clip to layer below',
    keys: 'Ctrl+Alt+G',
    group: 'Object',
    enabled: (s) => selNodes(s).length === 1,
    run: (s) => s.setProps(s.selection, (n) => ({ ...n, clipToBelow: !n.clipToBelow }), 'Clipping mask'),
  },
  { id: 'smart', label: 'Convert to smart object', group: 'Object', enabled: (s) => selNodes(s).some((n) => n.type === 'group' && !n.smart), run: (s) => s.setProps(s.selection.filter((id) => findNode(nodes(s), id)?.type === 'group'), { smart: true } as Partial<DesignNode>, 'Smart object') },
  { id: 'edit-smart', label: 'Edit contents', group: 'Object', enabled: (s) => selNodes(s).some((n) => n.type === 'group' && !!n.smart), run: (s) => s.enterGroup(selNodes(s).find((n) => n.type === 'group')!.id) },
  { id: 'rasterize', label: 'Rasterize layer', group: 'Object', enabled: (s) => selNodes(s).length === 1 && selNodes(s)[0]!.type !== 'image' && !findNodeParent(s), run: (s) => void rasterizeNode(s.selection[0]!) },
  { id: 'revert', label: 'Revert to original', group: 'Object', enabled: (s) => selNodes(s).some((n) => n.type === 'image' && !!n.originalAssetId), run: (s) => revertOriginal(selNodes(s)[0]!.id) },
  { id: 'crop', label: 'Crop image', group: 'Object', enabled: (s) => selNodes(s).length === 1 && selNodes(s)[0]!.type === 'image', run: (s) => s.setCrop(s.selection[0]!) },
  {
    id: 'perspective',
    label: 'Perspective transform',
    group: 'Object',
    enabled: (s) => selNodes(s).length === 1 && selNodes(s)[0]!.type === 'image' && !findNodeParent(s),
    run: (s) => {
      useTransient.getState().set({ perspective: { nodeId: s.selection[0]!, quad: worldCorners(nodes(s), s.selection[0]!) } });
    },
  },
  { id: 'edit-text', label: 'Edit text', keys: 'Enter', group: 'Object', enabled: (s) => selNodes(s).length === 1 && selNodes(s)[0]!.type === 'text', run: (s) => s.setEditingText(s.selection[0]!) },

  { id: 'front', label: 'Bring to front', keys: 'Ctrl+Shift+]', group: 'Arrange', enabled: hasSel, run: (s) => s.reorderSelection('front') },
  { id: 'forward', label: 'Bring forward', keys: 'Ctrl+]', group: 'Arrange', enabled: hasSel, run: (s) => s.reorderSelection('forward') },
  { id: 'backward', label: 'Send backward', keys: 'Ctrl+[', group: 'Arrange', enabled: hasSel, run: (s) => s.reorderSelection('backward') },
  { id: 'back', label: 'Send to back', keys: 'Ctrl+Shift+[', group: 'Arrange', enabled: hasSel, run: (s) => s.reorderSelection('back') },

  { id: 'align-left', label: 'Align left', keys: 'Alt+A', group: 'Align', enabled: hasSel, run: (s) => s.align('left') },
  { id: 'align-hcenter', label: 'Align centre', keys: 'Alt+H', group: 'Align', enabled: hasSel, run: (s) => s.align('hcenter') },
  { id: 'align-right', label: 'Align right', keys: 'Alt+D', group: 'Align', enabled: hasSel, run: (s) => s.align('right') },
  { id: 'align-top', label: 'Align top', keys: 'Alt+W', group: 'Align', enabled: hasSel, run: (s) => s.align('top') },
  { id: 'align-vcenter', label: 'Align middle', keys: 'Alt+V', group: 'Align', enabled: hasSel, run: (s) => s.align('vcenter') },
  { id: 'align-bottom', label: 'Align bottom', keys: 'Alt+S', group: 'Align', enabled: hasSel, run: (s) => s.align('bottom') },
  { id: 'dist-h', label: 'Distribute horizontally', keys: 'Alt+Shift+H', group: 'Align', enabled: (s) => topLevelSelection(nodes(s), s.selection).length > 2, run: (s) => s.distribute('x') },
  { id: 'dist-v', label: 'Distribute vertically', keys: 'Alt+Shift+V', group: 'Align', enabled: (s) => topLevelSelection(nodes(s), s.selection).length > 2, run: (s) => s.distribute('y') },

  { id: 'zoom-in', label: 'Zoom in', keys: 'Ctrl+=', group: 'View', run: () => zoomBy(1.25) },
  { id: 'zoom-out', label: 'Zoom out', keys: 'Ctrl+-', group: 'View', run: () => zoomBy(0.8) },
  { id: 'zoom-fit', label: 'Fit to screen', keys: 'Ctrl+0', group: 'View', run: (s) => s.requestFit() },
  { id: 'zoom-100', label: 'Actual size', keys: 'Ctrl+1', group: 'View', run: (s) => zoomBy(1 / s.view.zoom) },
  { id: 'grid', label: 'Show grid', keys: "Ctrl+'", group: 'View', run: (s) => s.setSettings({ grid: !s.settings.grid }) },
  { id: 'rulers', label: 'Show rulers', keys: 'Ctrl+R', group: 'View', run: (s) => s.setSettings({ rulers: !s.settings.rulers }) },
  { id: 'guides', label: 'Show guides', keys: 'Ctrl+;', group: 'View', run: (s) => s.setSettings({ guides: !s.settings.guides }) },
  { id: 'snap', label: 'Snap to objects', group: 'View', run: (s) => s.setSettings({ snapObjects: !s.settings.snapObjects }) },
  { id: 'snap-grid', label: 'Snap to grid', group: 'View', run: (s) => s.setSettings({ snapGrid: !s.settings.snapGrid }) },
  { id: 'clear-guides', label: 'Clear guides', group: 'View', enabled: (s) => currentPage(s).guides.v.length + currentPage(s).guides.h.length > 0, run: (s) => s.updatePage(s.pageId, { guides: { v: [], h: [] } }, 'Clear guides') },
  { id: 'shortcuts', label: 'Keyboard shortcuts', keys: '?', group: 'View', run: () => useTransient.getState().set({ shortcutsOpen: true }) },

  { id: 'add-page', label: 'Add page', group: 'Page', run: (s) => s.addPage() },
  { id: 'dup-page', label: 'Duplicate page', group: 'Page', run: (s) => s.duplicatePage(s.pageId) },
  { id: 'del-page', label: 'Delete page', group: 'Page', enabled: (s) => s.doc.pages.length > 1, run: (s) => s.deletePage(s.pageId) },

  { id: 'export', label: 'Export…', keys: 'Ctrl+E', group: 'File', run: () => useTransient.getState().set({ exportOpen: true }) },
  { id: 'versions', label: 'Version history', group: 'File', run: () => useTransient.getState().set({ versionsOpen: true }) },
  { id: 'new', label: 'New design…', group: 'File', run: () => useTransient.getState().set({ newOpen: true }) },
];

function findNodeParent(s: DesignerState): boolean {
  const id = s.selection[0];
  return !!id && !!locate(nodes(s), id)?.parent;
}

export const command = (id: string) => COMMANDS.find((c) => c.id === id)!;

export function runCommand(id: string) {
  const c = command(id);
  const s = useDesigner.getState();
  if (c && (!c.enabled || c.enabled(s))) c.run(s);
}

export const isEnabled = (id: string, s: DesignerState) => {
  const c = command(id);
  return !!c && (!c.enabled || c.enabled(s));
};

export { multi };

// ───────────────────────────── system clipboard ─────────────────────────────

const MIME = 'web application/x-loomcad-design';
const PLAIN_MARK = 'loomcad-design-nodes';

/** Write the current selection to the system clipboard (copy/cut events). */
export async function writeClipboardEvent(e: ClipboardEvent, cut: boolean) {
  const s = useDesigner.getState();
  if (!s.selection.length) return;
  const payload = s.copy();
  e.preventDefault();
  const json = JSON.stringify(payload);
  try {
    e.clipboardData?.setData('application/x-loomcad-design', json);
  } catch {
    /* custom types unsupported */
  }
  const texts = payload.nodes.filter((n) => n.type === 'text').map((n) => (n.type === 'text' ? n.text : ''));
  e.clipboardData?.setData('text/plain', texts.length ? texts.join('\n') : `${PLAIN_MARK}:${json}`);
  if (cut) s.deleteSelection();
}

export async function handlePasteEvent(e: ClipboardEvent) {
  const s = useDesigner.getState();
  const dt = e.clipboardData;
  if (!dt) return s.paste();
  e.preventDefault();
  const custom = dt.getData('application/x-loomcad-design');
  if (custom) {
    try {
      const p = JSON.parse(custom);
      if (isClipboardPayload(p)) return s.paste(p as never);
    } catch {
      /* fall through */
    }
  }
  const files = [...dt.files].filter((f) => f.type.startsWith('image/'));
  if (files.length) {
    const r = await importImages(files);
    if (r.errors.length) s.notify(r.errors[0]!, 'error');
    return;
  }
  const text = dt.getData('text/plain');
  if (text.startsWith(`${PLAIN_MARK}:`)) {
    try {
      const p = JSON.parse(text.slice(PLAIN_MARK.length + 1));
      if (isClipboardPayload(p)) return s.paste(p as never);
    } catch {
      /* ignore */
    }
  }
  // Our own copy (internal clipboard has the same text): paste nodes, keeping formatting.
  if (s.clipboard) {
    const own = s.clipboard.nodes.filter((n) => n.type === 'text').map((n) => (n.type === 'text' ? n.text : '')).join('\n');
    if (!text || text === own) return s.paste();
  }
  if (text.trim()) {
    const page = currentPage(s);
    const n = createText(text.trim(), page.width / 2 - 300, page.height / 2 - 40, { width: 600, fontSize: 48, fill: solid(s.fg) });
    s.addNodes([n], 'Paste text');
  }
}

export { MIME, assetDataUrl };

