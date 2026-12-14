import { useState } from 'react';
import { ChevronRight, Eye, EyeOff, Folder, Image as ImageIcon, Lock, PenTool, Shapes, Type, Unlock, Box, Scissors } from 'lucide-react';
import { locate, type DesignNode } from '@loomcad/canvas-engine';
import { EmptyState } from '@/components/ui';
import { cn } from '@/lib/utils';
import { currentPage, useDesigner } from '../store';
import { assetUrl } from '../db';
import { useTransient } from '../transient';

type DropPos = 'above' | 'below' | 'inside';

export function LayersPanel() {
  const page = useDesigner((s) => currentPage(s));
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; pos: DropPos } | null>(null);
  if (!page.nodes.length) return <EmptyState icon={<Shapes />} title="No layers yet">Add text, shapes or images from the left panel.</EmptyState>;
  const drop = (target: DesignNode, pos: DropPos) => {
    const s = useDesigner.getState();
    if (!drag || drag === target.id) return;
    const loc = locate(page.nodes, target.id)!;
    if (pos === 'inside' && target.type === 'group') s.moveLayer(drag, target.id, target.children.length);
    else s.moveLayer(drag, loc.parent?.id ?? null, pos === 'above' ? loc.index + 1 : loc.index);
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto py-1" data-testid="layers-panel" onDragEnd={() => (setDrag(null), setOver(null))}>
      <Rows nodes={page.nodes} depth={0} drag={drag} setDrag={setDrag} over={over} setOver={setOver} onDrop={drop} />
      <div className="px-3 pb-2 pt-3 text-[10.5px] text-faint">Drag to reorder · drop on a group to nest · double-click to rename</div>
    </div>
  );
}

interface RowsProps {
  nodes: DesignNode[];
  depth: number;
  drag: string | null;
  setDrag(id: string | null): void;
  over: { id: string; pos: DropPos } | null;
  setOver(o: { id: string; pos: DropPos } | null): void;
  onDrop(target: DesignNode, pos: DropPos): void;
}

function Rows(p: RowsProps) {
  return (
    <>
      {[...p.nodes].reverse().map((n) => (
        <Row key={n.id} n={n} {...p} />
      ))}
    </>
  );
}

