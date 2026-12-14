import { useCallback, useEffect, useRef, useState } from 'react';
import { downscale } from '@/lib/images';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Loader2, RotateCcw, Save } from 'lucide-react';
import { defaultDesignDocument } from '@loomcad/garment-engine';
import { roleHasPermission } from '@loomcad/shared-types';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Studio } from '@/studio/Studio';
import { useStudio } from '@/studio/store';
import { bridge } from '@/studio/bridge';
import { captureMockup } from '@/studio/actions';
import { ApiOfflineError } from '@/lib/api';
import { handlePlanLimit } from '@/lib/upgrade';
import { timeAgo } from '@/lib/utils';
import { StudioSkeleton } from '@/components/Skeleton';
import { Badge, Button, Dialog, DialogContent, Input } from '@/components/ui';
import { clearPendingSave, flushSaves, pendingSave, queueSave, useOnline } from '@/lib/offline';

/** Quiet time after the last edit before an autosave is sent. */
const AUTOSAVE_MS = 4000;

/** Local, account-free studio session (nothing is persisted server-side). */
export function LocalStudioPage() {
  const { session } = useSession();
  useEffect(() => {
    useStudio.getState().load(defaultDesignDocument('tshirt-classic'));
    useStudio.getState().requestView('reset');
  }, []);
  return <Studio title="Untitled T-shirt" subtitle="Local session: create a project to save your work" backTo={session ? '/app' : '/'} projectId={null} />;
}

