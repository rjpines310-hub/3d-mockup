import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Box, ClipboardList, Download, FileOutput, ImageIcon, Loader2, Lock } from 'lucide-react';
import { Button, Dialog, DialogContent } from '@/components/ui';
import { usePlan } from '@/components/AppShell';
import { api, type ServerExportFormat } from '@/lib/api';
import { handlePlanLimit, openUpgrade } from '@/lib/upgrade';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { FORMAT_LABEL, useQueueExport } from '@/pages/Production';
import { captureMockup, captureViews, encodeCapture } from './actions';
import { exportGarment3D } from './export3d';
import { useStudio } from './store';

const FREE_MAX_PX = 1600;
const MODEL_GATE = { limit: 'modelExports', title: '3D export is a Premium feature', unlock: 'GLB and GLTF exports', message: 'Download the garment as a 3D model for AR, games and other tools.' };

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Section({ icon: Icon, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-border pt-3 first:border-0 first:pt-0">
      <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold">
        <Icon className="size-3.5 text-accent" /> {title}
      </div>
      {children}
    </section>
  );
}

/**
 * Studio exports. In a project every file is recorded on the server (counted against the plan, listed
 * under Exports) before it downloads; the server checks the plan, so a 402 opens the upgrade modal
 * instead. A local session downloads directly.
 */
export function ExportDialog({ open, onOpenChange, title, projectId, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; projectId: string | null; onSave?: () => Promise<void> }) {
  const { currentOrg } = useSession();
  const plan = usePlan();
  const qc = useQueryClient();
  const limits = plan.data?.usage.limits;
  const maxPx = limits?.maxExportPx ?? FREE_MAX_PX;
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const [transparent, setTransparent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const server = useQueueExport();
  const base = title.replace(/[^\w-]+/g, '_') || 'mockup';
  const inProject = !!projectId && !!currentOrg;

  const run = async (key: string, f: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await f();
    } catch (e) {
      if (!handlePlanLimit(e)) setError((e as Error).message);
      else onOpenChange(false);
    } finally {
      setBusy(null);
    }
  };

  const record = async (fmt: 'png' | 'jpg' | 'glb' | 'gltf', blob: Blob) => {
    if (!inProject) return;
    await api.recordRender(projectId!, fmt, blob);
    void qc.invalidateQueries({ queryKey: ['exports'] });
    void qc.invalidateQueries({ queryKey: ['billing'] });
  };

  const image = () =>
    run('image', async () => {
      const url = await captureMockup({ transparent: format === 'png' && transparent });
      const { blob, width, height } = await encodeCapture(url, format, maxPx);
      await record(format, blob);
      setPreview(URL.createObjectURL(blob));
      save(blob, `${base}.${format}`);
      setNote(`${width} × ${height} px${inProject ? ' · saved to Exports' : ''}`);
    });

  const model = (fmt: 'glb' | 'gltf') => {
    if (limits && !limits.modelExports) return openUpgrade(MODEL_GATE);
    return run(fmt, async () => {
      const blob = await exportGarment3D(fmt);
      await record(fmt, blob);
      save(blob, `${base}.${fmt}`);
      setNote(`${FORMAT_LABEL[fmt]} · ${(blob.size / 1024 / 1024).toFixed(1)} MB${inProject ? ' · saved to Exports' : ''}`);
    });
  };

  const production = (f: ServerExportFormat) => {
    if (!projectId) return;
    if (server.locked(f)) return server.queue(projectId, f);
    return run(f, async () => {
      // Server files are generated from the stored design: save pending edits first.
      if (useStudio.getState().dirty) await onSave?.();
      server.queue(projectId, f, f === 'techpack-pdf' ? await captureViews(maxPx) : undefined);
      setNote(`${FORMAT_LABEL[f]} queued: it appears in Exports in a few seconds.`);
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (onOpenChange(o), o || (setPreview(null), setNote(null), setError(null)))}>
      <DialogContent title="Export" description="Mockups render the current camera view without selection handles, grid or zone guides.">
        <div className="space-y-4">
          <Section icon={ImageIcon} title="Mockup image">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-0.5 rounded-lg border border-border p-0.5">
                {(['png', 'jpg'] as const).map((f) => (
                  <button key={f} onClick={() => setFormat(f)} className={cn('h-7 rounded-md px-2.5 text-[11.5px] font-semibold uppercase', f === format ? 'bg-accent text-on-accent' : 'text-muted hover:text-fg')}>
                    {f}
                  </button>
                ))}
              </div>
              <label className={cn('flex items-center gap-2 text-[12.5px]', format === 'jpg' && 'opacity-40')}>
                <input type="checkbox" checked={transparent && format === 'png'} disabled={format === 'jpg'} onChange={(e) => setTransparent(e.target.checked)} />
                Transparent background
              </label>
              <Button className="ml-auto" onClick={() => void image()} disabled={!!busy}>
                {busy === 'image' ? <Loader2 className="animate-spin" /> : <Download />} Download {format.toUpperCase()}
              </Button>
            </div>
            <p className="mt-1.5 text-[11px] text-faint">
              Long edge up to {maxPx} px on your plan.
              {limits && maxPx < 4096 && (
                <>
                  {' '}
                  <button className="text-accent hover:underline" onClick={() => openUpgrade({ limit: 'exportResolution', title: 'Export at up to 4096 px', unlock: 'High-resolution mockups', message: `Your plan exports up to ${maxPx} px.` })}>
                    Higher resolution
                  </button>
                </>
              )}
            </p>
            {preview && <img src={preview} alt="Exported mockup" className="checker mt-2 max-h-52 w-full rounded-md border border-border object-contain" />}
          </Section>

          <Section icon={Box} title="3D model">
            {inProject ? (
              <div className="flex gap-2">
                {(['glb', 'gltf'] as const).map((f) => (
                  <Button key={f} size="sm" variant="secondary" onClick={() => void model(f)} disabled={!!busy}>
                    {busy === f ? <Loader2 className="animate-spin" /> : limits && !limits.modelExports ? <Lock /> : <Box />} {f.toUpperCase()}
                  </Button>
                ))}
                <span className="self-center text-[11px] text-faint">Colours and artwork baked into the texture.</span>
              </div>
            ) : (
              <p className="text-[11.5px] text-muted">Save this design as a project to export GLB or GLTF.</p>
            )}
          </Section>

          <Section icon={ClipboardList} title="Production files">
            {inProject ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {(['techpack-pdf', 'pattern-svg', 'pattern-dxf', 'measurements-csv'] as const).map((f) => (
                    <Button key={f} size="sm" variant="secondary" onClick={() => void production(f)} disabled={!!busy || server.pending === f}>
                      {busy === f || server.pending === f ? <Loader2 className="animate-spin" /> : server.locked(f) ? <Lock /> : <FileOutput />}
                      {FORMAT_LABEL[f]}
                    </Button>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-faint">
                  Generated from the saved design; the tech pack includes front, back and side renders.{' '}
                  <Link to="/app/exports" className="text-accent hover:underline">
                    Open Exports
                  </Link>
                </p>
              </>
            ) : (
              <p className="text-[11.5px] text-muted">Tech packs and pattern files are generated from a saved project.</p>
            )}
          </Section>

          {(note || error) && <p className={cn('text-[12px]', error ? 'text-danger' : 'text-success')}>{error ?? note}</p>}
          <div className="flex justify-end">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
