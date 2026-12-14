/** Right-click menu: shows only the commands that apply to the current selection. */
import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { findNode, topLevelSelection } from '@loomcad/canvas-engine';
import { currentPage, useDesigner } from '../store';
import { useTransient } from '../transient';
import { command, isEnabled } from '../commands';

type Item = string | '-' | { label: string; items: string[] };

export function ContextMenu() {
  const menu = useTransient((t) => t.menu);
  const s = useDesigner();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [sub, setSub] = useState<string | null>(null);

  useEffect(() => {
    if (!menu) return;
    setSub(null);
    setPos({ x: menu.x, y: menu.y });
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && useTransient.getState().set({ menu: null });
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && useTransient.getState().set({ menu: null });
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [menu]);

  useEffect(() => {
    // Keep the menu on screen.
    const el = ref.current;
    if (!el || !pos) return;
    const r = el.getBoundingClientRect();
    const x = Math.min(pos.x, window.innerWidth - r.width - 8), y = Math.min(pos.y, window.innerHeight - r.height - 8);
    if (x !== pos.x || y !== pos.y) setPos({ x, y });
  }, [pos]);

  if (!menu || !pos) return null;
  const page = currentPage(s);
  const ids = topLevelSelection(page.nodes, s.selection);
  const nodes = ids.map((id) => findNode(page.nodes, id)!).filter(Boolean);
  const has = nodes.length > 0;
  const one = nodes.length === 1 ? nodes[0]! : null;

  const items: Item[] = has
    ? [
        'copy',
        'cut',
        'paste',
        'duplicate',
        'delete',
        '-',
        ...(one?.type === 'text' ? ['edit-text'] : []),
        ...(one?.type === 'image' ? ['crop', 'perspective', 'revert'] : []),
        'group',
        'ungroup',
        nodes.some((n) => n.locked) ? 'unlock' : 'lock',
        'hide',
        '-',
        { label: 'Arrange', items: ['front', 'forward', 'backward', 'back'] },
        { label: nodes.length > 1 ? 'Align' : 'Align to page', items: ['align-left', 'align-hcenter', 'align-right', 'align-top', 'align-vcenter', 'align-bottom', 'dist-h', 'dist-v'] },
        { label: 'Transform', items: ['flip-h', 'flip-v', 'rotate-cw', 'rotate-ccw'] },
        '-',
        'shadow',
        'clip-mask',
        ...(one?.type === 'group' ? [one.smart ? 'edit-smart' : 'smart'] : []),
        ...(one && one.type !== 'image' ? ['rasterize'] : []),
      ]
    : ['paste', 'select-all', 'show-all', '-', 'add-page', 'grid', 'rulers', 'clear-guides', '-', 'shortcuts'];

  const visible = (id: string) => isEnabled(id, s);
  const clean: Item[] = [];
  for (const it of items) {
    if (it === '-') {
      if (clean.length && clean[clean.length - 1] !== '-') clean.push(it);
    } else if (typeof it === 'string') {
      if (visible(it)) clean.push(it);
    } else if (it.items.some(visible)) clean.push({ ...it, items: it.items.filter(visible) });
  }
  while (clean[clean.length - 1] === '-') clean.pop();

  const run = (id: string) => {
    useTransient.getState().set({ menu: null });
    command(id).run(useDesigner.getState());
  };
  const Row = ({ id }: { id: string }) => {
    const c = command(id);
    return (
      <button data-testid={`menu-${id}`} onClick={() => run(id)} className="flex w-full items-center justify-between gap-6 rounded px-2.5 py-1.5 text-left text-[12.5px] text-fg hover:bg-accent/15">
        <span>{c.label}</span>
        {c.keys && <span className="text-[11px] text-faint">{c.keys}</span>}
      </button>
    );
  };

  return (
    <div ref={ref} data-ui data-testid="context-menu" className="fixed z-[60] min-w-[210px] rounded-lg border border-border-strong bg-panel p-1 shadow-2xl" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {clean.map((it, i) =>
        it === '-' ? (
          <div key={i} className="my-1 h-px bg-border" />
        ) : typeof it === 'string' ? (
          <Row key={it} id={it} />
        ) : (
          <div key={it.label} className="relative" onMouseEnter={() => setSub(it.label)} onMouseLeave={() => setSub(null)}>
            <div className={cn('flex items-center justify-between rounded px-2.5 py-1.5 text-[12.5px] hover:bg-accent/15', sub === it.label && 'bg-accent/15')}>
              {it.label} <ChevronRight className="size-3.5 text-faint" />
            </div>
            {sub === it.label && (
              <div className="absolute left-full top-0 z-10 min-w-[210px] rounded-lg border border-border-strong bg-panel p-1 shadow-2xl">
                {it.items.map((id) => (
                  <Row key={id} id={id} />
                ))}
              </div>
            )}
          </div>
        ),
      )}
    </div>
  );
}
