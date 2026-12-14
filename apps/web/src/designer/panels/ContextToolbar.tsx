/** Floating toolbar above the selection with the most relevant actions for what is selected. */
import {
  AlignCenterHorizontal,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Bold,
  Copy,
  Crop,
  Group,
  Italic,
  Lock,
  SlidersHorizontal,
  Trash2,
  Ungroup,
  Unlock,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Sparkles,
  Layers2,
} from 'lucide-react';
import { findNode, topLevelSelection, type DesignNode, type Rect, type TextNode } from '@loomcad/canvas-engine';
import { currentPage, useDesigner } from '../store';
import { isEnabled, runCommand } from '../commands';
import { IconBtn, ColorSwatch, toHex6 } from './controls';
import { FONTS } from '../fonts';

export function ContextToolbar({ anchor }: { anchor: Rect }) {
  const s = useDesigner();
  const page = currentPage(s);
  const ids = topLevelSelection(page.nodes, s.selection);
  const nodes = ids.map((id) => findNode(page.nodes, id)).filter((n): n is DesignNode => !!n);
  if (!nodes.length) return null;
  const one = nodes.length === 1 ? nodes[0]! : null;
  const set = (patch: Partial<DesignNode>, label: string, merge?: string) => s.setProps(ids, patch as Partial<DesignNode>, label, merge);
  const focusPanel = (section: string) => window.dispatchEvent(new CustomEvent('designer:focus-panel', { detail: section }));
  const top = Math.max(26, anchor.y - 46);
  const fillColor = (n: DesignNode) => ('fill' in n && n.fill.type === 'solid' ? n.fill.color : '#000000');

  return (
    <div
      data-ui
      data-testid="context-toolbar"
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute z-20 flex items-center gap-0.5 rounded-lg border border-border-strong bg-panel/95 p-1 shadow-xl backdrop-blur"
      style={{ left: Math.max(26, anchor.x + anchor.width / 2), top, transform: 'translateX(-50%)' }}
    >
      {one?.type === 'text' && <TextQuick n={one} />}
      {one && (one.type === 'shape' || one.type === 'path') && (
        <>
          {one.fill.type !== 'none' && <ColorSwatch value={toHex6(fillColor(one))} onChange={(c) => set({ fill: { type: 'solid', color: c } } as Partial<DesignNode>, 'Fill', 'fill')} title="Fill" className="size-6" />}
          {one.stroke && <ColorSwatch value={toHex6(one.stroke.color)} onChange={(c) => s.setProps(ids, (n) => ('stroke' in n && n.stroke ? { ...n, stroke: { ...n.stroke, color: c } } : n) as DesignNode, 'Stroke', 'stroke')} title="Stroke" className="size-6 ring-2 ring-inset ring-panel" />}
          <Divider />
        </>
      )}
      {one?.type === 'image' && (
        <>
          <IconBtn title="Crop" onClick={() => runCommand('crop')}>
            <Crop />
          </IconBtn>
          <IconBtn title="Adjust & filters" onClick={() => focusPanel('adjust')}>
            <SlidersHorizontal />
          </IconBtn>
          <Divider />
        </>
      )}
      {nodes.length > 1 && (
        <>
          <IconBtn title="Align centres" onClick={() => runCommand('align-hcenter')}>
            <AlignCenterHorizontal />
          </IconBtn>
          <IconBtn title="Distribute horizontally" disabled={!isEnabled('dist-h', s)} onClick={() => runCommand('dist-h')}>
            <AlignHorizontalDistributeCenter />
          </IconBtn>
          <IconBtn title="Distribute vertically" disabled={!isEnabled('dist-v', s)} onClick={() => runCommand('dist-v')}>
            <AlignVerticalDistributeCenter />
          </IconBtn>
          <IconBtn title="Group (Ctrl+G)" testId="ctx-group" disabled={!isEnabled('group', s)} onClick={() => runCommand('group')}>
            <Group />
          </IconBtn>
          <Divider />
        </>
      )}
      {one?.type === 'group' && (
        <IconBtn title="Ungroup (Ctrl+Shift+G)" onClick={() => runCommand('ungroup')}>
          <Ungroup />
        </IconBtn>
      )}
      <IconBtn title="Effects (shadow, glow, outline…)" onClick={() => focusPanel('effects')}>
        <Sparkles />
      </IconBtn>
      <label className="flex items-center gap-1 px-1 text-[11px] text-muted" title="Transparency">
        <Layers2 className="size-3.5" />
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round((one?.opacity ?? 1) * 100)}
          onChange={(e) => set({ opacity: Number(e.target.value) / 100 }, 'Transparency', 'opacity')}
          className="w-16 accent-[#a3c2b0]"
        />
      </label>
      <Divider />
      <IconBtn title="Duplicate (Ctrl+D)" onClick={() => runCommand('duplicate')}>
        <Copy />
      </IconBtn>
      <IconBtn title={nodes.every((n) => n.locked) ? 'Unlock' : 'Lock'} onClick={() => runCommand(nodes.every((n) => n.locked) ? 'unlock' : 'lock')}>
        {nodes.every((n) => n.locked) ? <Unlock /> : <Lock />}
      </IconBtn>
      <IconBtn title="Delete (Del)" onClick={() => runCommand('delete')}>
        <Trash2 />
      </IconBtn>
    </div>
  );
}

const Divider = () => <div className="mx-0.5 h-5 w-px bg-border" />;

function TextQuick({ n }: { n: TextNode }) {
  const s = useDesigner();
  const set = (patch: Partial<TextNode>, label: string, merge?: string) => s.setProps([n.id], patch as Partial<DesignNode>, label, merge);
  return (
    <>
      <select
        value={n.fontFamily}
        onChange={(e) => set({ fontFamily: e.target.value }, 'Font')}
        className="h-7 w-32 rounded-md border border-border bg-bg px-1.5 text-[12px]"
        style={{ fontFamily: n.fontFamily }}
        title="Font"
      >
        {!FONTS.some((f) => f.family === n.fontFamily) && <option value={n.fontFamily}>{n.fontFamily}</option>}
        {s.doc.fonts.map((f) => (
          <option key={f.family} value={f.family}>
            {f.family}
          </option>
        ))}
        {FONTS.map((f) => (
          <option key={f.family} value={f.family}>
            {f.family}
          </option>
        ))}
      </select>
      <input
        type="number"
        className="h-7 w-14 rounded-md border border-border bg-bg px-1.5 text-[12px]"
        value={Math.round(n.fontSize)}
        min={4}
        onChange={(e) => Number(e.target.value) > 0 && set({ fontSize: Number(e.target.value) }, 'Font size', 'size')}
        title="Font size"
      />
      <ColorSwatch value={toHex6(n.fill.type === 'solid' ? n.fill.color : '#000000')} onChange={(c) => set({ fill: { type: 'solid', color: c } }, 'Text colour', 'color')} title="Text colour" className="size-6" />
      <IconBtn title="Bold" active={n.fontWeight >= 700} onClick={() => set({ fontWeight: n.fontWeight >= 700 ? 400 : 700 }, 'Bold')}>
        <Bold />
      </IconBtn>
      <IconBtn title="Italic" active={n.italic} onClick={() => set({ italic: !n.italic }, 'Italic')}>
        <Italic />
      </IconBtn>
      <IconBtn title="Align" onClick={() => set({ align: n.align === 'left' ? 'center' : n.align === 'center' ? 'right' : 'left' }, 'Text align')}>
        {n.align === 'left' ? <AlignLeft /> : n.align === 'right' ? <AlignRight /> : <AlignCenter />}
      </IconBtn>
      <Divider />
    </>
  );
}
