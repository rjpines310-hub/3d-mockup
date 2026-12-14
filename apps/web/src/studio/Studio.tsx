import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { assetImg } from '@/lib/images';
import { OfflineBanner } from '@/components/OfflineBanner';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, Info, Loader2, PenTool, Redo2, Save, Undo2 } from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import { useStudio } from './store';
import { Viewport } from './Viewport';
import { LeftSidebar } from './panels/LeftSidebar';
import { RightSidebar } from './panels/RightSidebar';
import { ViewToolbar } from './panels/ViewToolbar';
import { placePatternPrint } from './actions';
import { ExportDialog } from './ExportDialog';
import { PatternEditor, patternCanvasSpec } from './PatternEditor';
import { useGarmentCanvas } from '@/designer/garment';

const Designer = lazy(() => import('@/designer/Designer'));

export interface StudioProps {
  title: string;
  subtitle?: string;
  backTo: string;
  projectId: string | null;
  onSave?: () => Promise<void>;
  saving?: boolean;
  saveError?: string | null;
  /** Extra header controls (the project studio's version history). */
  headerActions?: React.ReactNode;
}

export function Studio({ title, subtitle, backTo, projectId, onSave, saving, saveError, headerActions }: StudioProps) {
  const past = useStudio((s) => s.past.length);
  const future = useStudio((s) => s.future.length);
  const dirty = useStudio((s) => s.dirty);
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);
  const [exportOpen, setExportOpen] = useState(false);

  useStudioShortcuts(onSave);

  return (
    <div className="flex h-full flex-col bg-bg">
      <OfflineBanner />
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-panel px-3">
        <Link to={backTo} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-muted hover:bg-elevated hover:text-fg" title="Back">
          <ChevronLeft className="size-4" />
        </Link>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[13.5px] font-semibold">{title}</h1>
            {projectId ? (
              <Badge tone={dirty ? 'warning' : 'success'}>{saving ? 'Saving…' : dirty ? 'Unsaved' : 'Saved'}</Badge>
            ) : (
              <Badge tone="accent">Local session</Badge>
            )}
          </div>
          {subtitle && <div className="truncate text-[11px] text-faint">{subtitle}</div>}
        </div>
        <div className="ml-4 flex items-center gap-0.5">
          <Button size="icon-sm" variant="ghost" disabled={!past} onClick={undo} title="Undo (Ctrl+Z)">
            <Undo2 />
          </Button>
          <Button size="icon-sm" variant="ghost" disabled={!future} onClick={redo} title="Redo (Ctrl+Shift+Z)">
            <Redo2 />
          </Button>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {saveError && <span className="text-[11.5px] text-danger">{saveError}</span>}
          {headerActions}
          <Button size="sm" variant="secondary" onClick={() => setExportOpen(true)}>
            <Download /> Export
          </Button>
          {onSave && (
            <Button size="sm" onClick={() => void onSave()} disabled={saving} title="Save (Ctrl+S)">
              {saving ? <Loader2 className="animate-spin" /> : <Save />} Save
            </Button>
          )}
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <LeftSidebar projectId={projectId} />
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            <div className="relative min-w-0 flex-1">
              <Viewport />
              <div className="pointer-events-none absolute inset-0">
                <ViewToolbar onScreenshot={() => setExportOpen(true)} />
                <ViewportHints />
              </div>
            </div>
            <PatternPane projectId={projectId} />
          </div>
        </main>
        <RightSidebar />
      </div>
      <DragGhost />
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} title={title} projectId={projectId} onSave={onSave} />
    </div>
  );
}

