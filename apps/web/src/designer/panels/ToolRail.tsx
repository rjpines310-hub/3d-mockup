import { useState } from 'react';
import {
  ArrowRight,
  Brush,
  Circle,
  Droplet,
  Eraser,
  Hand,
  Hexagon,
  Lasso,
  Minus,
  MousePointer2,
  PaintBucket,
  Pen,
  Pencil,
  Pipette,
  RectangleHorizontal,
  Square,
  SquareDashed,
  Stamp,
  Star,
  Sun,
  Moon,
  Triangle,
  Type,
  Wand2,
  Waves,
  Bandage,
  Blend,
  ArrowLeftRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useDesigner, type ToolId } from '../store';
import { IconBtn, SliderRow } from './controls';

interface ToolDef {
  id: ToolId;
  label: string;
  key?: string;
  icon: React.ReactNode;
  hint: string;
}

/** Tool groups: the first tool shows; others open in a flyout. */
const GROUPS: ToolDef[][] = [
  [{ id: 'select', label: 'Move / select', key: 'V', icon: <MousePointer2 />, hint: 'Click to select · Shift adds · Ctrl selects inside groups · Alt-drag duplicates' }],
  [{ id: 'hand', label: 'Hand', key: 'H', icon: <Hand />, hint: 'Drag to pan (or hold Space)' }],
  [
    { id: 'marquee', label: 'Marquee', key: 'M', icon: <SquareDashed />, hint: 'On an image: select pixels · elsewhere: select objects' },
    { id: 'lasso', label: 'Lasso', key: 'L', icon: <Lasso />, hint: 'Freehand selection (pixels on an image, objects elsewhere)' },
    { id: 'wand', label: 'Magic wand', key: 'W', icon: <Wand2 />, hint: 'Select similar colour on an image · Shift adds · Alt subtracts' },
  ],
  [{ id: 'text', label: 'Text', key: 'T', icon: <Type />, hint: 'Click to add text' }],
  [
    { id: 'rect', label: 'Rectangle', key: 'R', icon: <Square />, hint: 'Drag to draw · Shift = square' },
    { id: 'ellipse', label: 'Ellipse', key: 'O', icon: <Circle />, hint: 'Drag to draw · Shift = circle' },
    { id: 'triangle', label: 'Triangle', icon: <Triangle />, hint: 'Drag to draw' },
    { id: 'polygon', label: 'Polygon', icon: <Hexagon />, hint: 'Drag to draw' },
    { id: 'star', label: 'Star', icon: <Star />, hint: 'Drag to draw' },
    { id: 'line', label: 'Line', icon: <Minus />, hint: 'Drag to draw · Shift snaps 45°' },
    { id: 'arrow', label: 'Arrow', icon: <ArrowRight />, hint: 'Drag to draw · Shift snaps 45°' },
  ],
  [
    { id: 'pen', label: 'Pen', key: 'P', icon: <Pen />, hint: 'Click for corners, drag for curves · click first point to close · Enter to finish' },
    { id: 'pencil', label: 'Pencil', key: 'N', icon: <Pencil />, hint: 'Freehand vector drawing' },
  ],
  [
    { id: 'brush', label: 'Brush', key: 'B', icon: <Brush />, hint: 'Paint pixels on the selected image or a new paint layer · [ ] size' },
    { id: 'eraser', label: 'Eraser', key: 'E', icon: <Eraser />, hint: 'Erase pixels on the selected image' },
  ],
  [
    { id: 'bucket', label: 'Paint bucket', key: 'G', icon: <PaintBucket />, hint: 'Fill similar pixels, a shape, or the background' },
    { id: 'gradient', label: 'Gradient', icon: <Blend />, hint: 'Drag to apply a gradient (foreground → background)' },
  ],
  [{ id: 'eyedropper', label: 'Eyedropper', key: 'I', icon: <Pipette />, hint: 'Pick a colour · Alt picks background colour' }],
  [
    { id: 'clone', label: 'Clone stamp', key: 'S', icon: <Stamp />, hint: 'Alt-click a source, then paint' },
    { id: 'heal', label: 'Healing brush', key: 'J', icon: <Bandage />, hint: 'Alt-click a source, then paint · blends into the surroundings' },
  ],
  [
    { id: 'dodge', label: 'Dodge', icon: <Sun />, hint: 'Lighten areas' },
    { id: 'burn', label: 'Burn', icon: <Moon />, hint: 'Darken areas' },
    { id: 'smudge', label: 'Smudge', icon: <Droplet />, hint: 'Smear pixels' },
    { id: 'liquify', label: 'Liquify', icon: <Waves />, hint: 'Push pixels' },
  ],
];

