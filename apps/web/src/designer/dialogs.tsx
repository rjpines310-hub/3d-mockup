/** Modal dialogs and overlays: export, versions, shortcuts, crop, new design, perspective bar, toast, busy. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, RotateCcw, Trash2, X } from 'lucide-react';
import { SIZE_PRESETS, TEMPLATES, apply, createDocument, documentFromTemplate, findNode, localMatrix, type Crop, type ImageNode } from '@loomcad/canvas-engine';
import { Button, Dialog, DialogContent, Input } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';
import { currentPage, useDesigner } from './store';
import { useTransient } from './transient';
import { COMMANDS } from './commands';
import { downloadBlob, exportDesign, type ExportFormat } from './io';
import { deleteVersion, listVersions, assetUrl, type VersionRecord } from './db';
import { openDocument, persistNow } from './hooks';
import { applyPerspective } from './raster';
import { Segmented } from './panels/controls';

export function ExportDialog() {
  const open = useTransient((t) => t.exportOpen);
  const s = useDesigner();
  const page = currentPage(s);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [scale, setScale] = useState(1);
  const [custom, setCustom] = useState<{ w: string; h: string }>({ w: '', h: '' });
  const [transparent, setTransparent] = useState(false);
  const [quality, setQuality] = useState(0.92);
  const [pages, setPages] = useState<'current' | 'all'>('current');
  const [busy, setBusy] = useState(false);
  const close = () => useTransient.getState().set({ exportOpen: false });
  const w = Number(custom.w) || 0, h = Number(custom.h) || 0;
  const outW = w || (h ? Math.round((h * page.width) / page.height) : Math.round(page.width * scale));
  const outH = h || (w ? Math.round((w * page.height) / page.width) : Math.round(page.height * scale));
  const run = async () => {
    setBusy(true);
    try {
      const files = await exportDesign(s.doc, {
        format,
        scale,
        width: w || undefined,
        height: h || undefined,
        transparent: transparent && (format === 'png' || format === 'svg'),
        quality,
        pageIds: pages === 'all' ? s.doc.pages.map((p) => p.id) : [page.id],
      });
      for (const f of files) downloadBlob(f.blob, f.filename);
      s.notify(`Exported ${files.length > 1 ? `${files.length} files` : files[0]!.filename}`);
      close();
    } catch (e) {
      s.notify(`Export failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent title="Export" className="w-[400px]">
        <div className="space-y-3.5" data-testid="export-dialog">
          <Segmented value={format} onChange={(v) => setFormat(v as ExportFormat)} options={[{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }, { value: 'svg', label: 'SVG' }, { value: 'pdf', label: 'PDF' }]} />
          <div className="grid grid-cols-[70px_1fr] items-center gap-x-3 gap-y-2.5 text-[12.5px]">
            <span className="text-muted">Scale</span>
            <div className="flex gap-1">
              {[0.5, 1, 2, 3, 4].map((k) => (
                <Button key={k} size="xs" variant="toggle" active={!w && !h && scale === k} onClick={() => (setScale(k), setCustom({ w: '', h: '' }))}>
                  {k}×
                </Button>
              ))}
            </div>
            <span className="text-muted">Size</span>
            <div className="flex items-center gap-1.5">
              <Input className="h-7 w-20" placeholder={String(outW)} value={custom.w} onChange={(e) => setCustom({ w: e.target.value.replace(/\D/g, ''), h: '' })} title="Width (px)" />
              <span className="text-faint">×</span>
              <Input className="h-7 w-20" placeholder={String(outH)} value={custom.h} onChange={(e) => setCustom({ h: e.target.value.replace(/\D/g, ''), w: '' })} title="Height (px)" />
              <span className="text-[11px] text-faint">px</span>
            </div>
            <span className="text-muted">Pages</span>
            <Segmented value={pages} onChange={(v) => setPages(v as 'current' | 'all')} options={[{ value: 'current', label: 'Current' }, { value: 'all', label: `All (${s.doc.pages.length})` }]} />
            {(format === 'png' || format === 'svg') && (
              <>
                <span className="text-muted">Background</span>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} data-testid="export-transparent" />
                  Transparent
                </label>
              </>
            )}
            {(format === 'jpg' || format === 'pdf') && (
              <>
                <span className="text-muted">Quality</span>
                <div className="flex items-center gap-2">
                  <input type="range" min={0.4} max={1} step={0.01} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="flex-1 accent-[#a3c2b0]" />
                  <span className="w-9 text-right tabular-nums text-muted">{Math.round(quality * 100)}%</span>
                </div>
              </>
            )}
          </div>
          {format === 'pdf' && <p className="text-[11px] text-faint">PDF pages are high-resolution images (text is not selectable).</p>}
          <Button className="w-full" onClick={run} disabled={busy} data-testid="export-run">
            {busy ? <Loader2 className="animate-spin" /> : null}
            Download {format.toUpperCase()}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function VersionsDialog() {
  const open = useTransient((t) => t.versionsOpen);
  const s = useDesigner();
  const [list, setList] = useState<VersionRecord[] | null>(null);
  const [label, setLabel] = useState('');
  const refresh = () => void listVersions(s.doc.id).then(setList).catch(() => setList([]));
  useEffect(() => {
    if (open) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, s.doc.id]);
  const close = () => useTransient.getState().set({ versionsOpen: false });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent title="Version history" className="w-[420px]">
        <div className="space-y-3" data-testid="versions-dialog">
          <div className="flex gap-2">
            <Input className="h-8" placeholder="Version name" value={label} onChange={(e) => setLabel(e.target.value)} />
            <Button
              data-testid="version-save"
              onClick={async () => {
                await persistNow(label.trim() || 'Manual save');
                setLabel('');
                refresh();
              }}
            >
              Save version
            </Button>
          </div>
          <div className="max-h-[50vh] space-y-1 overflow-y-auto">
            {list?.map((v) => (
              <div key={v.id} className="group flex items-center gap-2 rounded-md border border-border px-2.5 py-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-medium">{v.label}</div>
                  <div className="text-[11px] text-faint">
                    {timeAgo(v.at)} · {v.doc.pages.length} page{v.doc.pages.length > 1 ? 's' : ''}
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="secondary"
                  title="Restore (current state is kept as a version)"
                  onClick={async () => {
                    await persistNow('Before restore');
                    await openDocument({ ...v.doc, id: s.doc.id, name: s.doc.name, updatedAt: new Date().toISOString() }, { save: true });
                    s.notify(`Restored "${v.label}"`);
                    close();
                  }}
                >
                  <RotateCcw /> Restore
                </Button>
                <button
                  className="rounded p-1 text-faint opacity-0 hover:text-danger group-hover:opacity-100"
                  title="Delete version"
                  onClick={async () => {
                    if (v.id == null) return;
                    await deleteVersion(v.id);
                    refresh();
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
            {list && !list.length && <p className="py-4 text-center text-[12px] text-faint">No versions yet. Versions are also saved automatically every 10 minutes.</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const TOOL_KEYS: [string, string][] = [
  ['V', 'Select'],
  ['H / Space', 'Hand (pan)'],
  ['M', 'Marquee'],
  ['L', 'Lasso'],
  ['W', 'Magic wand'],
  ['T', 'Text'],
  ['R', 'Rectangle'],
  ['O', 'Ellipse'],
  ['P', 'Pen'],
  ['N', 'Pencil'],
  ['B', 'Brush'],
  ['E', 'Eraser'],
  ['G', 'Paint bucket'],
  ['I', 'Eyedropper (Alt: background)'],
  ['S', 'Clone (Alt+click: source)'],
  ['J', 'Heal'],
  ['[ / ]', 'Brush size'],
  ['X', 'Swap colours'],
  ['D', 'Default colours'],
  ['Shift (drag)', 'Keep proportions / snap angle'],
  ['Alt (drag)', 'From centre / duplicate'],
  ['Arrows', 'Nudge (Shift: 10px)'],
  ['Ctrl+wheel', 'Zoom'],
  ['Ctrl+S', 'Save'],
];

export function ShortcutsDialog() {
  const open = useTransient((t) => t.shortcutsOpen);
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const m = new Map<string, [string, string][]>();
    for (const c of COMMANDS) if (c.keys) (m.get(c.group) ?? m.set(c.group, []).get(c.group)!).push([c.keys, c.label]);
    m.set('Tools & modifiers', TOOL_KEYS);
    return [...m.entries()].map(([g, rows]) => [g, rows.filter(([k, l]) => !q || `${k} ${l}`.toLowerCase().includes(q.toLowerCase()))] as const).filter(([, r]) => r.length);
  }, [q]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && useTransient.getState().set({ shortcutsOpen: false })}>
      <DialogContent title="Keyboard shortcuts" className="w-[680px]">
        <Input className="mb-3 h-8" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <div className="max-h-[60vh] columns-2 gap-6 overflow-y-auto" data-testid="shortcuts-dialog">
          {groups.map(([g, rows]) => (
            <div key={g} className="mb-4 break-inside-avoid">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">{g}</div>
              {rows.map(([k, l]) => (
                <div key={k + l} className="flex items-center justify-between gap-3 py-0.5 text-[12.5px]">
                  <span className="text-muted">{l}</span>
                  <kbd className="whitespace-nowrap rounded border border-border-strong bg-elevated px-1.5 py-0.5 font-mono text-[10.5px]">{k}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function NewDesignDialog() {
  const open = useTransient((t) => t.newOpen);
  const [w, setW] = useState('1080');
  const [h, setH] = useState('1080');
  const [name, setName] = useState('');
  const close = () => useTransient.getState().set({ newOpen: false });
  const create = async (doc: ReturnType<typeof createDocument>) => {
    if (useDesigner.getState().dirty) await persistNow();
    if (name.trim()) doc = { ...doc, name: name.trim() };
    await openDocument(doc, { save: true });
    close();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent title="New design" className="w-[520px]">
        <div className="space-y-4" data-testid="new-dialog">
          <Input className="h-8" placeholder="Untitled design" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="grid grid-cols-3 gap-1.5">
            {SIZE_PRESETS.map((p) => (
              <button key={p.label} title={p.group} onClick={() => void create(createDocument(name.trim() || p.label, p.width, p.height))} className="rounded-md border border-border px-2.5 py-2 text-left hover:border-accent/70 hover:bg-elevated">
                <div className="truncate text-[12px] font-medium">{p.label}</div>
                <div className="text-[10.5px] text-faint">
                  {p.width} × {p.height}
                </div>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-muted">Custom</span>
            <Input className="h-8 w-24" value={w} onChange={(e) => setW(e.target.value.replace(/\D/g, ''))} />
            <span className="text-faint">×</span>
            <Input className="h-8 w-24" value={h} onChange={(e) => setH(e.target.value.replace(/\D/g, ''))} />
            <span className="text-[11px] text-faint">px</span>
            <Button className="ml-auto" disabled={!(Number(w) >= 16 && Number(h) >= 16 && Number(w) <= 10000 && Number(h) <= 10000)} onClick={() => void create(createDocument(undefined, Number(w), Number(h)))}>
              Create
            </Button>
          </div>
          <div>
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">From template</div>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATES.map((t) => (
                <Button key={t.id} size="xs" variant="secondary" onClick={() => void create(documentFromTemplate(t))}>
                  {t.name}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const ASPECTS: { label: string; r: number | null }[] = [
  { label: 'Free', r: null },
  { label: '1:1', r: 1 },
  { label: '4:3', r: 4 / 3 },
  { label: '3:4', r: 3 / 4 },
  { label: '16:9', r: 16 / 9 },
  { label: '9:16', r: 9 / 16 },
];

/** Crop editor: drag the frame or its corners over the full image, then apply. */
export function CropDialog() {
  const s = useDesigner();
  const id = s.cropNodeId;
  const node = id ? findNode(currentPage(s).nodes, id) : null;
  const img = node?.type === 'image' ? node : null;
  const meta = img ? s.doc.assets[img.assetId] : undefined;
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, w: 1, h: 1 });
  const [aspect, setAspect] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (img) setCrop(img.crop ?? { x: 0, y: 0, w: 1, h: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (!img) return null;
  const iw = meta?.width ?? img.width, ih = meta?.height ?? img.height;
  const k = Math.min(560 / iw, 420 / ih);
  const W = iw * k, H = ih * k;
  const close = () => s.setCrop(null);
  const setAspectCrop = (r: number | null) => {
    setAspect(r);
    if (!r) return;
    // r is in pixel aspect; convert to fractions of the image.
    let w = crop.w, h = (crop.w * iw) / r / ih;
    if (h > 1) (h = 1), (w = (r * ih) / iw);
    if (w > 1) (w = 1), (h = iw / r / ih);
    setCrop({ x: Math.min(1 - w, Math.max(0, crop.x + (crop.w - w) / 2)), y: Math.min(1 - h, Math.max(0, crop.y + (crop.h - h) / 2)), w, h });
  };
  const drag = (mode: 'move' | 'nw' | 'ne' | 'se' | 'sw') => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY, c: crop };
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / W, dy = (ev.clientY - start.y) / H;
      const c = start.c;
      if (mode === 'move') return setCrop({ ...c, x: Math.min(1 - c.w, Math.max(0, c.x + dx)), y: Math.min(1 - c.h, Math.max(0, c.y + dy)) });
      let x0 = c.x, y0 = c.y, x1 = c.x + c.w, y1 = c.y + c.h;
      if (mode.includes('w')) x0 = Math.min(x1 - 0.02, Math.max(0, x0 + dx));
      if (mode.includes('e')) x1 = Math.max(x0 + 0.02, Math.min(1, x1 + dx));
      if (mode.includes('n')) y0 = Math.min(y1 - 0.02, Math.max(0, y0 + dy));
      if (mode.includes('s')) y1 = Math.max(y0 + 0.02, Math.min(1, y1 + dy));
      if (aspect) {
        const hFrac = ((x1 - x0) * iw) / aspect / ih;
        if (mode.includes('n')) y0 = Math.max(0, y1 - hFrac);
        else y1 = Math.min(1, y0 + hFrac);
      }
      setCrop({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    };
    const up = () => (window.removeEventListener('pointermove', move), window.removeEventListener('pointerup', up));
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const apply_ = () => {
    const old = img.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const sx = img.width / old.w, sy = img.height / old.h;
    const nw = crop.w * sx, nh = crop.h * sy;
    // Keep the visible content in place: new centre expressed through the node's own transform.
    const c = apply(localMatrix(img), { x: (crop.x - old.x) * sx + nw / 2, y: (crop.y - old.y) * sy + nh / 2 });
    const full = crop.x === 0 && crop.y === 0 && crop.w === 1 && crop.h === 1;
    s.setProps([img.id], (n) => ({ ...(n as ImageNode), crop: full ? null : crop, width: nw, height: nh, x: c.x - nw / 2, y: c.y - nh / 2 }), 'Crop');
    close();
  };
  const url = assetUrl(img.assetId);
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent title="Crop image" className="w-auto max-w-[94vw]">
        <div className="space-y-3" data-testid="crop-dialog">
          <div className="flex gap-1">
            {ASPECTS.map((a) => (
              <Button key={a.label} size="xs" variant="toggle" active={aspect === a.r} onClick={() => setAspectCrop(a.r)}>
                {a.label}
              </Button>
            ))}
            <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setCrop({ x: 0, y: 0, w: 1, h: 1 })}>
              Reset
            </Button>
          </div>
          <div ref={box} className="checker relative mx-auto select-none" style={{ width: W, height: H }}>
            {url && <img src={url} alt="" className="absolute inset-0 size-full opacity-40" draggable={false} />}
            <div className="absolute cursor-move overflow-hidden outline outline-2 outline-white" style={{ left: crop.x * W, top: crop.y * H, width: crop.w * W, height: crop.h * H }} onPointerDown={drag('move')}>
              {url && <img src={url} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ left: -crop.x * W, top: -crop.y * H, width: W, height: H }} />}
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }, (_, i) => (
                  <div key={i} className="border border-white/25" />
                ))}
              </div>
              {(['nw', 'ne', 'se', 'sw'] as const).map((h) => (
                <div
                  key={h}
                  onPointerDown={drag(h)}
                  className={cn('absolute size-3 rounded-sm border border-black/40 bg-white', h.includes('n') ? '-top-1' : '-bottom-1', h.includes('w') ? '-left-1' : '-right-1', h === 'nw' || h === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize')}
                />
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] tabular-nums text-faint">
              {Math.round(crop.w * iw)} × {Math.round(crop.h * ih)} px
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button onClick={apply_} data-testid="crop-apply">
                <Check /> Apply
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PerspectiveBar() {
  const p = useTransient((t) => t.perspective);
  if (!p) return null;
  const cancel = () => useTransient.getState().set({ perspective: null });
  return (
    <div data-ui className="absolute left-1/2 top-3 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-border-strong bg-panel px-3 py-1.5 shadow-xl">
      <span className="text-[12px] text-muted">Drag the corners</span>
      <Button size="xs" variant="ghost" onClick={cancel}>
        <X /> Cancel
      </Button>
      <Button
        size="xs"
        data-testid="perspective-apply"
        onClick={async () => {
          cancel();
          await applyPerspective(p.nodeId, p.quad);
        }}
      >
        <Check /> Apply
      </Button>
    </div>
  );
}

export function Toast() {
  const t = useDesigner((s) => s.toast);
  const busy = useDesigner((s) => s.busy);
  return (
    <>
      {t && (
        <div data-testid="toast" className={cn('pointer-events-none fixed bottom-14 left-1/2 z-[70] -translate-x-1/2 rounded-lg border px-3.5 py-2 text-[12.5px] shadow-xl', t.tone === 'error' ? 'border-danger/40 bg-[#2a1416] text-danger' : 'border-border-strong bg-panel text-fg')}>
          {t.text}
        </div>
      )}
      {busy && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/25">
          <div className="flex items-center gap-2 rounded-lg border border-border-strong bg-panel px-4 py-2.5 text-[12.5px] shadow-xl">
            <Loader2 className="size-4 animate-spin" /> {busy}…
          </div>
        </div>
      )}
    </>
  );
}
