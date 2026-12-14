import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { formatBytes } from '@loomcad/subscription-engine';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { Button, Select } from '@/components/ui';
import { BarList, ChartCard, StatTile, compact } from '@/components/charts';
import { adminApi } from '@/lib/adminApi';
import { timeAgo } from '@/lib/utils';
import { AdminHeader, StatusBadge, Table, Th, errText, fmtDate, useAdminRole } from './shared';

const templateName = (id: string) => GARMENT_TEMPLATES.find((t) => t.id === id)?.name ?? id;
const FORMAT: Record<string, string> = { 'techpack-pdf': 'Tech pack', 'pattern-svg': 'Pattern SVG', 'pattern-dxf': 'Pattern DXF', 'measurements-csv': 'Measurements CSV', png: 'PNG', jpg: 'JPG', glb: 'GLB', gltf: 'GLTF' };

export function AdminOperationsPage() {
  const qc = useQueryClient();
  const { isAdmin } = useAdminRole();
  const projects = useQuery({ queryKey: ['admin', 'projects'], queryFn: adminApi.projects });
  const storage = useQuery({ queryKey: ['admin', 'storage'], queryFn: adminApi.storage });
  const [status, setStatus] = useState('');
  const jobs = useQuery({ queryKey: ['admin', 'jobs', status], queryFn: () => adminApi.jobs(status || undefined), refetchInterval: (q) => (q.state.data?.counts.QUEUED || q.state.data?.counts.RUNNING ? 3000 : false) });
  const retry = useMutation({ mutationFn: adminApi.retryJob, onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'jobs'] }) });
  const p = projects.data, s = storage.data;
  return (
    <div>
      <AdminHeader title="Projects & storage" description="Aggregates only. Project names, designs, thumbnails and artwork stay private to each customer." />
      {(projects.error || storage.error) && <p className="px-8 pt-4 text-[12.5px] text-danger">{errText(projects.error ?? storage.error)}</p>}
      <div className="grid grid-cols-2 gap-4 px-8 py-6 xl:grid-cols-4">
        <StatTile label="Projects" value={p ? compact(p.total) : '–'} sub={p ? `${compact(p.trashed)} in trash` : undefined} />
        <StatTile label="Saved versions" value={p ? compact(p.versions) : '–'} />
        <StatTile label="Artwork storage" value={s ? formatBytes(s.assets.bytes) : '–'} sub={s ? `${compact(s.assets.count)} files` : undefined} />
        <StatTile label="Export files" value={s ? formatBytes(s.exports.bytes) : '–'} sub={s ? `${compact(s.exports.count)} files` : undefined} />
      </div>
      <div className="grid gap-4 px-8 pb-6 xl:grid-cols-3">
        <ChartCard title="Projects by garment">
          <BarList rows={(p?.byTemplate ?? []).map((t) => ({ label: templateName(t.templateId), value: t.count }))} />
        </ChartCard>
        <ChartCard title="Storage by workspace" subtitle="Top 20 by artwork bytes">
          <BarList rows={(s?.byWorkspace ?? []).slice(0, 8).map((w) => ({ label: w.workspace, value: w.bytes, hint: `${w.count} files` }))} format={formatBytes} />
        </ChartCard>
        <ChartCard title="Upload sizes" subtitle="Artwork files by size">
          <BarList rows={['< 100 KB', '100 KB – 1 MB', '1 – 5 MB', '5 – 15 MB', '> 15 MB'].map((b) => ({ label: b, value: s?.sizeBuckets.find((x) => x.bucket === b)?.count ?? 0 })).filter((r) => s)} />
        </ChartCard>
      </div>
      <div className="grid gap-6 px-8 pb-6 xl:grid-cols-2">
        <section>
          <h2 className="mb-3 text-[14px] font-semibold">Recently created projects</h2>
          <Table>
            <thead className="border-b border-border">
              <tr>
                <Th>Workspace</Th>
                <Th>Garment</Th>
                <Th>Status</Th>
                <Th right>Versions</Th>
                <Th right>Exports</Th>
                <Th>Updated</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {p?.recent.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2">{r.workspace}</td>
                  <td className="px-3 py-2 text-muted">{templateName(r.templateId)}</td>
                  <td className="px-3 py-2">
                    <StatusBadge s={r.status} />
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.versions}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.exports}</td>
                  <td className="px-3 py-2 text-muted">{timeAgo(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
        <section>
          <h2 className="mb-3 text-[14px] font-semibold">Largest files</h2>
          <Table>
            <thead className="border-b border-border">
              <tr>
                <Th>Workspace</Th>
                <Th>Type</Th>
                <Th right>Size</Th>
                <Th>Uploaded</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {s?.largest.map((a) => (
                <tr key={a.id}>
                  <td className="px-3 py-2">{a.workspace}</td>
                  <td className="px-3 py-2 text-muted">{a.mimeType}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatBytes(a.sizeBytes)}</td>
                  <td className="px-3 py-2 text-muted">{fmtDate(a.createdAt)}</td>
                </tr>
              ))}
              {s && !s.largest.length && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-muted">
                    No uploads yet.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
        </section>
      </div>
      <section className="px-8 pb-10">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold">Export jobs</h2>
          <div className="flex items-center gap-2 text-[12px] text-muted">
            {Object.entries(jobs.data?.counts ?? {}).map(([k, v]) => (
              <span key={k}>
                {k.toLowerCase()} <span className="tabular-nums text-fg">{v}</span>
              </span>
            ))}
            <Select className="w-32" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Job status">
              <option value="">All jobs</option>
              <option value="FAILED">Failed</option>
              <option value="QUEUED">Queued</option>
              <option value="RUNNING">Running</option>
              <option value="SUCCEEDED">Succeeded</option>
            </Select>
          </div>
        </div>
        {retry.error && <p className="mb-2 text-[12px] text-danger">{errText(retry.error)}</p>}
        <Table>
          <thead className="border-b border-border">
            <tr>
              <Th>Workspace</Th>
              <Th>Format</Th>
              <Th>Status</Th>
              <Th right>Attempts</Th>
              <Th right>Size</Th>
              <Th>Created</Th>
              <Th />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {jobs.data?.jobs.map((j) => (
              <tr key={j.id}>
                <td className="px-3 py-2">{j.workspace}</td>
                <td className="px-3 py-2 text-muted">{FORMAT[j.format] ?? j.format}</td>
                <td className="px-3 py-2">
                  <StatusBadge s={j.status} />
                  {j.error && <div className="max-w-[260px] truncate text-[11px] text-danger">{j.error}</div>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{j.attempts}</td>
                <td className="px-3 py-2 text-right tabular-nums">{j.sizeBytes ? formatBytes(j.sizeBytes) : '—'}</td>
                <td className="px-3 py-2 text-muted">{timeAgo(j.createdAt)}</td>
                <td className="px-3 py-2 text-right">
                  {isAdmin && j.status === 'FAILED' && (
                    <Button size="xs" variant="secondary" onClick={() => retry.mutate(j.id)} disabled={retry.isPending}>
                      <RotateCcw /> Retry
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {jobs.data && !jobs.data.jobs.length && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-muted">
                  No jobs.
                </td>
              </tr>
            )}
          </tbody>
        </Table>
      </section>
    </div>
  );
}