/** Saved versions: label the current design as a version, or restore an earlier one. */
function VersionsButton({ projectId, onSave, onRestored }: { projectId: string; onSave: () => Promise<boolean>; onRestored: () => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const versions = useQuery({ queryKey: ['versions', projectId], queryFn: () => api.versions(projectId), enabled: open });
  const create = useMutation({
    mutationFn: async () => {
      // A version snapshots the stored design: save pending edits first.
      if (useStudio.getState().dirty && !(await onSave())) throw new Error('Save failed');
      return api.createVersion(projectId, label.trim() || undefined);
    },
    onSuccess: () => (setLabel(''), qc.invalidateQueries({ queryKey: ['versions', projectId] }), qc.invalidateQueries({ queryKey: ['project', projectId] })),
  });
  const restore = useMutation({
    mutationFn: (versionId: string) => api.restoreVersion(projectId, versionId),
    onSuccess: () => (setOpen(false), onRestored()),
  });
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} title="Version history">
        <History /> Versions
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Version history" description="Autosave keeps checkpoints as you work. Restoring keeps the current design as a version too.">
          <form
            className="mb-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Input placeholder="Version name, e.g. Sample 1" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save version
            </Button>
          </form>
          {create.error && !handlePlanLimit(create.error) && <p className="mb-2 text-[12px] text-danger">{(create.error as Error).message}</p>}
          <div className="max-h-[360px] divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {versions.isLoading && <div className="p-4 text-[12px] text-muted">Loading…</div>}
            {versions.data?.length === 0 && <div className="p-4 text-[12px] text-muted">No versions yet.</div>}
            {versions.data?.map((v) => (
              <div key={v.id} className="flex items-center gap-3 px-3 py-2 text-[12.5px]">
                <span className="w-8 shrink-0 tabular-nums text-faint">v{v.number}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate">{v.label ?? 'Untitled version'}</div>
                  <div className="text-[11px] text-faint">
                    {v.createdBy.name} · {timeAgo(v.createdAt)}
                  </div>
                </div>
                {v.label === 'Autosave' && <Badge>auto</Badge>}
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={restore.isPending}
                  onClick={() => {
                    if (useStudio.getState().dirty && !confirm('Restore this version? Unsaved changes will be lost.')) return;
                    restore.mutate(v.id);
                  }}
                >
                  {restore.isPending && restore.variables === v.id ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restore
                </Button>
              </div>
            ))}
          </div>
          {restore.error && <p className="mt-2 text-[12px] text-danger">{(restore.error as Error).message}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Project-backed studio: loads the stored DesignDocument, autosaves edits and saves a thumbnail on manual saves. */
export function ProjectStudioPage() {
  const { id } = useParams<{ id: string }>();
  const { currentOrg } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['project', id], queryFn: () => api.project(id!), enabled: !!id, refetchOnWindowFocus: false });
  const profile = useQuery({ queryKey: ['profile'], queryFn: api.profile, staleTime: 60_000 });
  const autosaveOn = profile.data?.preferences.autosave !== false;
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<{ at: number; auto: boolean } | null>(null);
  const inFlight = useRef(false);
  const online = useOnline();

  useEffect(() => {
    if (q.data && loadedId !== q.data.id) {
      const data = q.data;
      // A save made offline (not yet sent) is newer than the server copy: reopen that one.
      void pendingSave(data.id).then((p) => {
        useStudio.getState().load(p?.document ?? data.document ?? defaultDesignDocument(data.garmentTemplateId));
        if (p) useStudio.setState({ dirty: true });
        useStudio.getState().requestView('reset');
        setLoadedId(data.id);
      });
    }
  }, [q.data, loadedId]);

  // Back online: send saves made while offline.
  useEffect(() => {
    if (!online) return;
    void flushSaves((p) => api.updateProject(p.projectId, { document: p.document }).then(() => undefined)).then((ids) => {
      if (!ids.length) return;
      if (id && ids.includes(id)) {
        useStudio.getState().markSaved();
        setSaveError(null);
      }
      void qc.invalidateQueries({ queryKey: ['projects'] });
    });
  }, [online, id, qc]);

  const canWrite = !!currentOrg && roleHasPermission(currentOrg.role, 'project:write');

  /** Returns true when the design reached the server. */
  const persist = useCallback(
    async (auto: boolean): Promise<boolean> => {
      if (!id || !canWrite || inFlight.current) return false;
      inFlight.current = true;
      setSaving(true);
      setSaveError(null);
      const doc = useStudio.getState().doc;
      try {
        await api.updateProject(id, { document: doc, autosave: auto });
        await clearPendingSave(id);
        // Edits made while the request was in flight stay unsaved.
        if (useStudio.getState().doc === doc) useStudio.getState().markSaved();
        setLastSaved({ at: Date.now(), auto });
        if (!auto) {
          // Thumbnail from a clean render of the current view (autosaves skip it: capturing hides the handles for a frame).
          const url = await captureMockup({ transparent: false });
          // Cards show it at ~220 px: a 640 px rendition instead of the full-resolution render.
          const full = await createImageBitmap(await (await fetch(url)).blob());
          const blob = (await downscale(full, 640, 'image/png')) ?? (await (await fetch(url)).blob());
          full.close();
          await api.uploadThumbnail(id, blob).catch(() => {});
        }
        void qc.invalidateQueries({ queryKey: ['projects'] });
        return true;
      } catch (e) {
        if (e instanceof ApiOfflineError || !navigator.onLine) {
          // Offline: keep the save on this device and send it when the connection returns.
          await queueSave(id, doc);
          setSaveError('Offline: saved on this device, will sync when back online');
        } else if (handlePlanLimit(e)) setSaveError('Not saved: plan limit reached');
        else setSaveError((e as Error).message);
        return false;
      } finally {
        inFlight.current = false;
        setSaving(false);
      }
    },
    [id, canWrite, qc],
  );
  const save = useCallback(async () => void (await persist(false)), [persist]);

  // Autosave: a few seconds after the last edit, never in the middle of a drag.
  useEffect(() => {
    if (!canWrite || !autosaveOn || !loadedId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(function tick() {
        const s = useStudio.getState();
        if (!s.dirty) return;
        if (bridge.interacting || s.drag || inFlight.current || !navigator.onLine) {
          timer = setTimeout(tick, 1000);
          return;
        }
        void persist(true);
      }, AUTOSAVE_MS);
    };
    const unsub = useStudio.subscribe((s, prev) => {
      if (s.doc !== prev.doc && s.dirty) arm();
    });
    if (useStudio.getState().dirty) arm();
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, [canWrite, autosaveOn, loadedId, persist]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (useStudio.getState().dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);

  if (q.isLoading || (q.data && loadedId !== q.data.id)) return <StudioSkeleton />;
  if (q.error || !q.data) return <div className="p-8 text-danger">Could not load project: {(q.error as Error)?.message ?? 'not found'}</div>;
  const status = lastSaved ? `${lastSaved.auto ? 'Autosaved' : 'Saved'} ${timeAgo(new Date(lastSaved.at).toISOString())}` : canWrite ? (autosaveOn ? 'Autosave on' : 'Autosave off') : 'Read-only';
  return (
    <Studio
      title={q.data.name}
      subtitle={`${status} · ${q.data.versionCount} version${q.data.versionCount === 1 ? '' : 's'}`}
      backTo="/app/projects"
      projectId={canWrite ? q.data.id : null}
      onSave={canWrite ? save : undefined}
      saving={saving}
      saveError={saveError}
      headerActions={
        canWrite && (
          <VersionsButton
            projectId={q.data.id}
            onSave={() => persist(false)}
            onRestored={() => {
              // Reload the studio from the restored server copy (not the cached one).
              void q.refetch().then(() => {
                useStudio.setState({ dirty: false });
                setLoadedId(null);
              });
            }}
          />
        )
      }
    />
  );
}
