import { useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useDesigner } from '../store';
import { PageSvg } from '../render/PageSvg';
import { editorContext } from '../io';

export function PagesBar() {
  const s = useDesigner();
  const [editing, setEditing] = useState<string | null>(null);
  const many = s.doc.pages.length > 1;
  const idx = s.doc.pages.findIndex((p) => p.id === s.pageId);
  return (
    <div className="flex h-[92px] shrink-0 items-center gap-2 overflow-x-auto border-t border-border bg-panel px-3" data-testid="pages-bar">
      {s.doc.pages.map((p, i) => {
        const active = p.id === s.pageId;
        const ar = p.width / p.height;
        const h = 52, w = Math.min(96, h * ar);
        return (
          <div key={p.id} className="group flex shrink-0 flex-col items-center gap-1">
            <button
              data-testid={`page-thumb-${i}`}
              onClick={() => s.setPage(p.id)}
              className={cn('checker relative overflow-hidden rounded border-2', active ? 'border-accent' : 'border-border hover:border-border-strong')}
              style={{ width: w + 4, height: (w / ar) + 4 }}
              title={p.name}
            >
              {/* Thumbnails reuse the live renderer at a tiny size. */}
              <PageSvg page={p} ctx={editorContext(s.doc, s.revision, { idPrefix: `pg${i}` })} width={w} height={w / ar} className="block" />
              <span className="absolute bottom-0 left-0 rounded-tr bg-black/55 px-1 text-[9.5px] text-white">{i + 1}</span>
              {active && (
                <span className="absolute right-0.5 top-0.5 hidden gap-0.5 group-hover:flex">
                  {many && (
                    <Mini title="Move left" disabled={i === 0} onClick={() => s.movePage(p.id, -1)}>
                      <ChevronLeft />
                    </Mini>
                  )}
                  {many && (
                    <Mini title="Move right" disabled={i === s.doc.pages.length - 1} onClick={() => s.movePage(p.id, 1)}>
                      <ChevronRight />
                    </Mini>
                  )}
                  <Mini title="Duplicate page" onClick={() => s.duplicatePage(p.id)}>
                    <Copy />
                  </Mini>
                  {many && (
                    <Mini title="Delete page" onClick={() => confirm(`Delete "${p.name}"?`) && s.deletePage(p.id)} testId={`page-del-${i}`}>
                      <Trash2 />
                    </Mini>
                  )}
                </span>
              )}
            </button>
            {editing === p.id ? (
              <input
                autoFocus
                defaultValue={p.name}
                className="h-5 w-24 rounded border border-accent/60 bg-bg px-1 text-center text-[11px] outline-none"
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setEditing(null);
                }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== p.name) s.renamePage(p.id, v);
                  setEditing(null);
                }}
              />
            ) : (
              <span className={cn('max-w-24 truncate text-[11px]', active ? 'text-fg' : 'text-faint')} onDoubleClick={() => setEditing(p.id)} title="Double-click to rename">
                {p.name}
              </span>
            )}
          </div>
        );
      })}
      <button data-testid="add-page" onClick={() => s.addPage(s.pageId)} className="flex h-[56px] w-12 shrink-0 items-center justify-center rounded border-2 border-dashed border-border text-faint hover:border-accent/60 hover:text-fg" title="Add page">
        <Plus className="size-4" />
      </button>
      <div className="ml-auto shrink-0 pl-3 text-[11px] tabular-nums text-faint">
        Page {idx + 1} / {s.doc.pages.length}
      </div>
    </div>
  );
}

function Mini({ title, onClick, disabled, children, testId }: { title: string; onClick(): void; disabled?: boolean; children: React.ReactNode; testId?: string }) {
  return (
    <span
      role="button"
      title={title}
      data-testid={testId}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onClick();
      }}
      className={cn('flex size-4 items-center justify-center rounded bg-black/60 text-white [&_svg]:size-3', disabled ? 'opacity-30' : 'hover:bg-accent')}
    >
      {children}
    </span>
  );
}
