import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, Download, FileOutput, Loader2, Lock, RotateCcw, Trash2, Wand2 } from 'lucide-react';
import { roleHasPermission } from '@loomcad/shared-types';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { formatBytes } from '@loomcad/subscription-engine';
import { Badge, Button, Card, EmptyState, Select } from '@/components/ui';
import { PageHeader, usePlan } from '@/components/AppShell';
import { api, type ExportJobDto, type ServerExportFormat } from '@/lib/api';
import { useSession } from '@/lib/session';
import { handlePlanLimit, openUpgrade } from '@/lib/upgrade';
import { timeAgo } from '@/lib/utils';
import { useProjects } from './Projects';

export const FORMAT_LABEL: Record<string, string> = {
  'techpack-pdf': 'Tech pack (PDF)',
  'pattern-svg': 'Pattern (SVG)',
  'pattern-dxf': 'Pattern (DXF)',
  'measurements-csv': 'Measurements (CSV)',
  png: 'Mockup (PNG)',
  jpg: 'Mockup (JPG)',
  glb: '3D model (GLB)',
  gltf: '3D model (GLTF)',
};

const STATUS_TONE = { QUEUED: 'default', RUNNING: 'accent', SUCCEEDED: 'success', FAILED: 'danger', CANCELLED: 'default' } as const;

/** Feature gate per server format (mirrors apps/api/src/routes/exports.ts FEATURE). */
const GATE: Record<ServerExportFormat, 'techPacks' | 'patternExports' | null> = { 'techpack-pdf': 'techPacks', 'pattern-svg': 'patternExports', 'pattern-dxf': 'patternExports', 'measurements-csv': null };
const GATE_COPY = {
  techPacks: { limit: 'techPacks', title: 'Technical packs are a Premium feature', unlock: 'Tech pack PDF exports', message: 'Generate a manufacturing-ready tech pack with Premium.' },
  patternExports: { limit: 'patternExports', title: 'Pattern export is a Premium feature', unlock: 'SVG and DXF pattern exports', message: 'Download cut-ready pattern files with Premium.' },
};

export function useExports(projectId?: string) {
  const { currentOrg } = useSession();
  return useQuery({
    queryKey: ['exports', currentOrg?.organizationId, projectId ?? null],
    queryFn: () => api.exports(currentOrg!.organizationId, { projectId }),
    enabled: !!currentOrg,
    // Poll while anything is still being generated.
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 2000 : false),
  });
}

export function useQueueExport() {
  const qc = useQueryClient();
  const plan = usePlan();
  const m = useMutation({
    mutationFn: (v: { projectId: string; format: ServerExportFormat; views?: { front?: Blob; back?: Blob; side?: Blob } }) => api.queueExport(v.projectId, v.format, v.views),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['exports'] });
      void qc.invalidateQueries({ queryKey: ['billing'] });
    },
    onError: (e) => handlePlanLimit(e) || alert((e as Error).message),
  });
  const limits = plan.data?.usage.limits;
  const locked = (f: ServerExportFormat) => !!limits && !!GATE[f] && !limits[GATE[f]!];
  const queue = (projectId: string, format: ServerExportFormat, views?: { front?: Blob; back?: Blob; side?: Blob }) => {
    const g = GATE[format];
    if (g && locked(format)) return openUpgrade(GATE_COPY[g]);
    m.mutate({ projectId, format, views });
  };
  return { queue, locked, pending: m.isPending ? m.variables?.format : null };
}

export function QueueExportButtons({ projectId, formats = ['techpack-pdf', 'pattern-svg', 'pattern-dxf', 'measurements-csv'] }: { projectId: string; formats?: ServerExportFormat[] }) {
  const { queue, locked, pending } = useQueueExport();
  return (
    <div className="flex flex-wrap gap-1.5">
      {formats.map((f) => (
        <Button key={f} size="sm" variant="secondary" onClick={() => queue(projectId, f)} disabled={pending === f}>
          {pending === f ? <Loader2 className="animate-spin" /> : locked(f) ? <Lock /> : <FileOutput />}
          {FORMAT_LABEL[f]}
        </Button>
      ))}
    </div>
  );
}

