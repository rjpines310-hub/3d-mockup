import { useMemo, useState } from 'react';
import { INSIDE_DEFAULT } from '../clothThickness';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  ChevronUp,
  Copy,
  Link2,
  Link2Off,
  Trash2,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import { SIZE_CODES, type DesignLayer, type FitProfile, type SizeCode, type TextLayer } from '@loomcad/shared-types';
import { definitionsByGroup, getSchema, validateMeasurements } from '@loomcad/measurement-engine';
import { PROPERTY_RANGES, resolveFabric } from '@loomcad/material-engine';
import { primaryZone } from '@loomcad/design-engine';
import { isBottomsTemplate } from '@loomcad/garment-engine';
import { Badge, Button, Input, Section, Select, Slider, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { cn } from '@/lib/utils';
import { selectedLayer, useStudio } from '../store';
import { ColorField, GARMENT_SWATCHES, NumberField } from './fields';
import { FONT_CHOICES, measureTextAspect } from '../rasters';
import { PrintMethodAdvisor } from './guidance';

export function RightSidebar() {
  const sel = useStudio(selectedLayer);
  const [open, setOpenState] = useState(() => {
    try {
      return localStorage.getItem('loomcad.rightOpen') !== '0';
    } catch {
      return true;
    }
  });
  const setOpen = (o: boolean) => {
    setOpenState(o);
    try {
      localStorage.setItem('loomcad.rightOpen', o ? '1' : '0');
    } catch {
      /* storage unavailable */
    }
  };
  if (!open)
    return (
      <button
        className="flex w-8 shrink-0 flex-col items-center gap-2 border-l border-border bg-panel py-3 text-[11px] text-muted hover:text-fg"
        onClick={() => setOpen(true)}
        title="Show properties"
        data-testid="right-panel-show"
      >
        <ChevronLeft className="size-3.5" />
        <SlidersHorizontal className="size-3.5" />
        <span style={{ writingMode: 'vertical-rl' }}>Properties</span>
      </button>
    );
  return (
    <aside className="flex w-[300px] shrink-0 flex-col border-l border-border bg-panel">
      <Tabs defaultValue="properties" value={undefined} className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center border-b border-border">
          <TabsList className="min-w-0 flex-1 border-b-0">
            <TabsTrigger value="properties">Properties</TabsTrigger>
            <TabsTrigger value="measurements">Measurements</TabsTrigger>
            <TabsTrigger value="material">Material</TabsTrigger>
          </TabsList>
          <button className="mr-1 rounded p-1 text-muted hover:bg-border hover:text-fg" onClick={() => setOpen(false)} title="Hide panel" data-testid="right-panel-hide">
            <ChevronRight className="size-3.5" />
          </button>
        </div>
        <TabsContent value="properties">
          {sel ? <LayerProperties layer={sel} /> : <NoSelection />}
          <GarmentColour />
        </TabsContent>
        <TabsContent value="measurements">
          <SizePanel />
        </TabsContent>
        <TabsContent value="material">
          <MaterialPanel />
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function NoSelection() {
  return (
    <Section title="Selection">
      <p className="text-[12px] leading-relaxed text-muted">
        Nothing selected. Click artwork on the garment to select it, then drag to move, pull a corner to resize (Shift toggles proportional) or use the round knob to rotate (Shift snaps 15°).
      </p>
    </Section>
  );
}

function LayerProperties({ layer }: { layer: DesignLayer }) {
  const unit = useStudio((s) => s.doc.unit);
  const panels = useStudio((s) => s.build.panels);
  const zones = useStudio((s) => s.build.zones);
  const s = useStudio.getState();
  const t = layer.transform;
  const set = (patch: Partial<typeof t>) => s.setTransform(layer.id, patch);
  const zone = zones.find((z) => z.id === layer.zoneId);

  const setWidth = (w: number) => set(layer.lockAspect ? { width: w, height: (w * t.height) / t.width } : { width: w });
  const setHeight = (h: number) => set(layer.lockAspect ? { height: h, width: (h * t.width) / t.height } : { height: h });

  const moveToPanel = (panelId: string) => {
    const z = primaryZone(zones, panelId);
    if (!z) return;
    s.updateLayer(layer.id, { panelId, zoneId: z.id, transform: { ...t, x: z.anchor.x, y: z.anchor.y, width: Math.min(t.width, z.bounds.x1 - z.bounds.x0) , height: Math.min(t.width, z.bounds.x1 - z.bounds.x0) * (t.height / t.width) } } as Partial<DesignLayer>, 'Move to panel');
  };

  return (
    <>
      <Section
        title="Artwork"
        actions={
          <div className="flex gap-0.5">
            <Button size="icon-xs" variant="ghost" title="Duplicate (Ctrl+D)" onClick={() => s.duplicateLayer(layer.id)}>
              <Copy />
            </Button>
            <Button size="icon-xs" variant="ghost" title="Delete (Del)" className="hover:text-danger" onClick={() => s.deleteLayer(layer.id)}>
              <Trash2 />
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          <Input value={layer.name} onChange={(e) => s.updateLayer(layer.id, { name: e.target.value }, 'Rename layer', 'name')} onKeyDown={(e) => e.stopPropagation()} />
          <div className="grid grid-cols-[1fr_auto] items-center gap-2">
            <Select value={layer.panelId} onChange={(e) => moveToPanel(e.target.value)}>
              {panels.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Badge tone={zone ? 'success' : 'warning'}>{zone ? zone.name : 'Outside zone'}</Badge>
          </div>
        </div>
      </Section>

      {layer.kind === 'text' && <TextProperties layer={layer} />}

      <Section title="Transform">
        <div className="grid grid-cols-2 gap-2">
          <NumberField label="X" value={t.x} length unit={unit} onChange={(x) => set({ x })} />
          <NumberField label="Y" value={t.y} length unit={unit} onChange={(y) => set({ y })} />
          <NumberField label="W" value={t.width} length unit={unit} min={1} max={120} onChange={setWidth} />
          <div className="flex gap-1">
            <NumberField label="H" value={t.height} length unit={unit} min={1} max={120} onChange={setHeight} className="flex-1" />
            <Button
              size="icon"
              variant="toggle"
              active={layer.lockAspect}
              title={layer.lockAspect ? 'Proportional scaling (on)' : 'Free scaling'}
              onClick={() => s.updateLayer(layer.id, { lockAspect: !layer.lockAspect }, 'Toggle aspect lock')}
            >
              {layer.lockAspect ? <Link2 /> : <Link2Off />}
            </Button>
          </div>
          <NumberField label="R" value={t.rotation} step={1} min={-180} max={180} suffix="°" onChange={(rotation) => set({ rotation })} />
          <Button size="default" variant="secondary" onClick={() => set({ rotation: 0 })} title="Reset rotation">
            <RotateCcw /> Reset
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-faint">X from the panel centre line · Y down from the {layer.panelId.startsWith('sleeve') ? 'sleeve cap' : 'high point shoulder'}.</p>
        <div className="mt-3 grid grid-cols-6 gap-1">
          {(
            [
              ['left', AlignStartVertical, 'Align left'],
              ['center-h', AlignCenterVertical, 'Centre horizontally'],
              ['right', AlignEndVertical, 'Align right'],
              ['top', AlignStartHorizontal, 'Align top'],
              ['center-v', AlignCenterHorizontal, 'Centre vertically'],
              ['bottom', AlignEndHorizontal, 'Align bottom'],
            ] as const
          ).map(([a, Icon, label]) => (
            <Button key={a} size="icon-sm" variant="secondary" title={`${label} (in print zone)`} onClick={() => s.align(layer.id, a)}>
              <Icon />
            </Button>
          ))}
        </div>
      </Section>

      <Section title="Appearance">
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex justify-between text-[11.5px] text-muted">
              <span>Opacity</span>
              <span className="tabular-nums text-fg">{Math.round(layer.opacity * 100)}%</span>
            </div>
            <Slider value={[layer.opacity * 100]} min={0} max={100} step={1} onValueChange={([v]) => s.updateLayer(layer.id, { opacity: (v ?? 100) / 100 }, 'Opacity', 'opacity')} />
          </div>
          <div>
            <PrintMethodAdvisor layer={layer} />
          </div>
          <div>
            <div className="mb-1.5 text-[11.5px] text-muted">Layer order</div>
            <div className="grid grid-cols-4 gap-1">
              <Button size="sm" variant="secondary" title="Bring to front" onClick={() => s.reorder(layer.id, 'top')}>
                <ArrowUpToLine />
              </Button>
              <Button size="sm" variant="secondary" title="Bring forward" onClick={() => s.reorder(layer.id, 'up')}>
                <ChevronUp />
              </Button>
              <Button size="sm" variant="secondary" title="Send backward" onClick={() => s.reorder(layer.id, 'down')}>
                <ChevronDown />
              </Button>
              <Button size="sm" variant="secondary" title="Send to back" onClick={() => s.reorder(layer.id, 'bottom')}>
                <ArrowDownToLine />
              </Button>
            </div>
          </div>
        </div>
      </Section>
    </>
  );
}

function TextProperties({ layer }: { layer: TextLayer }) {
  const s = useStudio.getState();
  const update = (patch: Partial<TextLayer>, label: string, key: string) => {
    const next = { ...layer, ...patch };
    const aspect = measureTextAspect(next);
    s.updateLayer(layer.id, { ...patch, transform: { ...layer.transform, height: Math.round((layer.transform.width / aspect) * 100) / 100 } } as Partial<DesignLayer>, label, key);
  };
  return (
    <Section title="Text">
      <div className="space-y-2">
        <textarea
          className="min-h-[56px] w-full rounded-md border border-border bg-bg px-2.5 py-1.5 text-[12.5px] focus:border-accent/60 focus:outline-none"
          value={layer.text}
          onChange={(e) => update({ text: e.target.value, name: e.target.value.slice(0, 24) || 'Text' }, 'Edit text', 'text')}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <div className="grid grid-cols-[1fr_84px] gap-2">
          <Select value={layer.fontFamily} onChange={(e) => update({ fontFamily: e.target.value }, 'Font', 'font')} style={{ fontFamily: layer.fontFamily }}>
            {FONT_CHOICES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </Select>
          <Select value={layer.fontWeight} onChange={(e) => update({ fontWeight: Number(e.target.value) }, 'Font weight', 'weight')}>
            {[400, 500, 600, 700, 800, 900].map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <ColorField value={layer.color} onChange={(color) => s.updateLayer(layer.id, { color } as Partial<DesignLayer>, 'Text colour', 'tcolor')} />
          <Button variant="toggle" active={layer.italic} onClick={() => update({ italic: !layer.italic }, 'Italic', 'italic')} className="italic">
            I
          </Button>
        </div>
      </div>
    </Section>
  );
}

/** Short chip label for a panel id ('sleeve-left' → 'L sleeve', 'waistband' → 'Waistband'). */
function partLabel(id: string) {
  const m = /^(.*)-(left|right)$/.exec(id);
  const base = (m ? m[1]! : id).replace(/-/g, ' ');
  return m ? `${m[2] === 'left' ? 'L' : 'R'} ${base}` : base[0]!.toUpperCase() + base.slice(1);
}

function GarmentColour() {
  const panels = useStudio((s) => s.build.panels);
  const hasRib = useStudio((s) => s.build.parts.some((p) => p.kind === 'trim'));
  const PARTS = useMemo<Array<[string, string]>>(() => [['all', 'All'], ...panels.map((p) => [p.id, partLabel(p.id)] as [string, string]), ...(hasRib ? [['rib', 'Ribs'] as [string, string]] : [])], [panels, hasRib]);
  const base = useStudio((s) => s.doc.colorHex);
  const panelColors = useStudio((s) => s.doc.panelColors);
  const trim = useStudio((s) => s.doc.trimColorHex);
  const insideBase = useStudio((s) => s.doc.insideColorHex ?? INSIDE_DEFAULT);
  const insideColors = useStudio((s) => s.doc.insidePanelColors);
  // Shared with the pattern sheet: clicking a piece there selects it here, and vice versa.
  const part = useStudio((s) => s.colorPart) ?? 'all';
  const face = useStudio((s) => s.colorFace);
  const inside = face === 'inside';
  const s = useStudio.getState();
  const setPart = (p: string) => s.setColorTarget({ part: p === 'all' ? null : p });
  const partColor = (p: string) =>
    inside
      ? p === 'all'
        ? insideBase
        : insideColors?.[p] ?? insideBase
      : p === 'all'
        ? base
        : p === 'rib'
          ? trim ?? base
          : panelColors?.[p] ?? base;
  const color = partColor(part);
  const setColor = (c: string) =>
    inside
      ? part === 'all'
        ? s.setInsideColor(c)
        : s.setInsidePanelColor(part, c)
      : part === 'all'
        ? s.setColor(c)
        : part === 'rib'
          ? s.setTrimColor(c)
          : s.setPanelColor(part, c);
  const custom = part !== 'all' && (inside ? !!insideColors?.[part] : part === 'rib' ? !!trim : !!panelColors?.[part]);
  const reset = () => (inside ? s.setInsidePanelColor(part, null) : part === 'rib' ? s.setTrimColor(null) : s.setPanelColor(part, null));
  return (
    <Section
      title="Garment colour"
      actions={
        <div className="flex rounded-md border border-border p-0.5" data-testid="colour-face">
          {(['outside', 'inside'] as const).map((f) => (
            <button
              key={f}
              onClick={() => s.setColorTarget({ face: f })}
              className={cn('rounded px-1.5 py-0.5 text-[11px] capitalize', face === f ? 'bg-accent/15 text-fg' : 'text-muted hover:text-fg')}
            >
              {f}
            </button>
          ))}
        </div>
      }
    >
      <div className="mb-2 flex flex-wrap gap-1" data-testid="color-parts">
        {PARTS.map(([id, label]) => (
          <button
            key={id}
            onClick={() => setPart(id)}
            data-part={id}
            className={cn('flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]', part === id ? 'border-accent/60 bg-accent/10 text-fg' : 'border-border text-muted hover:text-fg')}
          >
            <span className="size-2.5 rounded-full border border-border-strong" style={{ background: partColor(id) }} />
            {label}
          </button>
        ))}
      </div>
      <div className="mb-2.5 grid grid-cols-6 gap-1.5">
        {GARMENT_SWATCHES.map((c) => (
          <button
            key={c}
            title={c}
            onClick={() => setColor(c)}
            className={cn('aspect-square rounded-md border border-border-strong transition hover:scale-105', color === c && 'ring-2 ring-accent ring-offset-2 ring-offset-panel')}
            style={{ background: c }}
          />
        ))}
      </div>
      <ColorField value={color} onChange={(c) => setColor(c)} label={inside ? 'Inside colour' : 'Garment colour'} />
      {custom && (
        <button className="mt-1.5 text-[11px] text-muted hover:text-fg" onClick={reset}>
          {inside ? 'Match inside colour' : 'Match body colour'}
        </button>
      )}
    </Section>
  );
}

function SizePanel() {
  const model = useStudio((s) => s.doc.customModel);
  if (model)
    return (
      <Section title="Size & fit">
        <p className="text-[12px] text-muted">{model.name} is an imported model with a fixed shape. Size, cut and measurements apply to the parametric garment.</p>
      </Section>
    );
  return <MeasurementsPanel />;
}

function MeasurementsPanel() {
  const doc = useStudio((s) => s.doc);
  const s = useStudio.getState();
  const schema = getSchema(doc.garmentTemplateId);
  const groups = useMemo(() => definitionsByGroup(schema.definitions), [schema]);
  const issues = useMemo(() => validateMeasurements(doc.garmentTemplateId, doc.measurements), [doc.garmentTemplateId, doc.measurements]);
  return (
    <div>
      <Section title="Size & fit">
        <div className="grid grid-cols-3 gap-2">
          <Select value={doc.fit} onChange={(e) => s.setFit(e.target.value as FitProfile)}>
            <option value="unisex">Unisex</option>
            <option value="mens">Men's</option>
            <option value="womens">Women's</option>
          </Select>
          <Select value={doc.size} onChange={(e) => e.target.value !== 'custom' && s.setSize(e.target.value as SizeCode)}>
            {SIZE_CODES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="custom" disabled>
              Custom
            </option>
          </Select>
          <Select value={doc.unit} onChange={(e) => s.setUnit(e.target.value as 'cm' | 'in')}>
            <option value="cm">cm</option>
            <option value="in">inches</option>
          </Select>
        </div>
      </Section>
      <ShapeSection />
      {issues.length > 0 && (
        <div className="space-y-1 border-b border-border px-3 py-2.5">
          {issues.map((i) => (
            <div key={i.key + i.message} className={cn('flex gap-1.5 text-[11.5px]', i.severity === 'error' ? 'text-danger' : 'text-warning')}>
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              {i.message}
            </div>
          ))}
        </div>
      )}
      {Object.entries(groups).map(([group, defs]) => (
        <Section key={group} title={group} defaultOpen={false}>
          <div className="space-y-1.5">
            {defs.map((d) => (
              <div key={d.key} className="grid grid-cols-[1fr_118px] items-center gap-2" title={d.description}>
                <span className={cn('truncate text-[12px] text-muted', issues.some((i) => i.key === d.key) && 'text-warning')}>{d.label}</span>
                <NumberField value={doc.measurements[d.key] ?? 0} length unit={doc.unit} min={d.min} max={d.max} step={0.5} onChange={(v) => s.setMeasurement(d.key, v)} />
              </div>
            ))}
          </div>
        </Section>
      ))}
    </div>
  );
}

/** 3D shape controls: change the built geometry (sleeve hang, shoulder, folds, fabric body). */
function ShapeSection() {
  const doc = useStudio((s) => s.doc);
  const auto = useStudio((s) => s.build.shape);
  const s = useStudio.getState();
  const phys = resolveFabric(doc.fabricId, doc.fabricOverrides).physical;
  const shape = doc.shape ?? {};
  const top = !isBottomsTemplate(doc.garmentTemplateId);
  const allRows: { key: string; label: string; title: string; value: number; min: number; max: number; step: number; unit: string; custom: boolean; set(v: number | null): void }[] = [
    { key: 'sleeveAngle', label: 'Sleeve angle', title: 'Degrees below horizontal (90 = straight down)', value: shape.sleeveAngle ?? auto?.sleeveAngle ?? 64, min: 20, max: 88, step: 1, unit: '°', custom: shape.sleeveAngle != null, set: (v) => s.setShape({ sleeveAngle: v }) },
    { key: 'shoulderDrop', label: 'Shoulder drop', title: 'How far the shoulder bends down over the arm', value: shape.shoulderDrop ?? auto?.shoulderDrop ?? 0, min: 0, max: 12, step: 0.5, unit: 'cm', custom: shape.shoulderDrop != null, set: (v) => s.setShape({ shoulderDrop: v }) },
    { key: 'drapeIntensity', label: 'Drape', title: 'Fold depth (1 = as the fabric dictates)', value: shape.drapeIntensity ?? 1, min: 0, max: 2.5, step: 0.05, unit: '×', custom: shape.drapeIntensity != null, set: (v) => s.setShape({ drapeIntensity: v ?? undefined }) },
    { key: 'thicknessMm', label: 'Thickness', title: 'Fabric thickness: rib, hem and cuff edges', value: phys.thicknessMm, min: 0.2, max: 3, step: 0.05, unit: 'mm', custom: 'thicknessMm' in doc.fabricOverrides, set: (v) => s.setFabricOverride('thicknessMm', v ?? undefined) },
    { key: 'stiffness', label: 'Stiffness', title: 'Stiff fabric: fuller sleeves, fewer folds', value: phys.stiffness, min: 0, max: 1, step: 0.01, unit: '', custom: 'stiffness' in doc.fabricOverrides, set: (v) => s.setFabricOverride('stiffness', v ?? undefined) },
  ];
  const rows = top ? allRows : allRows.filter((r) => r.key !== 'sleeveAngle' && r.key !== 'shoulderDrop');
  return (
    <Section
      title="Shape"
      actions={
        (doc.shape || 'thicknessMm' in doc.fabricOverrides || 'stiffness' in doc.fabricOverrides) && (
          <Button
            size="xs"
            variant="ghost"
            title="Back to automatic"
            onClick={() => {
              s.setShape(null);
              s.setFabricOverride('thicknessMm', undefined);
              s.setFabricOverride('stiffness', undefined);
            }}
          >
            Auto
          </Button>
        )
      }
    >
      <div className="space-y-2.5" data-testid="shape-controls">
        {rows.map((r) => (
          <div key={r.key} title={r.title}>
            <div className="mb-1 flex justify-between text-[11.5px]">
              <span className={cn('text-muted', r.custom && 'text-accent')}>{r.label}</span>
              <span className="tabular-nums">
                {Number(r.value.toFixed(2))}
                {r.unit}
                {!r.custom && <span className="ml-1 text-faint">auto</span>}
              </span>
            </div>
            <Slider data-testid={`shape-${r.key}`} value={[r.value]} min={r.min} max={r.max} step={r.step} onValueChange={([v]) => r.set(v ?? null)} onDoubleClick={() => r.set(null)} />
          </div>
        ))}
      </div>
    </Section>
  );
}

function MaterialPanel() {
  const doc = useStudio((s) => s.doc);
  const s = useStudio.getState();
  const fabric = resolveFabric(doc.fabricId, doc.fabricOverrides);
  const entries = Object.entries(PROPERTY_RANGES) as Array<[keyof typeof PROPERTY_RANGES, (typeof PROPERTY_RANGES)[keyof typeof PROPERTY_RANGES]]>;
  const value = (k: string) => (fabric.visual as unknown as Record<string, number>)[k] ?? (fabric.physical as unknown as Record<string, number>)[k] ?? 0;
  const renderGroup = (group: 'visual' | 'physical') =>
    entries
      .filter(([, r]) => r.group === group)
      .map(([k, r]) => (
        <div key={k}>
          <div className="mb-1 flex justify-between text-[11.5px]">
            <span className={cn('text-muted', k in doc.fabricOverrides && 'text-accent')}>{r.label}</span>
            <span className="tabular-nums">{Number(value(k).toFixed(2))}</span>
          </div>
          <Slider value={[value(k)]} min={r.min} max={r.max} step={r.step} onValueChange={([v]) => s.setFabricOverride(k, v)} />
        </div>
      ));
  return (
    <div>
      <Section
        title={fabric.name}
        actions={
          Object.keys(doc.fabricOverrides).length > 0 && (
            <Button size="xs" variant="ghost" onClick={() => s.setFabric(doc.fabricId)}>
              Reset
            </Button>
          )
        }
      >
        <p className="text-[12px] text-muted">{fabric.description}</p>
        <p className="mt-1 text-[11px] text-faint">{fabric.composition}</p>
      </Section>
      <Section title="Visual (rendering)" defaultOpen={false}>
        <div className="space-y-3">{renderGroup('visual')}</div>
      </Section>
      <Section title="Physical (simulation & costing)" defaultOpen={false}>
        <p className="mb-3 text-[11px] text-faint">Thickness, stiffness and drape shape the 3D garment; the rest feed costing and tech packs.</p>
        <div className="space-y-3">{renderGroup('physical')}</div>
      </Section>
    </div>
  );
}
