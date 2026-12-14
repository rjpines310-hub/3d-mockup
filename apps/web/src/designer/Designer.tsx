/** Artwork Designer: a full 2D design editor (pages, layers, text, shapes, images, effects, raster tools). */
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { useEffect, useRef, useState } from 'react';
import { Loader2, Redo2, SlidersHorizontal, Undo2 } from 'lucide-react';
import { createDocument } from '@loomcad/canvas-engine';
import { useDesigner, currentPage } from './store';
import { Workspace } from './Workspace';
import { ToolRail, ToolOptionsBar } from './panels/ToolRail';
import { RightPanel } from './panels/RightPanel';
import { LeftPanel } from './panels/LeftPanel';
import { TopBar } from './panels/TopBar';
import { PagesBar } from './panels/PagesBar';
import { ContextMenu } from './panels/ContextMenu';
import { CropDialog, ExportDialog, NewDesignDialog, PerspectiveBar, ShortcutsDialog, Toast, VersionsDialog } from './dialogs';
import { openDesign, openDocument, persistNow, useAutosave, useDesignerShortcuts } from './hooks';
import { getMeta, onAssetsChanged, setMeta } from './db';
import { useGarmentCanvas, type GarmentCanvas } from './garment';
import { canvasToBlob, rasterizePage } from './io';

export interface DesignerProps {
  /** Shown as a back button in the top bar. */
  onExit?(): void;
  exitLabel?: string;
  /** When hosted by the garment studio: receives the current page as a transparent PNG. */
  onPlace?(file: File): Promise<void>;
  /** Design directly on the garment's pattern pieces: the page is the whole pattern sheet. */
  garment?: GarmentCanvas;
  /** Compact layout for hosting inside another panel (no top bar or pages strip). */
  embedded?: boolean;
  /** Embedded on a garment: receives the sheet as a PNG shortly after every change (live print). */
  onSync?(file: File): Promise<void>;
}

/** Open (or create) the design that belongs to this garment, sized to its pattern sheet. */
async function openGarmentDesign(g: GarmentCanvas) {
  const key = `garmentDoc:${g.key}`;
  const id = await getMeta<string>(key);
  // Mark the garment design before it loads, so it never becomes the designer's "last design".
  useGarmentCanvas.setState({ canvas: g, docId: id ?? null });
  if (!id || !(await openDesign(id))) {
    const doc = createDocument(g.name, g.width, g.height);
    doc.pages[0]!.background = { color: null };
    doc.pages[0]!.name = 'Pattern pieces';
    useGarmentCanvas.setState({ docId: doc.id });
    await openDocument(doc, { save: true });
  }
  const s = useDesigner.getState();
  await setMeta(key, s.doc.id);
  // Measurements may have changed since: keep the first page the size of the sheet.
  const page = s.doc.pages[0]!;
  if (Math.round(page.width) !== Math.round(g.width) || Math.round(page.height) !== Math.round(g.height)) s.updatePage(page.id, { width: g.width, height: g.height }, 'Fit pattern sheet');
  useGarmentCanvas.setState({ canvas: g, docId: s.doc.id });
}

