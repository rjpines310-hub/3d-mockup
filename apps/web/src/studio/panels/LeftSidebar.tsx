import { useRef, useState } from 'react';
import { assetImg } from '@/lib/images';
import { Eye, EyeOff, ImagePlus, Info, Layers, Lock, Shirt, Trash2, Type, Unlock, Upload, Palette, Brush } from 'lucide-react';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { Badge, Button, EmptyState, Input, Section, Select, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';
import { cn } from '@/lib/utils';
import { FabricChooser } from './guidance';
import { useStudio } from '../store';
import { ACCEPT_ATTR, addTextLayer, importArtworkFiles, importGarmentModel, importReferenceModel, startLibraryDrag } from '../actions';
import { customModelError } from '../customModel';
import { FONT_CHOICES } from '../rasters';
import { DesignerOverlay } from './DesignerOverlay';

export function LeftSidebar({ projectId }: { projectId: string | null }) {
  return (
    <aside className="flex w-[272px] shrink-0 flex-col border-r border-border bg-panel">
      <Tabs defaultValue="artwork" className="flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="artwork" title="Artwork">
            <ImagePlus /> Artwork
          </TabsTrigger>
          <TabsTrigger value="layers" title="Layers">
            <Layers /> Layers
          </TabsTrigger>
          <TabsTrigger value="garment" title="Garment & fabric">
            <Shirt /> Garment
          </TabsTrigger>
        </TabsList>
        <TabsContent value="artwork">
          <ArtworkTab projectId={projectId} />
        </TabsContent>
        <TabsContent value="layers">
          <LayerList />
        </TabsContent>
        <TabsContent value="garment">
          <GarmentTab projectId={projectId} />
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function ArtworkTab({ projectId }: { projectId: string | null }) {
  const assets = useStudio((s) => s.doc.assets);
  const removeAsset = useStudio((s) => s.removeAsset);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [dropping, setDropping] = useState(false);
  const [text, setText] = useState('DROPMESH');
  const [font, setFont] = useState('Bebas Neue');
  const [textColor, setTextColor] = useState('#111111');
  const [designer, setDesigner] = useState(false);

  const handleFiles = async (files: FileList | File[] | null) => {
    if (!files || !files.length) return;
    setBusy(true);
    const r = await importArtworkFiles(Array.from(files), projectId);
    setErrors(r.errors);
    setBusy(false);
  };

  return (
    <div>
      {designer && <DesignerOverlay projectId={projectId} onClose={() => setDesigner(false)} />}
      <Section title="Create">
        <Button className="w-full" onClick={() => setDesigner(true)} data-testid="open-designer" title="Open the 2D editor; place the result on the garment">
          <Brush /> Design artwork
        </Button>
      </Section>
      <Section title="Upload artwork">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDropping(false);
            void handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileRef.current?.click()}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border-strong px-3 py-5 text-center transition-colors hover:border-accent/60 hover:bg-accent/5',
            dropping && 'border-accent bg-accent/10',
          )}
        >
          <Upload className="size-5 text-muted" />
          <div className="text-[12.5px] font-medium">{busy ? 'Uploading…' : 'Drop files or click to upload'}</div>
          <div className="text-[11px] text-faint">PNG · JPG · SVG · WebP, up to 15 MB</div>
        </div>
        <input ref={fileRef} type="file" accept={ACCEPT_ATTR} multiple hidden onChange={(e) => void handleFiles(e.target.files).finally(() => (e.target.value = ''))} />
        {errors.map((er) => (
          <div key={er} className="mt-2 rounded border border-danger/30 bg-danger/10 px-2 py-1.5 text-[11.5px] text-danger">
            {er}
          </div>
        ))}
      </Section>

      <Section title={`Asset library (${assets.length})`}>
        {assets.length === 0 ? (
          <p className="text-[12px] text-muted">Uploaded artwork appears here. Drag a thumbnail onto the 3D garment, or click it to place it on the side facing you.</p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              {assets.map((a) => (
                <div key={a.id} className="group relative">
                  <div
                    onPointerDown={(e) => startLibraryDrag(a.id, e)}
                    title={`${a.name} — drag onto the garment, or click to place`}
                    className="checker flex aspect-square cursor-grab items-center justify-center overflow-hidden rounded-md border border-border p-1.5 transition hover:border-accent/70 active:cursor-grabbing"
                  >
                    <img {...assetImg(a, 72)} alt={a.name} draggable={false} className="max-h-full max-w-full object-contain" />
                  </div>
                  <button
                    onClick={() => removeAsset(a.id)}
                    className="absolute -right-1.5 -top-1.5 hidden size-5 items-center justify-center rounded-full border border-border-strong bg-elevated text-muted hover:text-danger group-hover:flex"
                    title="Remove asset and its layers"
                  >
                    <Trash2 className="size-3" />
                  </button>
                  <div className="mt-1 truncate text-[10.5px] text-faint">{a.name}</div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-faint">Tip: drag onto the chest, back or a sleeve. A green outline means a printable zone.</p>
          </>
        )}
      </Section>

      <Section title="Text">
        <div className="space-y-2">
          <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Your text" />
          <div className="flex gap-2">
            <Select value={font} onChange={(e) => setFont(e.target.value)} style={{ fontFamily: font }}>
              {FONT_CHOICES.map((f) => (
                <option key={f} value={f} style={{ fontFamily: f }}>
                  {f}
                </option>
              ))}
            </Select>
            <input type="color" value={textColor} onChange={(e) => setTextColor(e.target.value)} className="size-8 shrink-0" />
          </div>
          <Button className="w-full" variant="secondary" disabled={!text.trim()} onClick={() => addTextLayer(text.trim(), font, textColor)}>
            <Type /> Add text to garment
          </Button>
        </div>
      </Section>
    </div>
  );
}

export function LayerList({ dense }: { dense?: boolean }) {
  const layers = useStudio((s) => s.doc.layers);
  const selectedId = useStudio((s) => s.selectedId);
  const select = useStudio((s) => s.select);
  const updateLayer = useStudio((s) => s.updateLayer);
  const deleteLayer = useStudio((s) => s.deleteLayer);
  const assets = useStudio((s) => s.doc.assets);
  const panels = useStudio((s) => s.build.panels);
  if (!layers.length) return <EmptyState icon={<Layers />} title="No design layers yet">Upload artwork or add text, then place it on the garment.</EmptyState>;
  return (
    <ul className={cn('divide-y divide-border', !dense && 'py-1')}>
      {[...layers].reverse().map((l) => {
        const asset = l.kind === 'image' ? assets.find((a) => a.id === l.assetId) : undefined;
        return (
          <li
            key={l.id}
            onClick={() => select(l.id)}
            className={cn('group flex cursor-pointer items-center gap-2.5 px-3 py-2 hover:bg-elevated/60', selectedId === l.id && 'bg-accent/10 hover:bg-accent/15')}
          >
            <div className="checker flex size-8 shrink-0 items-center justify-center overflow-hidden rounded border border-border">
              {asset ? <img {...assetImg(asset, 32)} alt="" className="max-h-full max-w-full object-contain" draggable={false} /> : <Type className="size-3.5 text-muted" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className={cn('truncate text-[12.5px]', !l.visible && 'text-faint line-through')}>{l.kind === 'text' ? `“${l.text}”` : l.name}</div>
              <div className="truncate text-[11px] text-faint">{panels.find((p) => p.id === l.panelId)?.name ?? l.panelId} · {l.technique.replace('-', ' ')}</div>
            </div>
            <div className="flex items-center opacity-60 group-hover:opacity-100">
              <button className="rounded p-1 hover:bg-border" title={l.visible ? 'Hide' : 'Show'} onClick={(e) => (e.stopPropagation(), updateLayer(l.id, { visible: !l.visible }, l.visible ? 'Hide layer' : 'Show layer'))}>
                {l.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
              </button>
              <button className="rounded p-1 hover:bg-border" title={l.locked ? 'Unlock' : 'Lock'} onClick={(e) => (e.stopPropagation(), updateLayer(l.id, { locked: !l.locked }, l.locked ? 'Unlock layer' : 'Lock layer'))}>
                {l.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
              </button>
              <button className="rounded p-1 hover:bg-border hover:text-danger" title="Delete" onClick={(e) => (e.stopPropagation(), deleteLayer(l.id))}>
                <Trash2 className="size-3.5" />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function GarmentTab({ projectId }: { projectId: string | null }) {
  const doc = useStudio((s) => s.doc);
  const build = useStudio((s) => s.build);
  const setFabric = useStudio((s) => s.setFabric);
  const setCustomModel = useStudio((s) => s.setCustomModel);
  const setTemplate = useStudio((s) => s.setTemplate);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const model = doc.customModel;
  const loadError = model ? customModelError(model) : undefined;
  const loading = !!model && build.templateId !== 'custom-model' && !loadError;
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError(await importGarmentModel(f, projectId).catch((e: Error) => e.message));
    setBusy(false);
  };
  return (
    <div>
      <Section title="Garment template">
        {model ? (
          <div className="rounded-lg border border-accent/40 bg-accent/5 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[12.5px] font-medium" title={model.name}>
                {model.name}
              </span>
              <Badge tone={loadError ? 'danger' : loading ? 'default' : 'success'}>{loadError ? 'Error' : loading ? 'Loading' : 'Imported'}</Badge>
            </div>
            <p className="mt-1 text-[11.5px] text-muted">{loadError ?? `${build.panels.length} printable piece${build.panels.length === 1 ? '' : 's'} from the model's UV layout.`}</p>
          </div>
        ) : (
          <div className="rounded-lg border border-accent/40 bg-accent/5 p-2.5">
            <div className="flex items-center gap-2">
              <Select data-testid="garment-template" className="h-7 flex-1 text-[12.5px] font-medium" value={doc.garmentTemplateId} onChange={(e) => setTemplate(e.target.value)} title="Garment type">
                {(['tops', 'outerwear', 'sportswear', 'bottoms', 'full-body', 'uniforms', 'accessories'] as const).map((c) => (
                  <optgroup key={c} label={`${c[0]!.toUpperCase()}${c.slice(1).replace('-', ' ')}`}>
                    {/* Ready garments first; the rest are listed but not selectable until their builder exists. */}
                    {[...GARMENT_TEMPLATES.filter((t) => t.category === c)].sort((a, b) => Number(b.status === 'available') - Number(a.status === 'available')).map((t) => (
                      <option key={t.id} value={t.id} disabled={t.status !== 'available'}>
                        {t.status === 'available' ? t.name : `${t.name} (soon)`}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
              <Badge tone="success">Parametric</Badge>
            </div>
            <p className="mt-1 text-[11.5px] text-muted">{build.panels.length} pieces from the measurement schema.</p>
          </div>
        )}
        <input ref={fileRef} type="file" accept=".glb,model/gltf-binary" hidden onChange={(e) => void importFile(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
        <div className="mt-2 flex gap-1.5">
          <Button size="sm" variant="secondary" className="flex-1" disabled={busy} onClick={() => fileRef.current?.click()} title="GLB from CLO3D, Marvelous Designer or Blender. Pieces named front / back / sleeve / collar … map automatically.">
            <Upload /> {busy ? 'Importing…' : 'Import 3D model'}
          </Button>
          {model && (
            <Button size="sm" variant="ghost" onClick={() => setCustomModel(null)} title="Back to the parametric garment">
              Parametric
            </Button>
          )}
        </div>
        {error && <p className="mt-1.5 text-[11.5px] text-danger">{error}</p>}
      </Section>
      {!model && <ReferenceSection projectId={projectId} />}
      <Section title="Fabric" actions={<span title="GSM = grams per m². Higher = thicker, more premium. Most brands start midweight or heavyweight cotton."><Palette className="size-3.5 text-faint" /></span>}>
        <FabricChooser />
      </Section>
    </div>
  );
}

/** Reference model (e.g. from Meshy): the garment takes its proportions and colour; shown beside or over it. */
function ReferenceSection({ projectId }: { projectId: string | null }) {
  const ref = useStudio((s) => s.doc.referenceModel);
  const mode = useStudio((s) => s.viewport.reference);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = useStudio.getState();
  const run = async (f: () => Promise<string | null | void>) => {
    setBusy(true);
    setError((await f().catch((e: Error) => e.message)) ?? null);
    setBusy(false);
  };
  return (
    <Section title="Reference model" actions={<span title="Import a 3D model (e.g. from Meshy). The garment copies its proportions and colour."><Info className="size-3.5 text-faint" /></span>}>
      <input ref={fileRef} type="file" accept=".glb,model/gltf-binary" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(() => importReferenceModel(f, projectId)); e.target.value = ''; }} />
      {ref ? (
        <div className="space-y-2" data-testid="reference">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[12.5px] font-medium" title={ref.name}>{ref.name}</span>
            <Button size="xs" variant="ghost" title="Remove the reference (the garment keeps its shape)" onClick={() => void s.setReference(null)}>
              Remove
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-1" data-testid="reference-mode">
            {(['beside', 'overlay', 'off'] as const).map((m) => (
              <button key={m} onClick={() => (s.setViewport({ reference: m }), s.requestView('front'))} className={cn('rounded-md border px-2 py-1 text-[11.5px] capitalize', mode === m ? 'border-accent/60 bg-accent/10 text-fg' : 'border-border text-muted hover:text-fg')}>
                {m === 'off' ? 'Hide' : m}
              </button>
            ))}
          </div>
          <Button size="sm" variant="secondary" className="w-full" disabled={busy} title="Copy its proportions again (for the current size) and its colour" onClick={() => void run(() => s.setReference(ref))}>
            {busy ? 'Matching…' : 'Match again'}
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="secondary" className="w-full" disabled={busy} onClick={() => fileRef.current?.click()} title="GLB from Meshy or any 3D tool">
          <Upload /> {busy ? 'Matching…' : 'Import reference'}
        </Button>
      )}
      {error && <p className="mt-1.5 text-[11.5px] text-danger">{error}</p>}
    </Section>
  );
}