export const ALL_TOOLS = GROUPS.flat();

export function ToolRail() {
  const tool = useDesigner((s) => s.tool);
  const setTool = useDesigner((s) => s.setTool);
  const fg = useDesigner((s) => s.fg);
  const bg = useDesigner((s) => s.bg);
  const setColors = useDesigner((s) => s.setColors);
  const [open, setOpen] = useState<number | null>(null);
  const [lastInGroup, setLastInGroup] = useState<Record<number, ToolId>>({});
  return (
    <div className="relative flex w-11 shrink-0 flex-col items-center gap-0.5 border-r border-border bg-panel py-2" data-testid="tool-rail">
      {GROUPS.map((g, gi) => {
        const activeInGroup = g.find((t) => t.id === tool);
        const shown = activeInGroup ?? g.find((t) => t.id === lastInGroup[gi]) ?? g[0]!;
        return (
          <div key={gi} className="relative">
            <IconBtn
              title={`${shown.label}${shown.key ? ` (${shown.key})` : ''} — ${shown.hint}`}
              testId={`tool-${shown.id}`}
              active={!!activeInGroup}
              onClick={() => {
                setTool(shown.id);
                setOpen(null);
              }}
              className="size-8"
            >
              {shown.icon}
            </IconBtn>
            {g.length > 1 && (
              <button
                className="absolute bottom-0 right-0 size-2.5 text-faint hover:text-fg"
                title="More tools"
                onClick={() => setOpen(open === gi ? null : gi)}
                onContextMenu={(e) => (e.preventDefault(), setOpen(gi))}
              >
                <svg viewBox="0 0 6 6" className="size-full">
                  <path d="M6 0V6H0Z" fill="currentColor" />
                </svg>
              </button>
            )}
            {open === gi && (
              <div className="absolute left-10 top-0 z-40 min-w-[180px] rounded-lg border border-border-strong bg-panel p-1 shadow-xl" onMouseLeave={() => setOpen(null)}>
                {g.map((t) => (
                  <button
                    key={t.id}
                    data-testid={`tool-${t.id}`}
                    onClick={() => {
                      setTool(t.id);
                      setLastInGroup({ ...lastInGroup, [gi]: t.id });
                      setOpen(null);
                    }}
                    className={cn('flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12px] text-muted hover:bg-elevated hover:text-fg [&_svg]:size-3.5', tool === t.id && 'text-accent')}
                    title={t.hint}
                  >
                    {t.icon}
                    <span className="flex-1 text-left">{t.label}</span>
                    {t.key && <kbd className="text-[10px] text-faint">{t.key}</kbd>}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div className="mt-auto flex flex-col items-center gap-1 pt-2">
        <div className="relative size-9" title="Foreground / background colour (X swaps, D resets)">
          <label className="absolute left-0 top-0 z-10 size-6 cursor-pointer rounded border-2 border-panel shadow" style={{ background: fg }}>
            <input type="color" value={fg} onChange={(e) => setColors({ fg: e.target.value })} className="size-full cursor-pointer opacity-0" data-testid="fg-color" />
          </label>
          <label className="absolute bottom-0 right-0 size-6 cursor-pointer rounded border-2 border-panel shadow" style={{ background: bg }}>
            <input type="color" value={bg} onChange={(e) => setColors({ bg: e.target.value })} className="size-full cursor-pointer opacity-0" />
          </label>
        </div>
        <IconBtn title="Swap colours (X)" onClick={() => setColors({ fg: bg, bg: fg })} className="size-5 [&_svg]:size-3">
          <ArrowLeftRight />
        </IconBtn>
      </div>
    </div>
  );
}

/** Options for the active drawing/raster tool, shown as a floating bar over the canvas. */
export function ToolOptionsBar() {
  const tool = useDesigner((s) => s.tool);
  const o = useDesigner((s) => s.toolOptions);
  const set = useDesigner((s) => s.setToolOptions);
  const editMask = useDesigner((s) => s.editMask);
  const def = ALL_TOOLS.find((t) => t.id === tool);
  if (!def || tool === 'select' || tool === 'hand') return null;
  const brush = ['brush', 'eraser', 'clone', 'heal', 'dodge', 'burn', 'smudge', 'liquify'].includes(tool);
  return (
    <div data-ui className="pointer-events-auto absolute left-1/2 top-7 z-20 flex -translate-x-1/2 items-center gap-4 rounded-lg border border-border-strong bg-panel/95 px-3 py-1.5 shadow-lg backdrop-blur">
      <span className="flex items-center gap-1.5 text-[12px] font-medium [&_svg]:size-3.5">
        {def.icon} {def.label}
      </span>
      {brush && (
        <div className="w-44">
          <SliderRow label="Size" value={o.brushSize} min={1} max={400} onChange={(v) => set({ brushSize: v })} suffix="px" />
        </div>
      )}
      {brush && tool !== 'liquify' && tool !== 'smudge' && (
        <div className="w-40">
          <SliderRow label="Hardness" value={Math.round(o.hardness * 100)} min={0} max={100} onChange={(v) => set({ hardness: v / 100 })} suffix="%" />
        </div>
      )}
      {(tool === 'brush' || tool === 'clone') && (
        <div className="w-40">
          <SliderRow label="Flow" value={Math.round(o.flow * 100)} min={1} max={100} onChange={(v) => set({ flow: v / 100 })} suffix="%" />
        </div>
      )}
      {(tool === 'dodge' || tool === 'burn') && (
        <div className="w-40">
          <SliderRow label="Exposure" value={Math.round(o.exposure * 100)} min={1} max={100} onChange={(v) => set({ exposure: v / 100 })} suffix="%" />
        </div>
      )}
      {(tool === 'smudge' || tool === 'liquify') && (
        <div className="w-40">
          <SliderRow label="Strength" value={Math.round(o.strength * 100)} min={1} max={100} onChange={(v) => set({ strength: v / 100 })} suffix="%" />
        </div>
      )}
      {(tool === 'wand' || tool === 'bucket') && (
        <>
          <div className="w-44">
            <SliderRow label="Tolerance" value={o.tolerance} min={0} max={255} onChange={(v) => set({ tolerance: v })} />
          </div>
          <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
            <input type="checkbox" checked={o.contiguous} onChange={(e) => set({ contiguous: e.target.checked })} /> Contiguous
          </label>
        </>
      )}
      {tool === 'pencil' && (
        <div className="w-40">
          <SliderRow label="Width" value={o.pencilWidth} min={1} max={60} onChange={(v) => set({ pencilWidth: v })} suffix="px" />
        </div>
      )}
      {tool === 'polygon' && (
        <div className="w-36">
          <SliderRow label="Sides" value={o.sides} min={3} max={12} onChange={(v) => set({ sides: v })} />
        </div>
      )}
      {(tool === 'brush' || tool === 'eraser') && editMask && <span className="rounded bg-warning/15 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase text-warning">Painting mask</span>}
      {tool === 'eyedropper' && <span className="text-[11.5px] text-faint">Alt-click sets background colour</span>}
      {(tool === 'clone' || tool === 'heal') && <span className="text-[11.5px] text-faint">Alt-click to set source</span>}
      {(tool === 'marquee' || tool === 'lasso' || tool === 'wand') && <span className="text-[11.5px] text-faint">Shift add · Alt subtract</span>}
    </div>
  );
}