export function Designer({ onExit, exitLabel, onPlace, garment, embedded = false, onSync }: DesignerProps) {
  const [ready, setReady] = useState(false);
  const [showProps, setShowProps] = useState(false);
  const theme = useDesigner((s) => s.settings.theme);
  const root = useRef<HTMLDivElement>(null);
  // Embedded, the designer shares the page with the studio: it owns the keyboard only after a click inside it.
  useDesignerShortcuts(
    () => void persistNow('Saved'),
    () => !embedded || useGarmentCanvas.getState().active,
  );
  useAutosave();

  useEffect(() => {
    if (!embedded) return;
    const onDown = (e: PointerEvent) => useGarmentCanvas.setState({ active: !!root.current?.contains(e.target as Node) });
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      useGarmentCanvas.setState({ active: false });
    };
  }, [embedded]);

  // Live print: after each change settles, send the sheet to the garment (one at a time).
  const sync = useRef(onSync);
  sync.current = onSync;
  useEffect(() => {
    if (!embedded) return;
    let timer: number | undefined;
    let busy = false;
    let again = false;
    const run = async () => {
      const s = useDesigner.getState();
      const g = useGarmentCanvas.getState();
      if (!sync.current || !g.canvas || s.doc.id !== g.docId || s.txStart) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const page = s.doc.pages[0]!;
        const c = await rasterizePage(s.doc, page, { scale: 1, background: !!(page.background.color || page.background.paint || page.background.assetId) });
        await sync.current(new File([await canvasToBlob(c, 'image/png')], 'pattern-sheet.png', { type: 'image/png' }));
      } catch (e) {
        s.notify(`Could not update the garment: ${(e as Error).message}`, 'error');
      } finally {
        busy = false;
        if (again) {
          again = false;
          schedule();
        }
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), 700);
    };
    const unsub = useDesigner.subscribe((st, prev) => {
      if (st.doc !== prev.doc && !st.txStart) schedule();
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, [embedded]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (garment) await openGarmentDesign(garment);
        else {
          // Never reopen the garment's pattern-sheet design here: that one lives in the Pattern panel.
          const last = await getMeta<string>('lastDocId');
          const garmentDocs = await Promise.all(GARMENT_TEMPLATES.filter((t) => t.status === 'available').map((t) => getMeta<string>(`garmentDoc:${t.id}`)));
          if (!last || garmentDocs.includes(last) || !(await openDesign(last))) await openDocument(createDocument(), { save: true });
        }
      } catch (e) {
        useDesigner.getState().notify(`Could not open the last design: ${(e as Error).message}`, 'error');
        await openDocument(createDocument());
      }
      if (alive) setReady(true);
    })();
    const offAssets = onAssetsChanged(() => useDesigner.getState().bump());
    // Web fonts load asynchronously; re-measure text once they arrive.
    const onFonts = () => useDesigner.getState().refitAllText();
    document.fonts.addEventListener('loadingdone', onFonts);
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__loomcadDesigner = { store: useDesigner };
    return () => {
      alive = false;
      offAssets();
      document.fonts.removeEventListener('loadingdone', onFonts);
      if (useDesigner.getState().dirty) void persistNow();
      if (garment) useGarmentCanvas.setState({ canvas: null, docId: null });
    };
  }, []);

  useEffect(() => {
    // Theme applies to <html> so dialogs rendered in portals follow it too.
    document.documentElement.classList.toggle('light', theme === 'light');
    return () => document.documentElement.classList.remove('light');
  }, [theme]);

  const place = onPlace
    ? async () => {
        const s = useDesigner.getState();
        const page = currentPage(s);
        try {
          // Garment prints want real resolution: at least ~2000px on the long side.
          const scale = Math.max(1, Math.min(4, 2048 / Math.max(page.width, page.height)));
          const c = await rasterizePage(s.doc, page, { scale, background: !!(page.background.color || page.background.paint || page.background.assetId) });
          const blob = await canvasToBlob(c, 'image/png');
          const name = `${s.doc.name}${s.doc.pages.length > 1 ? ` – ${page.name}` : ''}.png`;
          await onPlace(new File([blob], name, { type: 'image/png' }));
        } catch (e) {
          s.notify(`Could not place: ${(e as Error).message}`, 'error');
        }
      }
    : undefined;

  const dialogs = (
    <>
      <ContextMenu />
      <ExportDialog />
      <VersionsDialog />
      <ShortcutsDialog />
      <NewDesignDialog />
      <CropDialog />
      <Toast />
    </>
  );

  if (embedded)
    return (
      <div ref={root} className="flex h-full min-h-0 bg-bg text-fg" data-testid="designer" data-embedded="">
        <LeftPanel initialTab={null} />
        <ToolRail />
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1">
            {ready ? (
              <Workspace />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-muted">
                <Loader2 className="size-5 animate-spin" />
              </div>
            )}
            <ToolOptionsBar />
            <PerspectiveBar />
            <EmbeddedBar showProps={showProps} onToggleProps={() => setShowProps((v) => !v)} />
          </div>
        </div>
        {showProps && <RightPanel />}
        {dialogs}
      </div>
    );

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg text-fg" data-testid="designer">
      <TopBar onExit={onExit} exitLabel={exitLabel} onPlace={place} />
      <div className="flex min-h-0 flex-1">
        <LeftPanel />
        <ToolRail />
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1">
            {ready ? (
              <Workspace />
            ) : (
              <div className="flex h-full items-center justify-center text-muted">
                <Loader2 className="size-5 animate-spin" />
              </div>
            )}
            <ToolOptionsBar />
            <PerspectiveBar />
          </div>
          <PagesBar />
        </div>
        <RightPanel />
      </div>
      {dialogs}
    </div>
  );
}

/** Undo / redo and the properties toggle, floating over the embedded canvas. */
function EmbeddedBar({ showProps, onToggleProps }: { showProps: boolean; onToggleProps(): void }) {
  const canUndo = useDesigner((s) => s.past.length > 0);
  const canRedo = useDesigner((s) => s.future.length > 0);
  const btn = 'rounded p-1.5 text-muted hover:bg-elevated hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent [&_svg]:size-3.5';
  return (
    <div className="absolute bottom-2 right-2 z-10 flex items-center gap-0.5 rounded-lg border border-border bg-panel/95 p-0.5 shadow-lg">
      <button className={btn} title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => useDesigner.getState().undo()}>
        <Undo2 />
      </button>
      <button className={btn} title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => useDesigner.getState().redo()}>
        <Redo2 />
      </button>
      <button className={`${btn} ${showProps ? 'bg-elevated text-fg' : ''}`} title={showProps ? 'Hide properties' : 'Show properties'} onClick={onToggleProps} data-testid="embedded-props">
        <SlidersHorizontal />
      </button>
    </div>
  );
}

export default Designer;
