import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Archive, Copy, History, Loader2, RotateCcw, Save, Shirt, Trash2, Wand2 } from 'lucide-react';
import { roleHasPermission, type ProjectStatus } from '@loomcad/shared-types';

const PROJECT_STATUSES: ProjectStatus[] = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'ARCHIVED'];
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { FABRICS } from '@loomcad/material-engine';
import { Badge, Button, Card, EmptyState, Input, Label, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { handlePlanLimit } from '@/lib/upgrade';
import { timeAgo } from '@/lib/utils';
import { STATUS_LABEL } from './Projects';
import { ExportTable, QueueExportButtons } from './Production';

export function ProjectDetailPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const id = projectId!;
  const { currentOrg } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['project', id], queryFn: () => api.project(id) });
  const versions = useQuery({ queryKey: ['versions', id], queryFn: () => api.versions(id) });
  const canWrite = !!currentOrg && roleHasPermission(currentOrg.role, 'project:write');
  const canDelete = !!currentOrg && roleHasPermission(currentOrg.role, 'project:delete');
  const [edit, setEdit] = useState<{ name: string; description: string } | null>(null);
  const [label, setLabel] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['project', id] });
    void qc.invalidateQueries({ queryKey: ['versions', id] });
    void qc.invalidateQueries({ queryKey: ['projects'] });
    void qc.invalidateQueries({ queryKey: ['billing'] });
  };
  const onError = (e: unknown) => handlePlanLimit(e) || alert((e as Error).message);
  const update = useMutation({ mutationFn: (b: { name?: string; description?: string | null; status?: ProjectStatus }) => api.updateProject(id, b), onSuccess: () => (setEdit(null), refresh()), onError });
  const snapshot = useMutation({ mutationFn: () => api.createVersion(id, label || undefined), onSuccess: () => (setLabel(''), refresh()), onError });
  const restore = useMutation({ mutationFn: (v: string) => api.restoreVersion(id, v), onSuccess: refresh, onError });
  const duplicate = useMutation({ mutationFn: () => api.duplicateProject(id), onSuccess: (p) => (refresh(), nav(`/app/projects/${p.id}`)), onError });
  const trash = useMutation({ mutationFn: () => api.deleteProject(id), onSuccess: () => (refresh(), nav('/app/projects')), onError });

  if (q.isLoading) return <div className="p-8 text-muted">Loading…</div>;
  if (q.error || !q.data) return <div className="p-8 text-danger">Could not load project: {(q.error as Error)?.message ?? 'not found'}</div>;
  const p = q.data;
  const doc = p.document;
  const tpl = GARMENT_TEMPLATES.find((t) => t.id === p.garmentTemplateId);
  const fabric = FABRICS.find((f) => f.id === doc?.fabricId);
  return (
    <div className="pb-12">
      <div className="border-b border-border px-8 pb-5 pt-6 pr-16">
        <Link to="/app/projects" className="mb-3 inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
          <ArrowLeft className="size-3" /> My Projects
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          {edit ? (
            <form className="flex max-w-xl flex-1 flex-col gap-2" onSubmit={(e) => (e.preventDefault(), update.mutate({ name: edit.name, description: edit.description || null }))}>
              <Input autoFocus required maxLength={120} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className="h-9 text-[15px]" />
              <Input maxLength={500} placeholder="Description" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
              <div className="flex gap-2">
                <Button type="submit" size="sm" disabled={update.isPending}>
                  Save
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div>
              <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-tight">
                {p.name}
                {canWrite && (
                  <button className="text-[12px] font-normal text-accent hover:underline" onClick={() => setEdit({ name: p.name, description: p.description ?? '' })}>
                    Edit
                  </button>
                )}
              </h1>
              <p className="mt-1 text-[13px] text-muted">{p.description || `${tpl?.name ?? p.garmentTemplateId} · created by ${p.createdBy.name}`}</p>
            </div>
          )}
          <div className="flex items-center gap-2">
            {canDelete && (
              <Button variant="ghost" onClick={() => trash.mutate()} title="Move to Trash">
                <Trash2 />
              </Button>
            )}
            <Button variant="secondary" onClick={() => duplicate.mutate()} disabled={duplicate.isPending}>
              <Copy /> Duplicate
            </Button>
            <Link to={`/app/studio/${p.id}`}>
              <Button>
                <Wand2 /> Open in studio
              </Button>
            </Link>
          </div>
        </div>
      </div>

      <div className="grid gap-6 px-8 py-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card className="grid overflow-hidden md:grid-cols-[260px_1fr]">
            <div className="flex aspect-square items-center justify-center bg-[radial-gradient(ellipse_at_center,#1a261f,#101814)]">
              {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" className="h-full w-full object-cover" /> : <Shirt className="size-12 text-border-strong" />}
            </div>
            <dl className="grid grid-cols-2 content-start gap-x-6 gap-y-4 p-5 text-[12.5px]">
              <Info label="Garment" value={tpl?.name ?? p.garmentTemplateId} />
              <Info label="Size / fit" value={doc ? `${doc.size} · ${doc.fit}` : '—'} />
              <Info label="Fabric" value={fabric?.name ?? doc?.fabricId ?? '—'} />
              <Info
                label="Colour"
                value={
                  doc ? (
                    <span className="flex items-center gap-1.5">
                      <span className="size-3 rounded-full border border-border-strong" style={{ background: doc.colorHex }} />
                      {doc.colorHex}
                    </span>
                  ) : (
                    '—'
                  )
                }
              />
              <Info label="Layers" value={doc ? String(doc.layers.length) : '0'} />
              <Info label="Last edited" value={timeAgo(p.updatedAt)} />
              <div className="col-span-2 space-y-1.5">
                <Label>Status</Label>
                <Select className="w-48" disabled={!canWrite || update.isPending} value={p.status} onChange={(e) => update.mutate({ status: e.target.value as ProjectStatus })}>
                  {PROJECT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </div>
            </dl>
          </Card>

          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">Exports</h2>
              <QueueExportButtons projectId={p.id} />
            </div>
            <ExportTable projectId={p.id} />
          </section>
        </div>

        <section>
          <h2 className="mb-3 flex items-center gap-2 text-[14px] font-semibold">
            <History className="size-4 text-muted" /> Version history
          </h2>
          <Card>
            {canWrite && (
              <form className="flex gap-2 border-b border-border p-3" onSubmit={(e) => (e.preventDefault(), snapshot.mutate())}>
                <Input placeholder="Label (optional)" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
                <Button type="submit" variant="secondary" disabled={snapshot.isPending || !doc}>
                  {snapshot.isPending ? <Loader2 className="animate-spin" /> : <Save />} Save version
                </Button>
              </form>
            )}
            <div className="max-h-[520px] divide-y divide-border overflow-y-auto">
              {versions.data?.length ? (
                versions.data.map((v, i) => (
                  <div key={v.id} className="flex items-center gap-3 px-3 py-2.5">
                    <span className="w-8 text-[11.5px] tabular-nums text-faint">v{v.number}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px]">
                        {v.label ?? 'Saved'}
                        {i === 0 && <Badge className="ml-2">Latest</Badge>}
                      </div>
                      <div className="text-[11px] text-faint">
                        {v.createdBy.name} · {timeAgo(v.createdAt)}
                      </div>
                    </div>
                    {canWrite && (
                      <Button size="xs" variant="ghost" disabled={restore.isPending} onClick={() => confirm(`Restore v${v.number}? Your current design is saved as a version first.`) && restore.mutate(v.id)}>
                        <RotateCcw /> Restore
                      </Button>
                    )}
                  </div>
                ))
              ) : (
                <EmptyState icon={<History />} title="No versions yet">
                  Versions are created when you save in the studio and automatically while you work.
                </EmptyState>
              )}
            </div>
          </Card>
          {p.status !== 'ARCHIVED' && canWrite && (
            <Button variant="ghost" className="mt-3" onClick={() => update.mutate({ status: 'ARCHIVED' })}>
              <Archive /> Archive project
            </Button>
          )}
        </section>
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-faint">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}
