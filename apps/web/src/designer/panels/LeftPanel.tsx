import { useEffect, useRef, useState } from 'react';
import {
  Brush,
  Eraser,
  FolderOpen,
  ImagePlus,
  LayoutTemplate,
  Paintbrush,
  PenTool,
  Pencil,
  Plus,
  Shapes,
  Trash2,
  Type,
  Upload,
  Download,
  Wallpaper,
  ChevronLeft,
  Stamp,
  Wand2,
  Droplet,
  Sun,
  Waves,
  Bandage,
} from 'lucide-react';
import {
  CUSTOM_SHAPES,
  TEMPLATES,
  createDocument,
  createEffect,
  createShape,
  createText,
  documentFromTemplate,
  pageFromTemplate,
  shapePath,
  solid,
  type AssetMeta,
  type DesignNode,
  type Paint,
  type ShapeKind,
  type TextNode,
} from '@loomcad/canvas-engine';
import { Button } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';
import { currentPage, useDesigner, type ToolId } from '../store';
import { PageSvg } from '../render/PageSvg';
import { FONT_EXT, IMAGE_TYPES, downloadBlob, exportProjectFile, importFont, importImages, importProjectFile, placeImage } from '../io';
import { assetUrl, deleteDocRecord, listDocs, type DocRecord } from '../db';
import { openDesign, openDocument, persistNow } from '../hooks';
import { useTransient } from '../transient';
import { ensureFont, FONTS } from '../fonts';

type Tab = 'templates' | 'uploads' | 'elements' | 'text' | 'backgrounds' | 'draw' | 'projects';

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'templates', label: 'Templates', icon: <LayoutTemplate /> },
  { id: 'uploads', label: 'Uploads', icon: <Upload /> },
  { id: 'elements', label: 'Elements', icon: <Shapes /> },
  { id: 'text', label: 'Text', icon: <Type /> },
  { id: 'backgrounds', label: 'Background', icon: <Wallpaper /> },
  { id: 'draw', label: 'Draw', icon: <Paintbrush /> },
  { id: 'projects', label: 'Projects', icon: <FolderOpen /> },
];

export function LeftPanel({ initialTab = 'templates' }: { initialTab?: Tab | null }) {
  const [tab, setTab] = useState<Tab | null>(initialTab);
  return (
    <div className="flex shrink-0 border-r border-border bg-panel">
      <nav className="flex w-[62px] flex-col items-stretch gap-0.5 border-r border-border py-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            data-testid={`nav-${t.id}`}
            onClick={() => setTab(tab === t.id ? null : t.id)}
            className={cn('mx-1 flex flex-col items-center gap-1 rounded-md py-2 text-[10px] text-muted hover:bg-elevated hover:text-fg [&_svg]:size-[18px]', tab === t.id && 'bg-elevated text-fg')}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
      {tab && (
        <div className="flex w-[264px] flex-col">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
            <span className="text-[12.5px] font-semibold">{TABS.find((t) => t.id === tab)!.label}</span>
            <button className="text-faint hover:text-fg" onClick={() => setTab(null)} title="Collapse">
              <ChevronLeft className="size-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {tab === 'templates' && <TemplatesTab />}
            {tab === 'uploads' && <UploadsTab />}
            {tab === 'elements' && <ElementsTab />}
            {tab === 'text' && <TextTab />}
            {tab === 'backgrounds' && <BackgroundsTab />}
            {tab === 'draw' && <DrawTab />}
            {tab === 'projects' && <ProjectsTab />}
          </div>
        </div>
      )}
    </div>
  );
}

const noAssets = { resolve: () => undefined, assetSize: () => undefined };

