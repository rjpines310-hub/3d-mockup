import { useEffect, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  Layers,
  Link2,
  Link2Off,
  Plus,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  Underline,
  Strikethrough,
  Bold,
  Italic,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Upload,
} from 'lucide-react';
import {
  ADJUSTMENT_RANGES,
  BLEND_MODES,
  CUSTOM_SHAPES,
  EFFECT_LABELS,
  NEUTRAL_ADJUSTMENTS,
  SIZE_PRESETS,
  findNode,
  hasAdjustments,
  scaleContent,
  topLevelSelection,
  type Adjustments,
  type DesignNode,
  type Effect,
  type EffectType,
  type ImageNode,
  type Paint,
  type PathNode,
  type ShapeMask,
  type ShapeNode,
  type TextNode,
} from '@loomcad/canvas-engine';
import { Button, Select, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { cn } from '@/lib/utils';
import { currentPage, useDesigner } from '../store';
import { runCommand, isEnabled } from '../commands';
import { ColorField, IconBtn, NumberField, PaintField, PanelSection, Segmented, SliderRow } from './controls';
import { LayersPanel } from './LayersPanel';
import { FONTS, ensureFont } from '../fonts';
import { FILTER_PRESETS } from '../render/filters';
import { importFont, storeImage, IMAGE_TYPES } from '../io';
import {
  contentAwareFill,
  deleteSelectedPixels,
  fillSelectedPixels,
  invertPixelSelection,
  layerFromSelection,
  maskFromSelection,
  removeBackground,
  revertOriginal,
  selectAllPixels,
} from '../raster';
import { newId, type AssetMeta } from '@loomcad/canvas-engine';
import { putAsset } from '../db';
import { canvasToBlob } from '../io';

export function RightPanel() {
  const [tab, setTab] = useState('design');
  useEffect(() => {
    const h = (e: Event) => {
      setTab('design');
      const id = (e as CustomEvent<string>).detail;
      requestAnimationFrame(() => document.getElementById(`panel-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    };
    window.addEventListener('designer:focus-panel', h);
    return () => window.removeEventListener('designer:focus-panel', h);
  }, []);
  return (
    <aside className="flex w-[292px] shrink-0 flex-col border-l border-border bg-panel" data-testid="right-panel">
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="design">
            <SlidersHorizontal /> Design
          </TabsTrigger>
          <TabsTrigger value="layers" data-testid="tab-layers">
            <Layers /> Layers
          </TabsTrigger>
        </TabsList>
        <TabsContent value="design">
          <DesignTab />
        </TabsContent>
        <TabsContent value="layers" className="flex flex-col">
          <LayersPanel />
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function DesignTab() {
  const page = useDesigner((s) => currentPage(s));
  const selection = useDesigner((s) => s.selection);
  const pixelSel = useDesigner((s) => s.pixelSelection);
  const ids = topLevelSelection(page.nodes, selection);
  const nodes = ids.map((id) => findNode(page.nodes, id)).filter((n): n is DesignNode => !!n);
  if (!nodes.length) return <PageSettings />;
  const one = nodes.length === 1 ? nodes[0]! : null;
  return (
    <div data-testid="design-tab">
      <div className="flex items-center justify-between px-3 pt-2.5 text-[12px]">
        <span className="font-medium">{one ? one.name : `${nodes.length} layers`}</span>
        <span className="text-[11px] capitalize text-faint">{one ? (one.type === 'shape' ? one.shape : one.type) : 'multiple'}</span>
      </div>
      {pixelSel && <PixelSelectionSection />}
      <TransformSection nodes={nodes} />
      <AlignSection count={nodes.length} />
      {one?.type === 'text' && <TypographySection n={one} />}
      {one && (one.type === 'shape' || one.type === 'path') && <FillStrokeSection n={one} />}
      {one?.type === 'image' && <ImageSection n={one} />}
      <LayerSection nodes={nodes} />
      {one && <AdjustSection n={one} />}
      {one && <EffectsSection n={one} />}
    </div>
  );
}

// ───────────────────────────── page ─────────────────────────────

function PageSettings() {
  const s = useDesigner();
  const page = currentPage(s);
  const bgFile = useRef<HTMLInputElement>(null);
  const update = (patch: Partial<typeof page>, label: string, merge?: string) => s.updatePage(page.id, patch, label, merge);
  const bgPaint: Paint = page.background.paint ?? (page.background.color ? { type: 'solid', color: page.background.color } : { type: 'none' });
  return (
    <div data-testid="page-settings">
      <PanelSection title="Canvas">
        <Select
          value=""
          onChange={(e) => {
            const p = SIZE_PRESETS[Number(e.target.value)];
            if (p) update({ width: p.width, height: p.height }, `Resize to ${p.label}`);
            s.requestFit();
          }}
        >
          <option value="">Size presets…</option>
          {SIZE_PRESETS.map((p, i) => (
            <option key={p.label} value={i}>
              {p.group} · {p.label} ({p.width}×{p.height})
            </option>
          ))}
        </Select>
        <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
          <NumberField label="W" value={page.width} min={16} max={16000} onChange={(v) => update({ width: Math.round(v) }, 'Canvas width', 'cw')} suffix="px" />
          <NumberField label="H" value={page.height} min={16} max={16000} onChange={(v) => update({ height: Math.round(v) }, 'Canvas height', 'ch')} suffix="px" />
          <IconBtn title="Swap orientation" onClick={() => update({ width: page.height, height: page.width }, 'Rotate canvas')}>
            <RotateCw />
          </IconBtn>
        </div>
        <p className="text-[11px] text-faint">Print at 150 dpi: 1 cm ≈ 59 px.</p>
      </PanelSection>
      <PanelSection title="Background">
        <PaintField
          value={bgPaint}
          onChange={(p, merge) =>
            update({ background: { ...page.background, color: p.type === 'solid' ? p.color : p.type === 'none' ? null : page.background.color ?? '#ffffff', paint: p.type === 'linear' || p.type === 'radial' ? p : null } }, 'Background', merge ? 'bg' : undefined)
          }
        />
        <div className="flex flex-wrap gap-1.5">
          {['#ffffff', '#111318', '#f3e9d6', '#7c3aed', '#2d6cdf', '#e4572e', '#4fd1a5', '#ffd166'].map((c) => (
            <button key={c} className="size-6 rounded-md border border-border-strong" style={{ background: c }} title={c} onClick={() => update({ background: { ...page.background, color: c, paint: null } }, 'Background colour')} />
          ))}
        </div>
        <div className="flex gap-1.5">
          <Button size="sm" variant="secondary" className="flex-1" onClick={() => bgFile.current?.click()}>
            <Upload /> {page.background.assetId ? 'Replace image' : 'Background image'}
          </Button>
          {page.background.assetId && (
            <Button size="sm" variant="ghost" onClick={() => update({ background: { ...page.background, assetId: null } }, 'Remove background image')}>
              <Trash2 />
            </Button>
          )}
        </div>
        {page.background.assetId && (
          <Segmented value={page.background.fit ?? 'cover'} options={[{ value: 'cover', label: 'Fill' }, { value: 'contain', label: 'Fit' }, { value: 'stretch', label: 'Stretch' }]} onChange={(fit) => update({ background: { ...page.background, fit } }, 'Background fit')} />
        )}
        <input
          ref={bgFile}
          type="file"
          accept={IMAGE_TYPES.join(',')}
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const a = await storeImage(f, f.name);
            update({ background: { ...page.background, assetId: a.id, fit: page.background.fit ?? 'cover' } }, 'Background image');
          }}
        />
      </PanelSection>
      <PanelSection title="Grid & guides">
        <label className="flex items-center justify-between text-[12px]">
          Show grid <input type="checkbox" checked={s.settings.grid} onChange={(e) => s.setSettings({ grid: e.target.checked })} />
        </label>
        <NumberField label="#" value={s.settings.gridSize} min={2} max={500} onChange={(v) => s.setSettings({ gridSize: Math.round(v) })} suffix="px" title="Grid size" />
        <label className="flex items-center justify-between text-[12px]">
          Snap to grid <input type="checkbox" checked={s.settings.snapGrid} onChange={(e) => s.setSettings({ snapGrid: e.target.checked })} />
        </label>
        <label className="flex items-center justify-between text-[12px]">
          Snap to objects <input type="checkbox" checked={s.settings.snapObjects} onChange={(e) => s.setSettings({ snapObjects: e.target.checked })} />
        </label>
        <p className="text-[11px] text-faint">Drag from a ruler to add a guide; drag it back to remove.</p>
      </PanelSection>
    </div>
  );
}

// ───────────────────────────── transform / align ─────────────────────────────

function TransformSection({ nodes }: { nodes: DesignNode[] }) {
  const s = useDesigner();
  const one = nodes.length === 1 ? nodes[0]! : null;
  const ids = nodes.map((n) => n.id);
  if (!one) {
    return (
      <PanelSection title="Transform">
        <div className="flex gap-1">
          <IconBtn title="Flip horizontal" onClick={() => runCommand('flip-h')}>
            <FlipHorizontal2 />
          </IconBtn>
          <IconBtn title="Flip vertical" onClick={() => runCommand('flip-v')}>
            <FlipVertical2 />
          </IconBtn>
          <IconBtn title="Rotate 90° left" onClick={() => runCommand('rotate-ccw')}>
            <RotateCcw />
          </IconBtn>
          <IconBtn title="Rotate 90° right" onClick={() => runCommand('rotate-cw')}>
            <RotateCw />
          </IconBtn>
        </div>
      </PanelSection>
    );
  }
  const set = (patch: Partial<DesignNode>, label: string, key: string) => s.setProps(ids, patch, label, key);
  const setSize = (w: number, h: number) => {
    const keep = one.lockAspect || one.type === 'group';
    let W = Math.max(1, w), H = Math.max(1, h);
    if (keep) {
      if (w !== one.width) H = (W * one.height) / one.width;
      else W = (H * one.width) / one.height;
    }
    // Resize about the centre keeps rotated boxes in place.
    const cx = one.x + one.width / 2, cy = one.y + one.height / 2;
    if (one.type === 'group' || (one.type === 'text' && keep)) {
      s.setProps(ids, (n) => {
        const sc = scaleContent(n, W / n.width);
        return { ...sc, x: cx - sc.width / 2, y: cy - sc.height / 2 };
      }, 'Resize', 'size');
      return;
    }
    set({ width: W, height: H, x: cx - W / 2, y: cy - H / 2 }, 'Resize', 'size');
  };
  return (
    <PanelSection title="Position & size">
      <div className="grid grid-cols-2 gap-1.5">
        <NumberField label="X" value={one.x} onChange={(v) => set({ x: v }, 'Move', 'x')} />
        <NumberField label="Y" value={one.y} onChange={(v) => set({ y: v }, 'Move', 'y')} />
      </div>
      <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
        <NumberField label="W" value={one.width} min={1} onChange={(v) => setSize(v, one.height)} />
        <NumberField label="H" value={one.height} min={1} onChange={(v) => setSize(one.width, v)} />
        <IconBtn title={one.lockAspect ? 'Unlock proportions' : 'Lock proportions'} active={!!one.lockAspect} onClick={() => set({ lockAspect: !one.lockAspect }, 'Lock proportions', 'aspect')}>
          {one.lockAspect ? <Link2 /> : <Link2Off />}
        </IconBtn>
      </div>
      <div className="flex items-center gap-1">
        <NumberField label="∠" value={one.rotation} step={1} onChange={(v) => set({ rotation: ((((v + 180) % 360) + 360) % 360) - 180 }, 'Rotate', 'rot')} suffix="°" className="w-24" />
        <div className="ml-auto flex">
          <IconBtn title="Rotate 90° left" onClick={() => runCommand('rotate-ccw')}>
            <RotateCcw />
          </IconBtn>
          <IconBtn title="Rotate 90° right" onClick={() => runCommand('rotate-cw')}>
            <RotateCw />
          </IconBtn>
          <IconBtn title="Flip horizontal (Shift+H)" testId="flip-h" onClick={() => runCommand('flip-h')}>
            <FlipHorizontal2 />
          </IconBtn>
          <IconBtn title="Flip vertical (Shift+V)" onClick={() => runCommand('flip-v')}>
            <FlipVertical2 />
          </IconBtn>
        </div>
      </div>
    </PanelSection>
  );
}

function AlignSection({ count }: { count: number }) {
  const s = useDesigner();
  const btn = (id: string, icon: React.ReactNode, title: string) => (
    <IconBtn title={title} testId={id} disabled={!isEnabled(id, s)} onClick={() => runCommand(id)}>
      {icon}
    </IconBtn>
  );
  return (
    <PanelSection title={count > 1 ? 'Align & arrange' : 'Align to page & arrange'}>
      <div className="flex flex-wrap gap-0.5">
        {btn('align-left', <AlignStartVertical />, 'Align left')}
        {btn('align-hcenter', <AlignCenterVertical />, 'Align centre')}
        {btn('align-right', <AlignEndVertical />, 'Align right')}
        {btn('align-top', <AlignStartHorizontal />, 'Align top')}
        {btn('align-vcenter', <AlignCenterHorizontal />, 'Align middle')}
        {btn('align-bottom', <AlignEndHorizontal />, 'Align bottom')}
        {btn('dist-h', <AlignHorizontalDistributeCenter />, 'Distribute horizontally (3+)')}
        {btn('dist-v', <AlignVerticalDistributeCenter />, 'Distribute vertically (3+)')}
      </div>
      <div className="flex gap-0.5">
        {btn('front', <ArrowUpToLine />, 'Bring to front')}
        {btn('forward', <ChevronUp />, 'Bring forward')}
        {btn('backward', <ChevronDown />, 'Send backward')}
        {btn('back', <ArrowDownToLine />, 'Send to back')}
      </div>
    </PanelSection>
  );
}

// ───────────────────────────── typography ─────────────────────────────

function TypographySection({ n }: { n: TextNode }) {
  const s = useDesigner();
  const fontFile = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<TextNode>, label: string, key?: string) => s.setProps([n.id], patch as Partial<DesignNode>, label, key);
  useEffect(() => {
    void ensureFont(n.fontFamily, n.fontWeight, n.italic).then(() => useDesigner.getState().refitAllText());
  }, [n.fontFamily, n.fontWeight, n.italic]);
  return (
    <PanelSection title="Typography">
      <div id="panel-text" className="flex gap-1.5">
        <Select value={n.fontFamily} onChange={(e) => set({ fontFamily: e.target.value }, 'Font')} style={{ fontFamily: n.fontFamily }} data-testid="font-family">
          {s.doc.fonts.length > 0 && (
            <optgroup label="Uploaded">
              {s.doc.fonts.map((f) => (
                <option key={f.family} value={f.family}>
                  {f.family}
                </option>
              ))}
            </optgroup>
          )}
          {(['Sans', 'Serif', 'Display', 'Script', 'Mono'] as const).map((cat) => (
            <optgroup key={cat} label={cat}>
              {FONTS.filter((f) => f.category === cat).map((f) => (
                <option key={f.family} value={f.family}>
                  {f.family}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        <IconBtn title="Upload a font (TTF, OTF, WOFF)" onClick={() => fontFile.current?.click()}>
          <Upload />
        </IconBtn>
        <input
          ref={fontFile}
          type="file"
          accept=".ttf,.otf,.woff,.woff2"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const family = await importFont(f);
              set({ fontFamily: family }, 'Font');
            } catch (err) {
              s.notify(`Font: ${(err as Error).message}`, 'error');
            }
          }}
        />
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Select value={n.fontWeight} onChange={(e) => set({ fontWeight: Number(e.target.value) }, 'Weight')}>
          {[300, 400, 500, 600, 700, 800, 900].map((w) => (
            <option key={w} value={w}>
              {({ 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' } as Record<number, string>)[w]}
            </option>
          ))}
        </Select>
        <NumberField label="T" value={n.fontSize} min={2} max={2000} onChange={(v) => set({ fontSize: v }, 'Font size', 'fs')} suffix="px" title="Font size" />
      </div>
      <div className="flex items-center gap-0.5">
        <IconBtn title="Bold" active={n.fontWeight >= 700} onClick={() => set({ fontWeight: n.fontWeight >= 700 ? 400 : 700 }, 'Bold')}>
          <Bold />
        </IconBtn>
        <IconBtn title="Italic" active={n.italic} onClick={() => set({ italic: !n.italic }, 'Italic')}>
          <Italic />
        </IconBtn>
        <IconBtn title="Underline" active={n.underline} onClick={() => set({ underline: !n.underline }, 'Underline')}>
          <Underline />
        </IconBtn>
        <IconBtn title="Strikethrough" active={n.strike} onClick={() => set({ strike: !n.strike }, 'Strikethrough')}>
          <Strikethrough />
        </IconBtn>
        <div className="mx-1 h-5 w-px bg-border" />
        {(['left', 'center', 'right', 'justify'] as const).map((a) => (
          <IconBtn key={a} title={`Align ${a}`} active={n.align === a} onClick={() => set({ align: a }, 'Text align')}>
            {a === 'left' ? <AlignLeft /> : a === 'center' ? <AlignCenter /> : a === 'right' ? <AlignRight /> : <AlignJustify />}
          </IconBtn>
        ))}
      </div>
      <Segmented
        value={n.textTransform}
        options={[
          { value: 'none', label: 'Aa', title: 'As typed' },
          { value: 'uppercase', label: 'AA', title: 'Uppercase' },
          { value: 'lowercase', label: 'aa', title: 'Lowercase' },
          { value: 'capitalize', label: 'Ab', title: 'Capitalise words' },
        ]}
        onChange={(t) => set({ textTransform: t }, 'Text case')}
      />
      <SliderRow label="Spacing" value={n.letterSpacing} min={-20} max={100} step={0.5} onChange={(v) => set({ letterSpacing: v }, 'Letter spacing', 'ls')} suffix="px" />
      <SliderRow label="Line height" value={n.lineHeight} min={0.6} max={3} step={0.05} onChange={(v) => set({ lineHeight: v }, 'Line height', 'lh')} />
      <SliderRow label="Curve" value={n.curve} min={-100} max={100} onChange={(v) => set({ curve: Math.round(v) }, 'Curve text', 'curve')} title="Bend text into an arch (+) or smile (−)" />
      <label className="flex items-center justify-between text-[12px]">
        Vertical text <input type="checkbox" checked={n.vertical} onChange={(e) => set({ vertical: e.target.checked, curve: 0 }, 'Vertical text')} />
      </label>
      <div className="text-[11px] font-medium uppercase tracking-wide text-faint">Colour</div>
      <PaintField value={n.fill} allowNone={false} onChange={(p, m) => set({ fill: p }, 'Text colour', m ? 'fill' : undefined)} />
      <ToggleRow label="Stroke" on={!!n.stroke} onToggle={(on) => set({ stroke: on ? { color: '#ffffff', width: Math.max(1, n.fontSize / 20) } : null }, 'Text stroke')}>
        {n.stroke && (
          <div className="grid grid-cols-[1fr_90px] gap-1.5">
            <ColorField value={n.stroke.color} onChange={(c) => set({ stroke: { ...n.stroke!, color: c } }, 'Stroke colour', 'stc')} />
            <NumberField label="W" value={n.stroke.width} min={0} max={200} step={0.5} onChange={(v) => set({ stroke: { ...n.stroke!, width: v } }, 'Stroke width', 'stw')} />
          </div>
        )}
      </ToggleRow>
      <ToggleRow label="Background" on={!!n.background} onToggle={(on) => set({ background: on ? { color: '#ffd166', opacity: 1, padding: n.fontSize * 0.25, radius: n.fontSize * 0.15 } : null }, 'Text background')}>
        {n.background && (
          <>
            <ColorField value={n.background.color} onChange={(c) => set({ background: { ...n.background!, color: c } }, 'Background', 'tbg')} />
            <SliderRow label="Padding" value={n.background.padding} min={0} max={200} onChange={(v) => set({ background: { ...n.background!, padding: v } }, 'Background padding', 'tbp')} />
            <SliderRow label="Radius" value={n.background.radius} min={0} max={200} onChange={(v) => set({ background: { ...n.background!, radius: v } }, 'Background radius', 'tbr')} />
            <SliderRow label="Opacity" value={Math.round(n.background.opacity * 100)} min={0} max={100} onChange={(v) => set({ background: { ...n.background!, opacity: v / 100 } }, 'Background opacity', 'tbo')} suffix="%" />
          </>
        )}
      </ToggleRow>
    </PanelSection>
  );
}

function ToggleRow({ label, on, onToggle, children }: { label: string; on: boolean; onToggle(on: boolean): void; children?: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="flex items-center justify-between text-[12px]">
        {label} <input type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
      </label>
      {on && children}
    </div>
  );
}

// ───────────────────────────── shapes ─────────────────────────────

function FillStrokeSection({ n }: { n: ShapeNode | PathNode }) {
  const s = useDesigner();
  const set = (patch: Partial<Omit<ShapeNode, 'type'>> & Partial<Omit<PathNode, 'type'>>, label: string, key?: string) => s.setProps([n.id], patch as Partial<DesignNode>, label, key);
  const lineLike = n.type === 'shape' ? n.shape === 'line' || n.shape === 'arrow' : !n.closed;
  return (
    <PanelSection title={lineLike ? 'Line' : 'Fill & stroke'}>
      {!lineLike && <PaintField value={n.fill} onChange={(p, m) => set({ fill: p }, 'Fill', m ? 'fill' : undefined)} />}
      <ToggleRow label="Stroke" on={!!n.stroke} onToggle={(on) => set({ stroke: on ? { color: '#111318', width: 4, dash: 'solid', cap: 'round', join: 'round' } : null }, 'Stroke')}>
        {n.stroke && (
          <>
            <div className="grid grid-cols-[1fr_90px] gap-1.5">
              <ColorField value={n.stroke.color} onChange={(c) => set({ stroke: { ...n.stroke!, color: c } }, 'Stroke colour', 'stc')} />
              <NumberField label="W" value={n.stroke.width} min={0} max={500} step={0.5} onChange={(v) => set({ stroke: { ...n.stroke!, width: v } }, 'Stroke width', 'stw')} />
            </div>
            <Segmented value={n.stroke.dash} options={[{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }]} onChange={(dash) => set({ stroke: { ...n.stroke!, dash } }, 'Stroke style')} />
          </>
        )}
      </ToggleRow>
      {n.type === 'shape' && ['rect', 'triangle', 'polygon', 'star'].includes(n.shape) && (
        <SliderRow label="Radius" value={n.cornerRadius} min={0} max={Math.round(Math.min(n.width, n.height) / 2)} onChange={(v) => set({ cornerRadius: v }, 'Corner radius', 'cr')} suffix="px" />
      )}
      {n.type === 'shape' && (n.shape === 'polygon' || n.shape === 'star') && <SliderRow label={n.shape === 'star' ? 'Points' : 'Sides'} value={n.sides} min={3} max={24} onChange={(v) => set({ sides: Math.round(v) }, 'Sides', 'sides')} />}
      {n.type === 'shape' && n.shape === 'star' && <SliderRow label="Inner" value={Math.round(n.innerRatio * 100)} min={5} max={95} onChange={(v) => set({ innerRatio: v / 100 }, 'Star depth', 'inner')} suffix="%" />}
    </PanelSection>
  );
}

// ───────────────────────────── image ─────────────────────────────

const MASKS: { id: string; label: string; mask: ShapeMask | null }[] = [
  { id: 'none', label: 'None', mask: null },
  { id: 'ellipse', label: 'Circle', mask: { shape: 'ellipse' } },
  { id: 'rounded', label: 'Rounded', mask: { shape: 'rect', cornerRadius: 60 } },
  { id: 'triangle', label: 'Triangle', mask: { shape: 'triangle' } },
  { id: 'hexagon', label: 'Hexagon', mask: { shape: 'polygon', sides: 6 } },
  { id: 'star', label: 'Star', mask: { shape: 'star', sides: 5, innerRatio: 0.5 } },
  ...CUSTOM_SHAPES.filter((c) => ['heart', 'shield', 'badge', 'drop', 'cloud', 'bubble'].includes(c.id)).map((c) => ({ id: c.id, label: c.label, mask: { shape: 'custom' as const, customPath: c.path } })),
];

function ImageSection({ n }: { n: ImageNode }) {
  const s = useDesigner();
  const replace = useRef<HTMLInputElement>(null);
  const [tol, setTol] = useState(40);
  const maskId = !n.shapeMask ? 'none' : MASKS.find((m) => m.mask && m.mask.shape === n.shapeMask!.shape && (m.mask.customPath ?? '') === (n.shapeMask!.customPath ?? '') && (m.mask.sides ?? 0) === (n.shapeMask!.sides ?? 0))?.id ?? 'none';
  return (
    <PanelSection title="Image">
      <div className="grid grid-cols-2 gap-1.5">
        <Button size="sm" variant="secondary" onClick={() => s.setCrop(n.id)}>
          Crop
        </Button>
        <Button size="sm" variant="secondary" onClick={() => replace.current?.click()}>
          Replace
        </Button>
        <Button size="sm" variant="secondary" disabled={!isEnabled('perspective', s)} onClick={() => runCommand('perspective')} title="Drag the four corners, then Apply">
          Perspective
        </Button>
        <Button size="sm" variant="secondary" disabled={!n.originalAssetId} onClick={() => revertOriginal(n.id)} title="Undo all pixel edits">
          Revert original
        </Button>
      </div>
      <input
        ref={replace}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const a = await storeImage(f, f.name);
          // Keep the box width; fit the height to the new image.
          s.setProps([n.id], { assetId: a.id, originalAssetId: null, crop: null, height: (n.width * a.height) / a.width } as Partial<DesignNode>, 'Replace image');
        }}
      />
      <div className="rounded-md border border-border p-2">
        <div className="mb-1.5 text-[11.5px] font-medium">Background removal</div>
        <SliderRow label="Tolerance" value={tol} min={4} max={120} onChange={setTol} title="How different from the backdrop a pixel must be to stay" />
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <Button size="xs" onClick={() => void removeBackground(tol)} data-testid="remove-bg">
            Remove background
          </Button>
          <Button size="xs" variant="secondary" onClick={() => void removeBackground(tol, true)} title="Select the subject (everything that isn't backdrop)">
            Select subject
          </Button>
        </div>
        <p className="mt-1.5 text-[10.5px] leading-snug text-faint" title="AI segmentation (hair, complex scenes) needs a model service, which is not connected.">
          Works on plain or studio backdrops.
        </p>
      </div>
      <div>
        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-faint">Shape mask</div>
        <div className="grid grid-cols-4 gap-1">
          {MASKS.map((m) => (
            <button key={m.id} onClick={() => s.setProps([n.id], { shapeMask: m.mask } as Partial<DesignNode>, 'Shape mask')} className={cn('rounded border border-border px-1 py-1 text-[10.5px] text-muted hover:text-fg', maskId === m.id && 'border-accent text-accent')}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      {!n.shapeMask && <SliderRow label="Corners" value={n.cornerRadius ?? 0} min={0} max={Math.round(Math.min(n.width, n.height) / 2)} onChange={(v) => s.setProps([n.id], { cornerRadius: v } as Partial<DesignNode>, 'Corner radius', 'icr')} />}
    </PanelSection>
  );
}

// ───────────────────────────── layer / mask ─────────────────────────────

function LayerSection({ nodes }: { nodes: DesignNode[] }) {
  const s = useDesigner();
  const ids = nodes.map((n) => n.id);
  const one = nodes.length === 1 ? nodes[0]! : null;
  const editMask = useDesigner((st) => st.editMask);
  const addWhiteMask = async () => {
    if (!one) return;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.min(2048, Math.round(one.width)));
    c.height = Math.max(1, Math.min(2048, Math.round(one.height)));
    const g = c.getContext('2d')!;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    const meta: AssetMeta = { id: newId('ast'), name: 'Layer mask', mime: 'image/png', width: c.width, height: c.height, kind: 'image' };
    await putAsset(await canvasToBlob(c), meta);
    s.addAsset(meta);
    s.setProps([one.id], { layerMask: { assetId: meta.id, enabled: true, inverted: false } }, 'Add layer mask');
  };
  return (
    <PanelSection title="Layer">
      <div id="panel-layer" />
      <SliderRow label="Transparency" value={Math.round((one?.opacity ?? 1) * 100)} min={0} max={100} onChange={(v) => s.setProps(ids, { opacity: v / 100 }, 'Transparency', 'opacity')} suffix="%" />
      <div className="grid grid-cols-[78px_1fr] items-center gap-2">
        <span className="text-[11.5px] text-muted">Blend</span>
        <Select value={one?.blendMode ?? 'normal'} onChange={(e) => s.setProps(ids, { blendMode: e.target.value as DesignNode['blendMode'] }, 'Blend mode')} className="h-7 capitalize" data-testid="blend-mode">
          {BLEND_MODES.map((b) => (
            <option key={b} value={b}>
              {b.replace('-', ' ')}
            </option>
          ))}
        </Select>
      </div>
      {one && (
        <>
          <label className="flex items-center justify-between text-[12px]" title="Show this layer only inside the layer below (clipping mask)">
            Clip to layer below <input type="checkbox" checked={!!one.clipToBelow} onChange={(e) => s.setProps(ids, { clipToBelow: e.target.checked }, 'Clipping mask')} />
          </label>
          {one.layerMask ? (
            <div className="space-y-1.5 rounded-md border border-border p-2">
              <div className="flex items-center justify-between text-[11.5px] font-medium">
                Layer mask
                <IconBtn title="Delete mask" onClick={() => s.setProps(ids, { layerMask: null }, 'Delete mask')}>
                  <Trash2 />
                </IconBtn>
              </div>
              <label className="flex items-center justify-between text-[12px]">
                Enabled <input type="checkbox" checked={one.layerMask.enabled} onChange={(e) => s.setProps(ids, { layerMask: { ...one.layerMask!, enabled: e.target.checked } }, 'Mask on/off')} />
              </label>
              <label className="flex items-center justify-between text-[12px]">
                Inverted <input type="checkbox" checked={!!one.layerMask.inverted} onChange={(e) => s.setProps(ids, { layerMask: { ...one.layerMask!, inverted: e.target.checked } }, 'Invert mask')} />
              </label>
              {one.type === 'image' && (
                <Button
                  size="xs"
                  variant={editMask ? 'default' : 'secondary'}
                  className="w-full"
                  onClick={() => {
                    s.setEditMask(!editMask);
                    if (!editMask) {
                      s.setTool('brush');
                      s.setColors({ fg: '#000000', bg: '#ffffff' });
                    }
                  }}
                  title="Brush black to hide, white to reveal"
                >
                  {editMask ? 'Stop painting mask' : 'Paint mask'}
                </Button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="xs" variant="secondary" onClick={() => void addWhiteMask()} disabled={one.type !== 'image'} title={one.type === 'image' ? 'Add a mask you can paint' : 'Rasterize first to paint a mask'}>
                Add mask
              </Button>
              <Button size="xs" variant="secondary" onClick={() => void maskFromSelection()} disabled={!s.pixelSelection} title="Mask from the pixel selection">
                Mask from selection
              </Button>
            </div>
          )}
        </>
      )}
    </PanelSection>
  );
}

function PixelSelectionSection() {
  return (
    <PanelSection title="Pixel selection">
      <div className="grid grid-cols-2 gap-1.5" data-testid="pixel-actions">
        <Button size="xs" variant="secondary" onClick={() => void deleteSelectedPixels()}>
          Delete
        </Button>
        <Button size="xs" variant="secondary" onClick={() => void fillSelectedPixels()}>
          Fill colour
        </Button>
        <Button size="xs" onClick={() => void contentAwareFill()} title="Fill the selection from its surroundings" data-testid="content-aware">
          Content-aware fill
        </Button>
        <Button size="xs" variant="secondary" onClick={() => invertPixelSelection()}>
          Invert
        </Button>
        <Button size="xs" variant="secondary" onClick={() => void layerFromSelection(false)}>
          Copy to layer
        </Button>
        <Button size="xs" variant="secondary" onClick={() => void layerFromSelection(true)}>
          Cut to layer
        </Button>
        <Button size="xs" variant="secondary" onClick={() => void maskFromSelection()}>
          Layer mask
        </Button>
        <Button size="xs" variant="secondary" onClick={() => selectAllPixels()}>
          Select all
        </Button>
        <Button size="xs" variant="ghost" className="col-span-2" onClick={() => useDesigner.getState().setPixelSelection(null)}>
          Deselect (Esc)
        </Button>
      </div>
    </PanelSection>
  );
}

// ───────────────────────────── adjustments / filters ─────────────────────────────

const ADJ_LABELS: Record<keyof Adjustments, string> = {
  brightness: 'Brightness',
  contrast: 'Contrast',
  saturation: 'Saturation',
  hue: 'Hue',
  exposure: 'Exposure',
  temperature: 'Temperature',
  tint: 'Tint',
  highlights: 'Highlights',
  shadows: 'Shadows',
  grayscale: 'Grayscale',
  blur: 'Gaussian blur',
  motionBlur: 'Motion blur',
  sharpen: 'Sharpen',
  vignette: 'Vignette',
};

function AdjustSection({ n }: { n: DesignNode }) {
  const s = useDesigner();
  const a = { ...NEUTRAL_ADJUSTMENTS, ...n.adjustments };
  return (
    <PanelSection
      title="Adjust & filters"
      defaultOpen={n.type === 'image'}
      actions={
        hasAdjustments(n.adjustments) ? (
          <button className="text-[11px] text-accent hover:underline" onClick={() => s.setAdjustments([n.id], undefined, 'Reset adjustments')}>
            Reset
          </button>
        ) : undefined
      }
    >
      <div id="panel-adjust" className="grid grid-cols-5 gap-1">
        {FILTER_PRESETS.map((f) => (
          <button key={f.id} onClick={() => s.setAdjustments([n.id], f.adjustments, `Filter: ${f.label}`)} className="rounded border border-border px-0.5 py-1 text-[10px] text-muted hover:border-accent/60 hover:text-fg" title={f.label}>
            {f.label}
          </button>
        ))}
      </div>
      {(Object.keys(ADJ_LABELS) as (keyof Adjustments)[]).map((k) => {
        const [min, max, step] = ADJUSTMENT_RANGES[k];
        return <SliderRow key={k} label={ADJ_LABELS[k]} value={a[k]} min={min} max={max} step={step} onChange={(v) => s.setAdjustment([n.id], k, v)} />;
      })}
    </PanelSection>
  );
}

// ───────────────────────────── effects ─────────────────────────────

const EFFECT_ORDER: EffectType[] = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'stroke', 'colorOverlay', 'gradientOverlay', 'duotone', 'noise', 'feather'];

function EffectsSection({ n }: { n: DesignNode }) {
  const s = useDesigner();
  const [adding, setAdding] = useState(false);
  return (
    <PanelSection
      title="Effects"
      actions={
        <div className="relative">
          <IconBtn title="Add effect" testId="add-effect" onClick={() => setAdding(!adding)}>
            <Plus />
          </IconBtn>
          {adding && (
            <div className="absolute right-0 top-8 z-30 w-44 rounded-lg border border-border-strong bg-panel p-1 shadow-xl" onMouseLeave={() => setAdding(false)}>
              {EFFECT_ORDER.map((t) => (
                <button
                  key={t}
                  data-testid={`add-${t}`}
                  className="block w-full rounded px-2 py-1.5 text-left text-[12px] hover:bg-elevated"
                  onClick={() => {
                    s.addEffect(n.id, t);
                    setAdding(false);
                  }}
                >
                  {EFFECT_LABELS[t]}
                </button>
              ))}
            </div>
          )}
        </div>
      }
    >
      <div id="panel-effects" />
      {!n.effects.length && <p className="text-[11.5px] text-faint">Shadow, glow, outline, overlays, duotone, noise, feather.</p>}
      {n.effects.map((e) => (
        <EffectEditor key={e.id} nodeId={n.id} e={e} />
      ))}
    </PanelSection>
  );
}

function EffectEditor({ nodeId, e }: { nodeId: string; e: Effect }) {
  const s = useDesigner();
  const [open, setOpen] = useState(true);
  const up = (patch: Partial<Effect>, key?: string) => s.updateEffect(nodeId, e.id, patch, key);
  const num = (label: string, key: string, min: number, max: number, step = 1, suffix?: string) => (
    <SliderRow label={label} value={(e as unknown as Record<string, number>)[key]!} min={min} max={max} step={step} onChange={(v) => up({ [key]: v } as Partial<Effect>, key)} suffix={suffix} />
  );
  const pct = (label: string, key: string) => (
    <SliderRow label={label} value={Math.round((e as unknown as Record<string, number>)[key]! * 100)} min={0} max={100} onChange={(v) => up({ [key]: v / 100 } as Partial<Effect>, key)} suffix="%" />
  );
  const color = (key: string) => <ColorField value={(e as unknown as Record<string, string>)[key]!} onChange={(c) => up({ [key]: c } as Partial<Effect>, key)} />;
  return (
    <div className="rounded-md border border-border" data-testid={`effect-${e.type}`}>
      <div className="flex items-center gap-1 px-2 py-1">
        <button className="flex-1 text-left text-[12px] font-medium" onClick={() => setOpen(!open)}>
          {EFFECT_LABELS[e.type]}
        </button>
        <IconBtn title={e.enabled ? 'Disable' : 'Enable'} onClick={() => up({ enabled: !e.enabled })} className="size-6">
          {e.enabled ? <Eye /> : <EyeOff />}
        </IconBtn>
        <IconBtn title="Remove effect" onClick={() => s.removeEffect(nodeId, e.id)} className="size-6">
          <Trash2 />
        </IconBtn>
      </div>
      {open && (
        <div className="space-y-1.5 border-t border-border p-2">
          {e.type === 'dropShadow' && (
            <>
              {color('color')}
              {pct('Opacity', 'opacity')}
              {num('Offset X', 'x', -100, 100)}
              {num('Offset Y', 'y', -100, 100)}
              {num('Blur', 'blur', 0, 100)}
              {num('Spread', 'spread', 0, 50)}
            </>
          )}
          {e.type === 'innerShadow' && (
            <>
              {color('color')}
              {pct('Opacity', 'opacity')}
              {num('Offset X', 'x', -50, 50)}
              {num('Offset Y', 'y', -50, 50)}
              {num('Blur', 'blur', 0, 60)}
            </>
          )}
          {(e.type === 'outerGlow' || e.type === 'innerGlow') && (
            <>
              {color('color')}
              {pct('Opacity', 'opacity')}
              {num('Size', 'blur', 0, 100)}
              {e.type === 'outerGlow' && num('Spread', 'spread', 0, 50)}
            </>
          )}
          {e.type === 'stroke' && (
            <>
              {color('color')}
              {pct('Opacity', 'opacity')}
              {num('Width', 'width', 0.5, 60, 0.5)}
            </>
          )}
          {e.type === 'colorOverlay' && (
            <>
              {color('color')}
              {pct('Opacity', 'opacity')}
            </>
          )}
          {e.type === 'gradientOverlay' && (
            <>
              <div className="grid grid-cols-2 gap-1.5">
                {color('from')}
                {color('to')}
              </div>
              {num('Angle', 'angle', 0, 360, 1, '°')}
              {pct('Opacity', 'opacity')}
            </>
          )}
          {e.type === 'duotone' && (
            <div className="grid grid-cols-2 gap-1.5">
              {color('dark')}
              {color('light')}
            </div>
          )}
          {e.type === 'noise' && (
            <>
              {num('Amount', 'amount', 0, 100)}
              {num('Grain', 'scale', 0.1, 2, 0.05)}
            </>
          )}
          {e.type === 'feather' && num('Radius', 'radius', 0, 100)}
        </div>
      )}
    </div>
  );
}

