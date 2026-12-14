import { useEffect, useState } from 'react';
import { ArrowLeft, Check, CloudOff, Download, History, Keyboard, Loader2, Minus, Moon, Plus, Redo2, Shirt, Sun, Undo2, Save } from 'lucide-react';
import { Button } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';
import { useDesigner } from '../store';
import { useTransient } from '../transient';
import { persistNow } from '../hooks';
import { runCommand } from '../commands';
import { IconBtn } from './controls';

export function TopBar({ onExit, onPlace, exitLabel = 'Back' }: { onExit?(): void; onPlace?(): Promise<void>; exitLabel?: string }) {
  const s = useDesigner();
  const [name, setName] = useState(s.doc.name);
  const [placing, setPlacing] = useState(false);
  useEffect(() => setName(s.doc.name), [s.doc.name]);
  const zoom = Math.round(s.view.zoom * 100);
  const light = s.settings.theme === 'light';
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-panel px-2.5">
      {onExit && (
        <Button variant="ghost" size="sm" onClick={onExit} title={exitLabel}>
          <ArrowLeft /> {exitLabel}
        </Button>
      )}
      <input
        data-testid="doc-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => (name.trim() ? name.trim() !== s.doc.name && s.rename(name.trim()) : setName(s.doc.name))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') (setName(s.doc.name), (e.target as HTMLInputElement).blur());
        }}
        className="h-8 w-56 rounded-md border border-transparent bg-transparent px-2 text-[13px] font-semibold hover:border-border focus:border-accent/60 focus:bg-bg focus:outline-none"
        title="Rename design"
      />
      <SaveStatus />
      <div className="mx-1 h-5 w-px bg-border" />
      <IconBtn title="Undo (Ctrl+Z)" testId="undo" disabled={!s.past.length} onClick={() => s.undo()}>
        <Undo2 />
      </IconBtn>
      <IconBtn title="Redo (Ctrl+Shift+Z)" testId="redo" disabled={!s.future.length} onClick={() => s.redo()}>
        <Redo2 />
      </IconBtn>

      <div className="ml-auto flex items-center gap-1">
        <div className="flex items-center rounded-md border border-border">
          <IconBtn title="Zoom out (Ctrl+-)" onClick={() => runCommand('zoom-out')}>
            <Minus />
          </IconBtn>
          <button className="w-12 text-center text-[12px] tabular-nums text-muted hover:text-fg" title="Fit to screen (Ctrl+0)" onClick={() => s.requestFit()} data-testid="zoom-level">
            {zoom}%
          </button>
          <IconBtn title="Zoom in (Ctrl+=)" onClick={() => runCommand('zoom-in')}>
            <Plus />
          </IconBtn>
        </div>
        <IconBtn title={light ? 'Dark theme' : 'Light theme'} onClick={() => s.setSettings({ theme: light ? 'dark' : 'light' })} testId="theme-toggle">
          {light ? <Moon /> : <Sun />}
        </IconBtn>
        <IconBtn title="Keyboard shortcuts (?)" onClick={() => useTransient.getState().set({ shortcutsOpen: true })}>
          <Keyboard />
        </IconBtn>
        <IconBtn title="Version history" testId="versions" onClick={() => useTransient.getState().set({ versionsOpen: true })}>
          <History />
        </IconBtn>
        <Button size="sm" variant="secondary" onClick={() => void persistNow('Saved')} title="Save (Ctrl+S)" data-testid="save">
          <Save /> Save
        </Button>
        <Button size="sm" variant={onPlace ? 'secondary' : 'default'} onClick={() => runCommand('export')} data-testid="export">
          <Download /> Export
        </Button>
        {onPlace && (
          <Button
            size="sm"
            disabled={placing}
            data-testid="place-on-garment"
            title="Send this page to the garment as a transparent PNG"
            onClick={async () => {
              setPlacing(true);
              try {
                await onPlace();
              } finally {
                setPlacing(false);
              }
            }}
          >
            {placing ? <Loader2 className="animate-spin" /> : <Shirt />} Place on garment
          </Button>
        )}
      </div>
    </header>
  );
}

function SaveStatus() {
  const dirty = useDesigner((s) => s.dirty);
  const at = useDesigner((s) => s.lastSavedAt);
  const err = useDesigner((s) => s.saveError);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);
  if (err)
    return (
      <span className="flex items-center gap-1 text-[11.5px] text-danger" title={err}>
        <CloudOff className="size-3.5" /> Not saved
      </span>
    );
  return (
    <span data-testid="save-status" className={cn('flex items-center gap-1 text-[11.5px]', dirty ? 'text-faint' : 'text-muted')}>
      {dirty ? (
        <>
          <Loader2 className="size-3 animate-spin" /> Saving…
        </>
      ) : at ? (
        <>
          <Check className="size-3.5" /> Saved {timeAgo(at)}
        </>
      ) : null}
    </span>
  );
}
