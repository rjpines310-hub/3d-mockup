import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'motion/react';
import { Box, Download, Folder, FolderPlus, ImageIcon, Loader2, Pencil, Search, Trash2, Upload } from 'lucide-react';
import { roleHasPermission } from '@loomcad/shared-types';
import { formatBytes } from '@loomcad/subscription-engine';
import { Badge, Button, Card, EmptyState, Input, Select } from '@/components/ui';
import { PageHeader } from '@/components/AppShell';
import { api } from '@/lib/api';
import { ASSET_KINDS, type AssetKind, type LibraryAssetDto } from '@/lib/types';
import { assetImg, renditionsFor } from '@/lib/images';
import { useSession } from '@/lib/session';
import { handlePlanLimit, isPlanLimit } from '@/lib/upgrade';
import { cn, timeAgo } from '@/lib/utils';
import { errorText } from './Auth';

const KIND_LABEL: Record<AssetKind, string> = { LOGO: 'Logos', ARTWORK: 'Artwork', TEXTURE: 'Textures', PATTERN: 'Patterns', FABRIC: 'Fabric swatches', REFERENCE: 'References', MODEL: '3D models' };

async function imageMeta(file: File): Promise<{ width: number; height: number; img?: HTMLImageElement }> {
  if (!file.type.startsWith('image/')) return { width: 0, height: 0 };
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, img };
  } catch {
    return { width: 0, height: 0 };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

export function AssetLibraryPage() {
  const { currentOrg } = useSession();
  const orgId = currentOrg?.organizationId;
  const qc = useQueryClient();
  const canWrite = !!currentOrg && roleHasPermission(currentOrg.role, 'project:write');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<AssetKind | ''>('');
  const [folder, setFolder] = useState<string>('');
  const [uploadKind, setUploadKind] = useState<AssetKind>('ARTWORK');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: ['library', orgId, search, kind, folder], queryFn: () => api.library(orgId!, { search, kind: kind || undefined, folderId: folder || undefined }), enabled: !!orgId });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['library'] });
    void qc.invalidateQueries({ queryKey: ['billing'] });
  };
  const newFolder = useMutation({ mutationFn: (name: string) => api.createFolder(orgId!, name), onSuccess: refresh, onError: (e) => setErrors([errorText(e)]) });
  const delFolder = useMutation({ mutationFn: api.deleteFolder, onSuccess: () => (setFolder(''), refresh()) });
  const upload = async (files: FileList | File[]) => {
    setErrors([]);
    for (const file of Array.from(files)) {
      setBusy((n) => n + 1);
      try {
        const meta = await imageMeta(file);
        const r = meta.img ? await renditionsFor(file, meta.img) : {};
        await api.uploadLibraryAsset(orgId!, file, { name: file.name, width: meta.width, height: meta.height, folderId: folder && folder !== 'none' ? folder : null, kind: file.name.toLowerCase().endsWith('.glb') ? 'MODEL' : uploadKind }, r);
      } catch (e) {
        if (isPlanLimit(e)) {
          handlePlanLimit(e);
          break;
        }
        setErrors((x) => [...x, `${file.name}: ${errorText(e)}`]);
      } finally {
        setBusy((n) => n - 1);
      }
    }
    refresh();
  };
  const [drag, setDrag] = useState(false);
  const st = q.data?.storage;
  const pct = st ? Math.min(100, (st.used / st.max) * 100) : 0;
  return (
    <div
      onDragOver={(e) => (e.preventDefault(), canWrite && setDrag(true))}
      onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (canWrite && e.dataTransfer.files.length) void upload(e.dataTransfer.files);
      }}
      className="relative min-h-full"
    >
      <PageHeader
        title="Asset Library"
        description="Logos, artwork, textures and references shared by every project in this workspace."
        actions={
          canWrite && (
            <>
              <Select className="w-36" value={uploadKind} onChange={(e) => setUploadKind(e.target.value as AssetKind)} aria-label="Upload as">
                {ASSET_KINDS.filter((k) => k !== 'MODEL').map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </Select>
              <input ref={fileRef} type="file" multiple accept="image/png,image/jpeg,image/webp,image/svg+xml,.glb" className="hidden" onChange={(e) => (e.target.files && void upload(e.target.files), (e.target.value = ''))} />
              <Button onClick={() => fileRef.current?.click()} disabled={busy > 0}>
                {busy > 0 ? <Loader2 className="animate-spin" /> : <Upload />} Upload
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-6 px-8 py-6 lg:grid-cols-[220px_1fr]">
        <aside className="space-y-5">
          {st && (
            <Card className="p-3">
              <div className="flex justify-between text-[12px]">
                <span className="text-muted">Storage</span>
                <span className="tabular-nums">
                  {formatBytes(st.used)} / {formatBytes(st.max)}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
                <motion.div className={cn('h-full rounded-full', pct >= 90 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-accent')} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.8 }} />
              </div>
              <div className="mt-1.5 text-[11px] text-faint">Files up to {formatBytes(st.maxUploadBytes)}</div>
            </Card>
          )}
          <div>
            <div className="mb-1.5 flex items-center justify-between px-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">
              Folders
              {canWrite && (
                <button title="New folder" className="text-muted hover:text-fg" onClick={() => {
                  const n = prompt('Folder name');
                  if (n?.trim()) newFolder.mutate(n.trim());
                }}>
                  <FolderPlus className="size-3.5" />
                </button>
              )}
            </div>
            {[{ id: '', name: 'All assets' }, { id: 'none', name: 'Unfiled' }, ...(q.data?.folders ?? [])].map((f) => (
              <div key={f.id} className={cn('group flex h-8 items-center gap-2 rounded-md px-2 text-[12.5px] text-muted hover:bg-elevated hover:text-fg', folder === f.id && 'bg-elevated text-fg')}>
                <button className="flex min-w-0 flex-1 items-center gap-2" onClick={() => setFolder(f.id)}>
                  <Folder className="size-3.5 shrink-0" />
                  <span className="truncate">{f.name}</span>
                  {'count' in f && <span className="ml-auto text-[11px] text-faint">{(f as { count?: number }).count}</span>}
                </button>
                {canWrite && f.id && f.id !== 'none' && (
                  <button className="opacity-0 hover:text-danger group-hover:opacity-100" title="Delete folder (assets move to Unfiled)" onClick={() => confirm(`Delete folder “${f.name}”? Its assets move to Unfiled.`) && delFolder.mutate(f.id)}>
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </aside>
        <div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="absolute left-2.5 top-2.5 size-3.5 text-faint" />
              <Input className="pl-8" placeholder="Search assets" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Button size="sm" variant="toggle" active={kind === ''} onClick={() => setKind('')}>
              All
            </Button>
            {ASSET_KINDS.map((k) => (
              <Button key={k} size="sm" variant="toggle" active={kind === k} onClick={() => setKind(k)}>
                {KIND_LABEL[k]}
              </Button>
            ))}
          </div>
          {errors.length > 0 && (
            <div className="mb-4 space-y-1 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
              {errors.map((e) => (
                <div key={e}>{e}</div>
              ))}
            </div>
          )}
          {q.isLoading ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="aspect-square animate-pulse rounded-xl bg-panel" />
              ))}
            </div>
          ) : q.data?.assets.length ? (
            <motion.div layout className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-3">
              <AnimatePresence>
                {q.data.assets.map((a, i) => (
                  <AssetCard key={a.id} a={a} i={i} folders={q.data!.folders} canWrite={canWrite} onChange={refresh} />
                ))}
              </AnimatePresence>
            </motion.div>
          ) : (
            <Card>
              <EmptyState icon={<ImageIcon />} title={search || kind ? 'No matching assets' : 'Your library is empty'}>
                {canWrite ? 'Drop PNG, JPG, WebP, SVG or GLB files here, or use Upload.' : 'Nothing has been uploaded yet.'}
              </EmptyState>
            </Card>
          )}
        </div>
      </div>
      <AnimatePresence>
        {drag && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent bg-accent/10 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-2 text-accent">
              <Upload className="size-8" />
              <span className="text-[14px] font-semibold">Drop to upload to the library</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AssetCard({ a, i, folders, canWrite, onChange }: { a: LibraryAssetDto; i: number; folders: { id: string; name: string }[]; canWrite: boolean; onChange: () => void }) {
  const update = useMutation({ mutationFn: (b: { name?: string; folderId?: string | null; kind?: string }) => api.updateAsset(a.id, b), onSuccess: onChange });
  const del = useMutation({ mutationFn: () => api.deleteAsset(a.id), onSuccess: onChange });
  const isImage = a.mimeType.startsWith('image/');
  return (
    <motion.div layout initial={{ opacity: 0, scale: 0.95, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }} transition={{ duration: 0.3, delay: Math.min(i, 12) * 0.025 }}>
      <Card className="group overflow-hidden">
        <div className="checker relative flex aspect-square items-center justify-center overflow-hidden">
          {isImage ? <img {...assetImg(a, 200)} alt={a.name} className="max-h-full max-w-full object-contain transition duration-300 group-hover:scale-105" /> : <Box className="size-10 text-faint" />}
          <div className="absolute right-1.5 top-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100">
            <a href={`${a.url}?download=1`} title="Download" className="rounded-md bg-panel/90 p-1 text-muted hover:text-fg">
              <Download className="size-3.5" />
            </a>
            {canWrite && (
              <>
                <button title="Rename" className="rounded-md bg-panel/90 p-1 text-muted hover:text-fg" onClick={() => {
                  const n = prompt('Rename asset', a.name);
                  if (n?.trim() && n !== a.name) update.mutate({ name: n.trim() });
                }}>
                  <Pencil className="size-3.5" />
                </button>
                <button title="Delete" className="rounded-md bg-panel/90 p-1 text-muted hover:text-danger" onClick={() => confirm(`Delete “${a.name}”? Designs already using it keep their copy.`) && del.mutate()}>
                  <Trash2 className="size-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
        <div className="space-y-1.5 p-2.5">
          <div className="truncate text-[12px] font-medium" title={a.name}>
            {a.name}
          </div>
          <div className="flex items-center gap-1.5 text-[10.5px] text-faint">
            <Badge className="h-4 px-1 text-[9px]">{a.kind.toLowerCase()}</Badge>
            {formatBytes(a.sizeBytes)} · {timeAgo(a.createdAt)}
          </div>
          {canWrite && (
            <Select className="h-6 text-[11px]" value={a.folderId ?? ''} onChange={(e) => update.mutate({ folderId: e.target.value || null })} aria-label="Folder">
              <option value="">Unfiled</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          )}
        </div>
      </Card>
    </motion.div>
  );
}