/** The flat pattern editor, side by side with the 3D mockup (resizable, collapsible). */
function PatternPane({ projectId }: { projectId: string | null }) {
  const read = (k: string, d: string) => {
    try {
      return localStorage.getItem(k) ?? d;
    } catch {
      return d;
    }
  };
  const write = (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  };
  const [open, setOpen] = useState(() => read('loomcad.patternOpen', '1') === '1');
  const [mode, setModeState] = useState<'pieces' | 'design'>(() => (read('loomcad.patternMode', 'pieces') === 'design' ? 'design' : 'pieces'));
  const setMode = (m: 'pieces' | 'design') => {
    setModeState(m);
    write('loomcad.patternMode', m);
  };
  const custom = useStudio((s) => !!s.doc.customModel);
  const [width, setWidth] = useState(() => {
    const v = Number(read('loomcad.patternW', '0'));
    return v > 240 ? v : Math.round(window.innerWidth * 0.32);
  });
  const drag = useRef<{ x: number; w: number } | null>(null);
  const toggle = (o: boolean) => {
    setOpen(o);
    write('loomcad.patternOpen', o ? '1' : '0');
  };
  if (!open)
    return (
      <button
        className="flex w-8 shrink-0 flex-col items-center gap-2 border-l border-border bg-panel py-3 text-[11px] text-muted hover:text-fg"
        onClick={() => toggle(true)}
        title="Show pattern"
      >
        <PenTool className="size-3.5" />
        <span style={{ writingMode: 'vertical-rl' }}>Pattern</span>
      </button>
    );
  return (
    <div className="relative flex shrink-0 flex-col border-l border-border bg-panel" style={{ width }}>
      <div
        className="absolute -left-1.5 bottom-0 top-0 z-10 w-3 cursor-col-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, w: width };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setWidth(Math.max(260, Math.min(window.innerWidth * 0.6, d.w - (e.clientX - d.x))));
        }}
        onPointerUp={() => {
          drag.current = null;
          write('loomcad.patternW', String(Math.round(width)));
        }}
      />
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-2.5">
        <span className="flex items-center gap-1.5 text-[12px] font-medium">
          <PenTool className="size-3.5 text-muted" /> Pattern
        </span>
        <div className="flex items-center gap-1">
          {!custom && (
            <div className="flex rounded-md border border-border p-0.5" data-testid="pattern-mode">
              {(
                [
                  ['pieces', 'Pieces'],
                  ['design', 'Design tools'],
                ] as const
              ).map(([m, label]) => (
                <button key={m} onClick={() => setMode(m)} className={`rounded px-1.5 py-0.5 text-[11px] ${mode === m ? 'bg-accent/15 text-fg' : 'text-muted hover:text-fg'}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <Button size="icon-xs" variant="ghost" title="Hide pattern" onClick={() => toggle(false)}>
            <ChevronRight />
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1">{mode === 'design' && !custom ? <PatternDesigner projectId={projectId} /> : <PatternEditor projectId={projectId} />}</div>
    </div>
  );
}

/** The artwork designer working directly on the pattern pieces; every change prints onto the garment. */
function PatternDesigner({ projectId }: { projectId: string | null }) {
  const measurements = useStudio((s) => s.doc.measurements);
  const templateId = useStudio((s) => s.doc.garmentTemplateId);
  const base = useStudio((s) => s.doc.colorHex);
  const panels = useStudio((s) => s.doc.panelColors);
  const overlayOpen = useGarmentCanvas((s) => s.overlayOpen);
  const spec = useMemo(() => patternCanvasSpec(measurements, { base, panels }, templateId), [measurements, base, panels, templateId]);
  // Keep the newest spec for the print without remounting the designer on colour changes.
  useEffect(() => {
    if (useGarmentCanvas.getState().canvas) useGarmentCanvas.setState({ canvas: spec });
  }, [spec]);
  const specRef = useRef(spec);
  specRef.current = spec;
  // The full-screen designer shares the editor: pause here while it is open.
  if (overlayOpen) return <div className="flex h-full items-center justify-center p-6 text-center text-[12px] text-muted">Design tools are paused while the full designer is open.</div>;
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center text-muted">
          <Loader2 className="size-5 animate-spin" />
        </div>
      }
    >
      <Designer embedded garment={spec} onSync={(file) => placePatternPrint(file, specRef.current, projectId).then(() => undefined)} />
    </Suspense>
  );
}

function ViewportHints() {
  const drag = useStudio((s) => s.drag);
  let msg: string | null = null;
  let tone = 'text-muted';
  if (drag) {
    if (!drag.overCanvas) msg = 'Drag over the garment to preview placement';
    else if (!drag.hit) {
      msg = 'Not on the garment: release here to cancel';
      tone = 'text-danger';
    } else if (!drag.hit.zone) {
      msg = 'Outside printable zones: move into a highlighted area';
      tone = 'text-danger';
    } else {
      msg = `Release to place on ${drag.hit.zone.name}`;
      tone = 'text-success';
    }
  }
  return (
    <>
      {msg && (
        <div className="absolute bottom-14 left-1/2 max-w-[90%] -translate-x-1/2 rounded-full border border-border bg-panel/90 px-3.5 py-1.5 text-[12px] shadow-lg backdrop-blur">
          <span className={tone}>{msg}</span>
        </div>
      )}
      {!drag && <ViewportTips />}
    </>
  );
}

/** "i" button with the viewport tips; open/closed is remembered. */
function ViewportTips() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem('loomcad.viewTips') === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem('loomcad.viewTips', o ? '0' : '1');
      } catch {
        /* storage unavailable */
      }
      return !o;
    });
  };
  return (
    <div className="pointer-events-auto absolute bottom-3 right-3 flex items-center gap-2">
      {open && (
        <div className="rounded-full border border-border bg-panel/90 px-3.5 py-1.5 text-[12px] text-muted shadow-lg backdrop-blur">Drag to turn · scroll to zoom · drop artwork on the shirt or the pattern</div>
      )}
      <button
        onClick={toggle}
        title={open ? 'Hide tips' : 'Show tips'}
        aria-label={open ? 'Hide tips' : 'Show tips'}
        data-testid="view-tips"
        className={`flex size-7 items-center justify-center rounded-full border border-border bg-panel/90 shadow-lg backdrop-blur hover:text-fg ${open ? 'text-fg' : 'text-muted'}`}
      >
        <Info className="size-3.5" />
      </button>
    </div>
  );
}

/** Thumbnail following the cursor while dragging from the library, hidden over valid fabric. */
function DragGhost() {
  const drag = useStudio((s) => s.drag);
  const asset = useStudio((s) => (drag?.assetId ? s.doc.assets.find((a) => a.id === drag.assetId) : undefined));
  if (!drag || !asset) return null;
  const onFabric = !!drag.hit;
  return (
    <div className="pointer-events-none fixed z-50" style={{ left: drag.clientX, top: drag.clientY, transform: 'translate(-50%, -50%)', cursor: 'grabbing' }}>
      {!onFabric && (
        <div className="checker size-16 rounded-md border border-border-strong p-1 opacity-80 shadow-xl">
          <img {...assetImg(asset, 64)} alt="" className="size-full object-contain" />
        </div>
      )}
      {onFabric && <div className={`size-2.5 rounded-full border-2 border-white ${drag.hit?.zone ? 'bg-success' : 'bg-danger'}`} />}
    </div>
  );
}

function useStudioShortcuts(onSave?: () => Promise<void>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable=true]')) return;
      // The Pattern panel's design tools own the keyboard after a click inside them.
      if (useGarmentCanvas.getState().active) return;
      const s = useStudio.getState();
      const mod = e.ctrlKey || e.metaKey;
      const sel = s.selectedId ? s.doc.layers.find((l) => l.id === s.selectedId) : undefined;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void onSave?.();
      } else if (mod && e.key.toLowerCase() === 'c' && sel) {
        e.preventDefault();
        s.copyLayer(sel.id);
      } else if (mod && e.key.toLowerCase() === 'x' && sel) {
        e.preventDefault();
        s.cutLayer(sel.id);
      } else if (mod && e.key.toLowerCase() === 'v' && s.clipboard) {
        e.preventDefault();
        s.pasteLayer();
      } else if (mod && e.key.toLowerCase() === 'd' && sel) {
        e.preventDefault();
        s.duplicateLayer(sel.id);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        e.preventDefault();
        s.deleteLayer(sel.id);
      } else if (e.key === 'Escape') {
        s.select(null);
      } else if (sel && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 0.1;
        const t = sel.transform;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        s.setTransform(sel.id, { x: Math.round((t.x + dx) * 100) / 100, y: Math.round((t.y + dy) * 100) / 100 }, 'Nudge');
      } else if (!mod) {
        const views: Record<string, Parameters<typeof s.requestView>[0]> = { f: 'front', b: 'back', l: 'left', r: 'right', t: 'top', home: 'reset' };
        const v = views[e.key.toLowerCase()];
        if (v) s.requestView(v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSave]);
}