function TemplatesTab() {
  const s = useDesigner();
  const cats = [...new Set(TEMPLATES.map((t) => t.category))];
  return (
    <div className="space-y-4">
      {cats.map((c) => (
        <div key={c}>
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">{c}</div>
          <div className="grid grid-cols-2 gap-2">
            {TEMPLATES.filter((t) => t.category === c).map((t) => {
              const page = { ...pageFromTemplate(t, currentPage(s)), id: `tpl-${t.id}` };
              return (
                <div key={t.id} className="group">
                  <button
                    data-testid={`template-${t.id}`}
                    title="Apply to this page"
                    onClick={() => {
                      const cur = currentPage(useDesigner.getState());
                      void Promise.all(t.build().filter((n): n is TextNode => n.type === 'text').map((n) => ensureFont(n.fontFamily, n.fontWeight))).then(() => useDesigner.getState().refitAllText());
                      s.commit(`Template: ${t.name}`, (d) => ({ ...d, pages: d.pages.map((p) => (p.id === cur.id ? { ...pageFromTemplate(t, p), id: p.id, name: p.name } : p)) }), { selection: [] });
                      s.requestFit();
                    }}
                    className="checker block w-full overflow-hidden rounded-md border border-border hover:border-accent/70"
                  >
                    <PageSvg page={page} ctx={{ ...noAssets, idPrefix: `t${t.id}` }} width="100%" className="block h-auto" />
                  </button>
                  <div className="mt-1 flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] text-muted">{t.name}</span>
                    <button className="hidden text-[10.5px] text-accent hover:underline group-hover:block" onClick={() => void openDocument(documentFromTemplate(t), { save: true })}>
                      New
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function UploadsTab() {
  const assets = useDesigner((s) => Object.values(s.doc.assets).filter((a) => a.kind === 'image'));
  useDesigner((s) => s.revision);
  const notify = useDesigner((s) => s.notify);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [hot, setHot] = useState(false);
  const handle = async (files: File[]) => {
    setBusy(true);
    try {
      const images = files.filter((f) => IMAGE_TYPES.includes(f.type));
      const fonts = files.filter((f) => FONT_EXT.test(f.name));
      const projects = files.filter((f) => /\.(loomdesign|json)$/i.test(f.name));
      const other = files.filter((f) => !images.includes(f) && !fonts.includes(f) && !projects.includes(f));
      if (images.length) {
        const r = await importImages(images, { place: false });
        r.errors.forEach((e) => notify(e, 'error'));
      }
      for (const f of fonts) notify(`Font added: ${await importFont(f)}`);
      for (const f of projects) await openDocument(await importProjectFile(f), { save: true });
      if (other.length) notify(`Unsupported: ${other.map((f) => f.name).join(', ')}`, 'error');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => (e.preventDefault(), setHot(true))}
        onDragLeave={() => setHot(false)}
        onDrop={(e) => {
          e.preventDefault();
          setHot(false);
          void handle([...e.dataTransfer.files]);
        }}
        onClick={() => fileRef.current?.click()}
        className={cn('flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-dashed border-border-strong px-3 py-5 text-center hover:border-accent/60 hover:bg-accent/5', hot && 'border-accent bg-accent/10')}
      >
        <ImagePlus className="size-5 text-muted" />
        <div className="text-[12.5px] font-medium">{busy ? 'Importing…' : 'Upload files'}</div>
        <div className="text-[10.5px] text-faint">PNG · JPG · SVG · WebP · fonts · .loomdesign</div>
      </div>
      <input ref={fileRef} type="file" multiple hidden data-testid="upload-input" accept={[...IMAGE_TYPES, '.ttf', '.otf', '.woff', '.woff2', '.loomdesign', '.json'].join(',')} onChange={(e) => void handle([...(e.target.files ?? [])]).finally(() => (e.target.value = ''))} />
      {assets.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {assets.map((a) => (
            <AssetTile key={a.id} a={a} />
          ))}
        </div>
      )}
      <p className="text-[11px] text-faint">Click to add · drag onto the canvas · paste images with Ctrl+V.</p>
    </div>
  );
}

function AssetTile({ a }: { a: AssetMeta }) {
  const u = assetUrl(a.id);
  return (
    <button
      draggable
      onDragStart={(e) => e.dataTransfer.setData('text/x-asset', a.id)}
      onClick={() => placeImage(a)}
      title={a.name}
      className="checker flex aspect-square items-center justify-center overflow-hidden rounded-md border border-border p-1 hover:border-accent/70"
    >
      {u && <img src={u} alt={a.name} className="max-h-full max-w-full object-contain" draggable={false} />}
    </button>
  );
}

const BASIC: { kind: ShapeKind; label: string; opts?: Partial<DesignNode> }[] = [
  { kind: 'rect', label: 'Square' },
  { kind: 'rect', label: 'Rounded', opts: { cornerRadius: 40 } as Partial<DesignNode> },
  { kind: 'ellipse', label: 'Circle' },
  { kind: 'triangle', label: 'Triangle' },
  { kind: 'polygon', label: 'Hexagon' },
  { kind: 'star', label: 'Star' },
  { kind: 'line', label: 'Line' },
  { kind: 'arrow', label: 'Arrow' },
];

function addShape(kind: ShapeKind, opts: Partial<DesignNode> = {}, label?: string) {
  const s = useDesigner.getState();
  const page = currentPage(s);
  const size = Math.round(Math.min(page.width, page.height) * 0.3);
  const line = kind === 'line' || kind === 'arrow';
  const w = line ? size * 1.4 : size, h = line ? 24 : size;
  s.addNodes([{ ...createShape(kind, page.width / 2 - w / 2, page.height / 2 - h / 2, w, h), ...(label ? { name: label } : {}), ...opts } as DesignNode], `Add ${label ?? kind}`);
}

function ShapeIcon({ kind, path, opts }: { kind: ShapeKind; path?: string; opts?: Partial<DesignNode> }) {
  const line = kind === 'line' || kind === 'arrow';
  const d = shapePath({ shape: kind, customPath: path, sides: kind === 'star' ? 5 : 6, innerRatio: 0.45, cornerRadius: ((opts as { cornerRadius?: number })?.cornerRadius ?? 0) / 4 }, 36, line ? 12 : 36);
  return (
    <svg viewBox={line ? '-3 -12 42 36' : '-3 -3 42 42'} className="size-9">
      <path d={d} fill={line ? 'none' : '#a3c2b0'} stroke={line ? '#e7e9ee' : 'none'} strokeWidth={line ? 3 : 0} strokeLinecap="round" />
    </svg>
  );
}

function ElementsTab() {
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Shapes & lines</div>
        <div className="grid grid-cols-4 gap-1.5">
          {BASIC.map((b) => (
            <button key={b.label} data-testid={`el-${b.label.toLowerCase()}`} title={b.label} onClick={() => addShape(b.kind, b.opts, b.label)} className="flex aspect-square items-center justify-center rounded-md border border-border hover:border-accent/70 hover:bg-elevated">
              <ShapeIcon kind={b.kind} opts={b.opts} />
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Graphics</div>
        <div className="grid grid-cols-4 gap-1.5">
          {CUSTOM_SHAPES.map((c) => (
            <button key={c.id} title={c.label} onClick={() => addShape('custom', { customPath: c.path } as Partial<DesignNode>, c.label)} className="flex aspect-square items-center justify-center rounded-md border border-border hover:border-accent/70 hover:bg-elevated">
              <ShapeIcon kind="custom" path={c.path} />
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Frames</div>
        <p className="text-[11px] text-faint">Select an image, then pick a shape under Image → Shape mask.</p>
      </div>
    </div>
  );
}

const TEXT_PRESETS: { label: string; build(): Partial<TextNode> & { text: string } }[] = [
  { label: 'Add a heading', build: () => ({ text: 'Add a heading', fontSize: 120, fontWeight: 800 }) },
  { label: 'Add a subheading', build: () => ({ text: 'Add a subheading', fontSize: 64, fontWeight: 600 }) },
  { label: 'Add body text', build: () => ({ text: 'Add a little bit of body text', fontSize: 36, fontWeight: 400 }) },
];

const STYLE_PRESETS: { label: string; preview: React.CSSProperties; build(): Partial<TextNode> & { text: string } }[] = [
  { label: 'Arched', preview: { fontFamily: 'Oswald', letterSpacing: 2 }, build: () => ({ text: 'ARCHED TITLE', fontFamily: 'Oswald', fontSize: 90, letterSpacing: 6, curve: 45 }) },
  { label: 'Outlined', preview: { fontFamily: 'Anton', WebkitTextStroke: '1px #e7e9ee', color: 'transparent' }, build: () => ({ text: 'OUTLINE', fontFamily: 'Anton', fontWeight: 400, fontSize: 150, fill: solid('#ffffff'), stroke: { color: '#111318', width: 6 } }) },
  { label: 'Shadowed', preview: { fontFamily: 'Bebas Neue', textShadow: '2px 3px 0 #7c3aed' }, build: () => ({ text: 'SHADOW', fontFamily: 'Bebas Neue', fontWeight: 400, fontSize: 160, fill: solid('#ffd166'), effects: [{ ...createEffect('dropShadow'), x: 8, y: 10, blur: 0, opacity: 1, color: '#7c3aed' } as never] }) },
  { label: 'Highlight', preview: { fontFamily: 'Inter', background: '#ffd166', color: '#111318', padding: '0 4px' }, build: () => ({ text: 'Highlighted', fontFamily: 'Inter', fontWeight: 800, fontSize: 72, background: { color: '#ffd166', opacity: 1, padding: 18, radius: 10 } }) },
  { label: 'Script', preview: { fontFamily: 'Pacifico' }, build: () => ({ text: 'Signature', fontFamily: 'Pacifico', fontWeight: 400, fontSize: 110 }) },
  { label: 'Glow', preview: { fontFamily: 'Righteous', textShadow: '0 0 6px #22d3ee' }, build: () => ({ text: 'NEON', fontFamily: 'Righteous', fontWeight: 400, fontSize: 150, fill: solid('#e0fbff'), effects: [{ ...createEffect('outerGlow'), color: '#22d3ee', blur: 22, spread: 2, opacity: 0.9 } as never] }) },
  { label: 'Vertical', preview: { fontFamily: 'Inter', writingMode: 'vertical-rl' }, build: () => ({ text: 'VERTICAL', fontFamily: 'Inter', fontWeight: 800, fontSize: 60, vertical: true }) },
];

function addText(p: Partial<TextNode> & { text: string }) {
  const s = useDesigner.getState();
  const page = currentPage(s);
  const width = Math.min(page.width * 0.8, Math.max(300, p.text.length * (p.fontSize ?? 64) * 0.6));
  const n = createText(p.text, page.width / 2 - width / 2, page.height / 2 - (p.fontSize ?? 64) * 0.6, { width, fill: solid(s.fg === '#ffffff' ? '#111318' : s.fg), ...p });
  void ensureFont(n.fontFamily, n.fontWeight, n.italic).then(() => useDesigner.getState().refitAllText());
  s.addNodes([n], 'Add text');
}

function TextTab() {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        {TEXT_PRESETS.map((t, i) => (
          <button key={t.label} data-testid={`text-preset-${i}`} onClick={() => addText(t.build())} className={cn('block w-full rounded-md border border-border px-3 py-2 text-left hover:border-accent/70 hover:bg-elevated', i === 0 ? 'text-[20px] font-extrabold' : i === 1 ? 'text-[15px] font-semibold' : 'text-[12.5px]')}>
            {t.label}
          </button>
        ))}
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Styles</div>
        <div className="grid grid-cols-2 gap-1.5">
          {STYLE_PRESETS.map((p) => (
            <button
              key={p.label}
              onMouseEnter={() => void ensureFont(p.build().fontFamily ?? 'Inter')}
              onClick={() => addText(p.build())}
              className="flex h-14 items-center justify-center rounded-md border border-border text-[17px] hover:border-accent/70 hover:bg-elevated"
              style={p.preview}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Fonts</div>
        <div className="space-y-0.5">
          {FONTS.map((f) => (
            <button key={f.family} onMouseEnter={() => void ensureFont(f.family)} onClick={() => addText({ text: f.family, fontFamily: f.family, fontWeight: 400, fontSize: 80 })} className="block w-full truncate rounded px-2 py-1 text-left text-[15px] hover:bg-elevated" style={{ fontFamily: f.family }}>
              {f.family}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const SWATCHES = ['#ffffff', '#f5f5f0', '#f3e9d6', '#111318', '#1f2430', '#3f5f4a', '#7c3aed', '#2d6cdf', '#22d3ee', '#4fd1a5', '#ffd166', '#f97316', '#e4572e', '#ec4899', '#a9b8a3', '#c0532f'];
const GRADIENTS: Paint[] = [
  { type: 'linear', angle: 135, stops: [{ offset: 0, color: '#7c3aed' }, { offset: 1, color: '#f97316' }] },
  { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#22d3ee' }, { offset: 1, color: '#2d6cdf' }] },
  { type: 'linear', angle: 160, stops: [{ offset: 0, color: '#ff5f6d' }, { offset: 1, color: '#ffc371' }] },
  { type: 'linear', angle: 45, stops: [{ offset: 0, color: '#111318' }, { offset: 1, color: '#3f5f4a' }] },
  { type: 'radial', stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#c7d2fe' }] },
  { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#f3e9d6' }, { offset: 1, color: '#e9c46a' }] },
];
const paintCss = (p: Paint) => (p.type === 'linear' ? `linear-gradient(${p.angle + 90}deg, ${p.stops.map((s) => s.color).join(',')})` : p.type === 'radial' ? `radial-gradient(${p.stops.map((s) => s.color).join(',')})` : '');

function BackgroundsTab() {
  const s = useDesigner();
  const page = currentPage(s);
  const set = (bg: Partial<typeof page.background>, label: string) => s.updatePage(page.id, { background: { ...page.background, ...bg } }, label);
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Colour</div>
        <div className="grid grid-cols-8 gap-1.5">
          {SWATCHES.map((c) => (
            <button key={c} className="aspect-square rounded border border-border-strong" style={{ background: c }} title={c} onClick={() => set({ color: c, paint: null }, 'Background colour')} />
          ))}
        </div>
        <button className="checker mt-1.5 w-full rounded border border-border py-1.5 text-[11.5px] text-muted hover:text-fg" onClick={() => set({ color: null, paint: null }, 'Transparent background')} data-testid="bg-transparent">
          Transparent
        </button>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Gradients</div>
        <div className="grid grid-cols-3 gap-1.5">
          {GRADIENTS.map((g, i) => (
            <button key={i} className="aspect-[4/3] rounded border border-border-strong" style={{ background: paintCss(g) }} onClick={() => set({ paint: g }, 'Background gradient')} />
          ))}
        </div>
      </div>
      <p className="text-[11px] text-faint">Background image, fit and custom colours: deselect everything and use the Design panel.</p>
    </div>
  );
}

const DRAW_TOOLS: { id: ToolId; label: string; icon: React.ReactNode }[] = [
  { id: 'pen', label: 'Pen', icon: <PenTool /> },
  { id: 'pencil', label: 'Pencil', icon: <Pencil /> },
  { id: 'brush', label: 'Brush', icon: <Brush /> },
  { id: 'eraser', label: 'Eraser', icon: <Eraser /> },
  { id: 'clone', label: 'Clone', icon: <Stamp /> },
  { id: 'heal', label: 'Heal', icon: <Bandage /> },
  { id: 'dodge', label: 'Dodge', icon: <Sun /> },
  { id: 'smudge', label: 'Smudge', icon: <Droplet /> },
  { id: 'liquify', label: 'Liquify', icon: <Waves /> },
  { id: 'wand', label: 'Magic wand', icon: <Wand2 /> },
];

function DrawTab() {
  const s = useDesigner();
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {DRAW_TOOLS.map((t) => (
          <button key={t.id} onClick={() => s.setTool(t.id)} className={cn('flex flex-col items-center gap-1 rounded-md border border-border py-2.5 text-[11px] text-muted hover:border-accent/60 hover:text-fg [&_svg]:size-4', s.tool === t.id && 'border-accent text-accent')}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[11.5px] text-muted">Colour</span>
        <input type="color" value={s.fg} onChange={(e) => s.setColors({ fg: e.target.value })} className="size-7" />
        <div className="flex flex-wrap gap-1">
          {['#111318', '#ffffff', '#e4572e', '#2d6cdf', '#4fd1a5', '#ffd166'].map((c) => (
            <button key={c} className="size-5 rounded border border-border-strong" style={{ background: c }} onClick={() => s.setColors({ fg: c })} />
          ))}
        </div>
      </div>
      <p className="text-[11px] leading-relaxed text-faint">Pen and pencil draw editable vector paths. Brush paints pixels on the selected image, or on a new paint layer if none is selected.</p>
    </div>
  );
}

function ProjectsTab() {
  const s = useDesigner();
  const [docs, setDocs] = useState<Omit<DocRecord, 'doc'>[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => void listDocs().then(setDocs).catch(() => setDocs([]));
  useEffect(refresh, [s.lastSavedAt]);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-1.5">
        <Button size="sm" onClick={() => useTransient.getState().set({ newOpen: true })}>
          <Plus /> New
        </Button>
        <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()} title="Open a .loomdesign file">
          <Upload /> Open file
        </Button>
        <Button size="sm" variant="secondary" className="col-span-2" onClick={async () => downloadBlob(await exportProjectFile(s.doc), `${s.doc.name.replace(/[^\w\- ]+/g, '') || 'design'}.loomdesign`)} title="Download this design with its images and fonts">
          <Download /> Save as file
        </Button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".loomdesign,.json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            await openDocument(await importProjectFile(f), { save: true });
            refresh();
          } catch (err) {
            s.notify((err as Error).message, 'error');
          }
        }}
      />
      <div className="space-y-1.5">
        {docs?.map((d) => (
          <div key={d.id} className={cn('group flex items-center gap-2 rounded-md border border-border p-1.5 hover:border-accent/60', d.id === s.doc.id && 'border-accent/60 bg-accent/5')}>
            <button
              className="checker size-12 shrink-0 overflow-hidden rounded border border-border"
              onClick={async () => {
                if (d.id === s.doc.id) return;
                if (useDesigner.getState().dirty) await persistNow();
                await openDesign(d.id);
              }}
              title="Open"
            >
              {d.thumb && <img src={d.thumb} alt="" className="size-full object-contain" />}
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-medium">{d.name}</div>
              <div className="text-[10.5px] text-faint">{timeAgo(d.updatedAt)}</div>
            </div>
            {d.id !== s.doc.id && (
              <button
                className="hidden rounded p-1 text-faint hover:text-danger group-hover:block"
                title="Delete design"
                onClick={async () => {
                  if (!confirm(`Delete "${d.name}"? This cannot be undone.`)) return;
                  await deleteDocRecord(d.id);
                  refresh();
                }}
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
          </div>
        ))}
        {docs && !docs.length && <p className="text-[11.5px] text-faint">Designs are saved in this browser automatically.</p>}
      </div>
      <div className="text-[10.5px] text-faint">Current: {s.doc.name}</div>
      <button className="hidden" onClick={() => void openDocument(createDocument())} />
    </div>
  );
}