function Row({ n, depth, ...p }: RowsProps & { n: DesignNode }) {
  const selected = useDesigner((s) => s.selection.includes(n.id));
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState(false);
  const s = useDesigner.getState;
  const isOver = p.over?.id === n.id ? p.over.pos : null;
  const onClick = (e: React.MouseEvent) => {
    const st = s();
    if (e.shiftKey || e.metaKey || e.ctrlKey) st.select([n.id], 'toggle');
    else st.select([n.id]);
    // Selecting a nested layer enters its group so canvas edits apply to it.
    const loc = locate(currentPage(st).nodes, n.id);
    st.enterGroup(loc?.parent?.id ?? null);
  };
  return (
    <>
      <div
        draggable={!editing}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/x-layer', n.id);
          p.setDrag(n.id);
        }}
        onDragOver={(e) => {
          if (!p.drag) return;
          e.preventDefault();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const y = (e.clientY - r.top) / r.height;
          const pos: DropPos = n.type === 'group' && y > 0.3 && y < 0.7 ? 'inside' : y < 0.5 ? 'above' : 'below';
          if (isOver !== pos) p.setOver({ id: n.id, pos });
        }}
        onDragLeave={() => isOver && p.setOver(null)}
        onDrop={(e) => {
          e.preventDefault();
          if (isOver) p.onDrop(n, isOver);
          p.setDrag(null);
          p.setOver(null);
        }}
        onClick={onClick}
        onDoubleClick={() => setEditing(true)}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!s().selection.includes(n.id)) s().select([n.id]);
          useTransient.getState().set({ menu: { x: e.clientX, y: e.clientY } });
        }}
        data-testid={`layer-${n.id}`}
        data-layer-name={n.name}
        className={cn(
          'group relative flex h-9 cursor-pointer items-center gap-1.5 pr-2 text-[12.5px] hover:bg-elevated/60',
          selected && 'bg-accent/12 hover:bg-accent/18',
          p.drag === n.id && 'opacity-40',
          isOver === 'inside' && 'bg-accent/20',
        )}
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        {isOver === 'above' && <div className="absolute inset-x-2 top-0 h-0.5 rounded bg-accent" />}
        {isOver === 'below' && <div className="absolute inset-x-2 bottom-0 h-0.5 rounded bg-accent" />}
        {n.type === 'group' ? (
          <button className="text-faint hover:text-fg" onClick={(e) => (e.stopPropagation(), setOpen(!open))} title={open ? 'Collapse' : 'Expand'}>
            <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
          </button>
        ) : (
          <span className="w-3.5" />
        )}
        <Thumb n={n} />
        {editing ? (
          <input
            autoFocus
            defaultValue={n.name}
            className="h-6 min-w-0 flex-1 rounded border border-accent/60 bg-bg px-1 text-[12px] outline-none"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') setEditing(false);
            }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== n.name) s().renameNode(n.id, v);
              setEditing(false);
            }}
          />
        ) : (
          <span className={cn('min-w-0 flex-1 truncate', !n.visible && 'text-faint line-through')}>
            {n.name}
            {n.clipToBelow && <Scissors className="ml-1 inline size-3 text-faint" />}
          </span>
        )}
        <button
          className={cn('rounded p-1 text-faint hover:bg-border hover:text-fg', n.locked ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}
          title={n.locked ? 'Unlock' : 'Lock'}
          data-testid={`lock-${n.id}`}
          onClick={(e) => (e.stopPropagation(), s().toggleFlag([n.id], 'locked'))}
        >
          {n.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
        </button>
        <button
          className={cn('rounded p-1 text-faint hover:bg-border hover:text-fg', !n.visible ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}
          title={n.visible ? 'Hide' : 'Show'}
          data-testid={`vis-${n.id}`}
          onClick={(e) => (e.stopPropagation(), s().toggleFlag([n.id], 'visible'))}
        >
          {n.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
        </button>
      </div>
      {n.type === 'group' && open && <Rows {...p} nodes={n.children} depth={depth + 1} />}
    </>
  );
}

function Thumb({ n }: { n: DesignNode }) {
  useDesigner((s) => s.revision);
  const box = 'checker flex size-7 shrink-0 items-center justify-center overflow-hidden rounded border border-border [&_svg]:size-3.5 text-muted';
  if (n.type === 'image') {
    const u = assetUrl(n.assetId);
    return <div className={box}>{u ? <img src={u} alt="" className="max-h-full max-w-full object-contain" draggable={false} /> : <ImageIcon />}</div>;
  }
  if (n.type === 'text') {
    const c = n.fill.type === 'solid' ? n.fill.color : '#888';
    return (
      <div className={box}>
        <span className="text-[13px] font-bold" style={{ color: c, fontFamily: n.fontFamily }}>
          T
        </span>
      </div>
    );
  }
  if (n.type === 'shape' || n.type === 'path') {
    const fill = n.fill.type === 'solid' ? n.fill.color : n.fill.type === 'none' ? 'transparent' : `linear-gradient(135deg, ${n.fill.stops.map((s) => s.color).join(',')})`;
    return (
      <div className={box}>
        {n.type === 'path' && n.fill.type === 'none' ? <PenTool style={{ color: n.stroke?.color }} /> : <div className={cn('size-4', n.type === 'shape' && n.shape === 'ellipse' && 'rounded-full')} style={{ background: fill, border: n.stroke ? `2px solid ${n.stroke.color}` : undefined }} />}
      </div>
    );
  }
  return <div className={box}>{n.smart ? <Box /> : <Folder />}</div>;
}