export function ExportTable({ projectId, filter }: { projectId?: string; filter?: (j: ExportJobDto) => boolean }) {
  const q = useExports(projectId);
  const qc = useQueryClient();
  const { currentOrg } = useSession();
  const canWrite = !!currentOrg && roleHasPermission(currentOrg.role, 'project:write');
  const retry = useMutation({ mutationFn: api.retryExport, onSuccess: () => qc.invalidateQueries({ queryKey: ['exports'] }) });
  const del = useMutation({ mutationFn: api.deleteExport, onSuccess: () => (qc.invalidateQueries({ queryKey: ['exports'] }), qc.invalidateQueries({ queryKey: ['billing'] })) });
  const rows = (q.data ?? []).filter(filter ?? (() => true));
  if (q.isLoading) return <Card className="p-6 text-[12.5px] text-muted">Loading exports…</Card>;
  if (!rows.length)
    return (
      <Card>
        <EmptyState icon={<FileOutput />} title="No exports yet">
          Mockups exported from the studio and generated files appear here.
        </EmptyState>
      </Card>
    );
  return (
    <Card className="overflow-hidden">
      <table className="w-full text-[12.5px]">
        <thead className="border-b border-border bg-panel-2 text-left text-[11px] uppercase tracking-wide text-faint">
          <tr>
            <th className="px-3 py-2 font-medium">File</th>
            {!projectId && <th className="px-3 py-2 font-medium">Project</th>}
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Size</th>
            <th className="px-3 py-2 font-medium">Created</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((j) => (
            <tr key={j.id}>
              <td className="px-3 py-2">
                <div className="font-medium">{FORMAT_LABEL[j.format] ?? j.format}</div>
                <div className="max-w-[260px] truncate text-[11px] text-faint">{j.fileName ?? '—'}</div>
              </td>
              {!projectId && (
                <td className="px-3 py-2">
                  <Link to={`/app/projects/${j.projectId}`} className="hover:text-accent">
                    {j.projectName}
                  </Link>
                </td>
              )}
              <td className="px-3 py-2">
                <Badge tone={STATUS_TONE[j.status]}>
                  {(j.status === 'RUNNING' || j.status === 'QUEUED') && <Loader2 className="mr-1 size-3 animate-spin" />}
                  {j.status.toLowerCase()}
                </Badge>
                {j.error && <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-danger" title={j.error}>{j.error}</div>}
              </td>
              <td className="px-3 py-2 tabular-nums text-muted">{j.sizeBytes ? formatBytes(j.sizeBytes) : '—'}</td>
              <td className="px-3 py-2 text-muted">{timeAgo(j.createdAt)}</td>
              <td className="px-3 py-2">
                <div className="flex justify-end gap-1">
                  {j.downloadUrl && (
                    <a href={j.downloadUrl} download>
                      <Button size="xs" variant="secondary">
                        <Download /> Download
                      </Button>
                    </a>
                  )}
                  {j.status === 'FAILED' && canWrite && (
                    <Button size="xs" variant="ghost" onClick={() => retry.mutate(j.id)}>
                      <RotateCcw /> Retry
                    </Button>
                  )}
                  {canWrite && j.status !== 'RUNNING' && (
                    <Button size="icon-xs" variant="ghost" className="hover:text-danger" title="Delete" onClick={() => del.mutate(j.id)}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export function ExportsPage() {
  const [kind, setKind] = useState('');
  const plan = usePlan();
  const ex = plan.data?.usage.usage.exports;
  return (
    <div>
      <PageHeader title="Exports" description={ex ? `${ex.used} of ${ex.max} exports used this month.` : 'Mockups, pattern files, tech packs and 3D models.'} />
      <div className="space-y-4 px-8 py-6">
        <div className="flex items-center gap-2">
          <Select className="w-52" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Format">
            <option value="">All formats</option>
            {Object.entries(FORMAT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
          <span className="text-[12px] text-muted">
            Export PNG, JPG, GLB and GLTF from the{' '}
            <Link to="/app/projects" className="text-accent">
              studio
            </Link>
            .
          </span>
        </div>
        <ExportTable filter={kind ? (j) => j.format === kind : undefined} />
      </div>
    </div>
  );
}

export function TechPacksPage() {
  const projects = useProjects({ status: 'ACTIVE' });
  const { queue, locked, pending } = useQueueExport();
  return (
    <div>
      <PageHeader title="Technical Packs" description="Measurement sheet, graded size chart, pattern pieces, BOM, colourway, artwork placement and construction notes in one PDF." />
      <div className="space-y-6 px-8 py-6">
        {locked('techpack-pdf') && (
          <div className="flex items-center gap-3 rounded-lg border border-accent/30 bg-accent/5 px-4 py-3 text-[12.5px]">
            <Lock className="size-4 text-accent" />
            <span className="flex-1">Tech pack PDFs are included with Premium.</span>
            <Link to="/app/billing?upgrade=1">
              <Button size="sm">Upgrade</Button>
            </Link>
          </div>
        )}
        <section>
          <h2 className="mb-3 text-[14px] font-semibold">Generate for a project</h2>
          {projects.data?.length ? (
            <Card className="divide-y divide-border">
              {projects.data.map((p) => (
                <div key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{p.name}</div>
                    <div className="text-[11.5px] text-faint">
                      {GARMENT_TEMPLATES.find((t) => t.id === p.garmentTemplateId)?.name} · edited {timeAgo(p.updatedAt)}
                    </div>
                  </div>
                  <Link to={`/app/studio/${p.id}`} title="Open in studio">
                    <Button size="sm" variant="ghost">
                      <Wand2 />
                    </Button>
                  </Link>
                  <Button size="sm" variant="secondary" disabled={!!pending} onClick={() => queue(p.id, 'techpack-pdf')}>
                    {pending === 'techpack-pdf' ? <Loader2 className="animate-spin" /> : locked('techpack-pdf') ? <Lock /> : <ClipboardList />} Generate tech pack
                  </Button>
                </div>
              ))}
            </Card>
          ) : (
            <Card>
              <EmptyState icon={<ClipboardList />} title="No active projects">
                Create a project first.
              </EmptyState>
            </Card>
          )}
          <p className="mt-2 text-[11.5px] text-faint">Tip: generate from the studio’s Export menu to include front, back and side renders.</p>
        </section>
        <section>
          <h2 className="mb-3 text-[14px] font-semibold">Generated tech packs</h2>
          <ExportTable filter={(j) => j.format === 'techpack-pdf'} />
        </section>
      </div>
    </div>
  );
}
