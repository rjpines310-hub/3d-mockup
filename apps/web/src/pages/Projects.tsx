import { useEffect, useRef, useState } from 'react';
import { CardGridSkeleton } from '@/components/Skeleton';
import { prefetchRoute } from '@/lib/perf';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Copy, FolderKanban, Info, Loader2, Lock, MoreHorizontal, Pencil, Plus, RotateCcw, Search, Shirt, Trash2, Wand2 } from 'lucide-react';
import type { ProjectStatus, ProjectSummaryDto } from '@loomcad/shared-types';
import { roleHasPermission } from '@loomcad/shared-types';
import { GARMENT_TEMPLATES } from '@loomcad/garment-engine';
import { allows } from '@loomcad/subscription-engine';
import { Badge, Button, Card, Dialog, DialogContent, EmptyState, Input, Label, Select } from '@/components/ui';
import { PageHeader, usePlan } from '@/components/AppShell';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { handlePlanLimit, isPlanLimit, openUpgrade } from '@/lib/upgrade';
import { cn, timeAgo } from '@/lib/utils';

const STATUS_TONE: Record<ProjectStatus, 'default' | 'accent' | 'success' | 'warning'> = { DRAFT: 'default', IN_REVIEW: 'warning', APPROVED: 'success', ARCHIVED: 'default' };
export const STATUS_LABEL: Record<ProjectStatus, string> = { DRAFT: 'Draft', IN_REVIEW: 'In review', APPROVED: 'Approved', ARCHIVED: 'Archived' };

export function useProjects(params: { status?: string; search?: string; category?: string; template?: string; sort?: string } = {}) {
  const { currentOrg } = useSession();
  return useQuery({
    queryKey: ['projects', currentOrg?.organizationId, params],
    queryFn: () => api.projects(currentOrg!.organizationId, params),
    enabled: !!currentOrg,
  });
}

const invalidateProjects = (qc: ReturnType<typeof useQueryClient>) => {
  void qc.invalidateQueries({ queryKey: ['projects'] });
  void qc.invalidateQueries({ queryKey: ['billing'] });
};

export function NewProjectDialog({ trigger, defaultTemplate = 'tshirt-classic', className }: { trigger: React.ReactNode; defaultTemplate?: string; className?: string }) {
  const { currentOrg } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const plan = usePlan();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [template, setTemplate] = useState(defaultTemplate);
  const templates = plan.data?.usage.limits.templates ?? 'all';
  const m = useMutation({
    mutationFn: () => api.createProject(currentOrg!.organizationId, { name, description: description || undefined, garmentTemplateId: template }),
    onSuccess: (p) => {
      invalidateProjects(qc);
      setOpen(false);
      nav(`/app/studio/${p.id}`);
    },
    onError: (e) => {
      if (handlePlanLimit(e)) setOpen(false);
    },
  });
  const locked = !allows(templates, template);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <span className={className} onClick={() => (setTemplate(defaultTemplate), setOpen(true))}>
        {trigger}
      </span>
      <DialogContent title="New project" description="A project holds one garment design, its artwork, measurements and version history.">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (locked) {
              setOpen(false);
              openUpgrade({ limit: 'template', title: 'This garment is in the full template library', unlock: 'Every garment template', message: `${GARMENT_TEMPLATES.find((t) => t.id === template)?.name} is available on Premium.` });
              return;
            }
            m.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input required autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="SS27 launch tee" />
          </div>
          <div className="space-y-1.5">
            <Label>Description</Label>
            <Input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" />
          </div>
          <div className="space-y-1.5">
            <Label>Garment</Label>
            <Select value={template} onChange={(e) => setTemplate(e.target.value)}>
              {GARMENT_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id} disabled={t.status !== 'available'}>
                  {t.name}
                  {t.status !== 'available' ? ' (coming soon)' : !allows(templates, t.id) ? ' · Premium' : ''}
                </option>
              ))}
            </Select>
          </div>
          {m.error && !isPlanLimit(m.error) && <p className="text-[12.5px] text-danger">{(m.error as Error).message}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={m.isPending || !name.trim()}>
              {m.isPending ? <Loader2 className="animate-spin" /> : locked ? <Lock /> : <Plus />} {locked ? 'Unlock with Premium' : 'Create & open studio'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({ p, open, onOpenChange }: { p: ProjectSummaryDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(p.name);
  const [description, setDescription] = useState(p.description ?? '');
  const m = useMutation({ mutationFn: () => api.updateProject(p.id, { name, description: description || null }), onSuccess: () => (invalidateProjects(qc), onOpenChange(false)) });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Rename project">
        <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input required autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Description</Label>
            <Input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {m.error && <p className="text-[12.5px] text-danger">{(m.error as Error).message}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="submit" disabled={m.isPending || !name.trim()}>
              {m.isPending && <Loader2 className="animate-spin" />} Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectCard({ p, trashed }: { p: ProjectSummaryDto; trashed?: boolean }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { currentOrg } = useSession();
  const [menu, setMenu] = useState(false);
  const [rename, setRename] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const canWrite = !!currentOrg && roleHasPermission(currentOrg.role, 'project:write');
  const canCreate = !!currentOrg && roleHasPermission(currentOrg.role, 'project:create');
  const canDelete = !!currentOrg && roleHasPermission(currentOrg.role, 'project:delete');
  const onError = (e: unknown) => handlePlanLimit(e) || alert((e as Error).message);
  const archive = useMutation({ mutationFn: () => api.updateProject(p.id, { status: p.status === 'ARCHIVED' ? 'DRAFT' : 'ARCHIVED' }), onSuccess: () => invalidateProjects(qc), onError });
  const duplicate = useMutation({ mutationFn: () => api.duplicateProject(p.id), onSuccess: () => invalidateProjects(qc), onError });
  const trash = useMutation({ mutationFn: () => api.deleteProject(p.id), onSuccess: () => invalidateProjects(qc), onError });
  const restore = useMutation({ mutationFn: () => api.restoreProject(p.id), onSuccess: () => invalidateProjects(qc), onError });
  const purge = useMutation({ mutationFn: () => api.purgeProject(p.id), onSuccess: () => invalidateProjects(qc), onError });
  const busy = archive.isPending || duplicate.isPending || trash.isPending || restore.isPending || purge.isPending;
  useEffect(() => {
    if (!menu) return;
    const h = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [menu]);
  const item = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-[12px] hover:bg-border';
  const href = trashed ? `/app/projects/${p.id}` : `/app/studio/${p.id}`;
  return (
    <Card className={cn('group relative overflow-hidden transition hover:border-border-strong', busy && 'opacity-60')}>
      <Link
        to={href}
        className="block"
        onMouseEnter={() => {
          if (trashed) return;
          prefetchRoute(href);
          void qc.prefetchQuery({ queryKey: ['project', p.id], queryFn: () => api.project(p.id), staleTime: 30_000 });
        }}
      >
        <div className="flex aspect-[4/3] items-center justify-center bg-[radial-gradient(ellipse_at_center,#1a261f,#101814)]">
          {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" loading="lazy" decoding="async" className={cn('h-full w-full object-cover', trashed && 'grayscale')} /> : <Shirt className="size-10 text-border-strong" />}
        </div>
        <div className="p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[13px] font-medium">{p.name}</span>
            {trashed ? <Badge tone="danger">Trash</Badge> : <Badge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Badge>}
          </div>
          <div className="mt-1 truncate text-[11.5px] text-faint">
            {GARMENT_TEMPLATES.find((t) => t.id === p.garmentTemplateId)?.name} · {timeAgo(p.updatedAt)} · {p.createdBy.name}
          </div>
        </div>
      </Link>
      <div className="absolute right-2 top-2" ref={menuRef}>
        <button onClick={() => setMenu(!menu)} aria-label="Project actions" className={cn('rounded-md border border-border bg-panel/90 p-1 text-muted transition hover:text-fg', menu ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100')}>
          <MoreHorizontal className="size-4" />
        </button>
        {menu && (
          <div className="absolute right-0 z-10 mt-1 w-44 rounded-md border border-border-strong bg-elevated p-1 shadow-xl" onClick={() => setMenu(false)}>
            {trashed ? (
              <>
                {canDelete && (
                  <button className={item} onClick={() => restore.mutate()}>
                    <RotateCcw className="size-3.5" /> Restore
                  </button>
                )}
                {canDelete && (
                  <button className={cn(item, 'text-danger hover:bg-danger/10')} onClick={() => confirm(`Permanently delete “${p.name}”, its versions, renders and exports? This cannot be undone.`) && purge.mutate()}>
                    <Trash2 className="size-3.5" /> Delete permanently
                  </button>
                )}
              </>
            ) : (
              <>
                <button className={item} onClick={() => nav(`/app/projects/${p.id}`)}>
                  <Info className="size-3.5" /> Details & versions
                </button>
                {canWrite && (
                  <button className={item} onClick={() => setRename(true)}>
                    <Pencil className="size-3.5" /> Rename
                  </button>
                )}
                {canCreate && (
                  <button className={item} onClick={() => duplicate.mutate()}>
                    <Copy className="size-3.5" /> Duplicate
                  </button>
                )}
                {canWrite && (
                  <button className={item} onClick={() => archive.mutate()}>
                    {p.status === 'ARCHIVED' ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />} {p.status === 'ARCHIVED' ? 'Unarchive' : 'Archive'}
                  </button>
                )}
                {canDelete && (
                  <button className={cn(item, 'text-danger hover:bg-danger/10')} onClick={() => trash.mutate()}>
                    <Trash2 className="size-3.5" /> Move to Trash
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {rename && <RenameDialog p={p} open={rename} onOpenChange={setRename} />}
    </Card>
  );
}

const TABS = [
  ['ACTIVE', 'Active'],
  ['DRAFT', 'Draft'],
  ['IN_REVIEW', 'In review'],
  ['APPROVED', 'Approved'],
  ['ARCHIVED', 'Archived'],
  ['DELETED', 'Trash'],
] as const;

export function ProjectsPage() {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState<string>('ACTIVE');
  const [template, setTemplate] = useState('');
  const [sort, setSort] = useState('updated');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);
  const q = useProjects({ status, search: debounced, template, sort });
  const { currentOrg } = useSession();
  const plan = usePlan();
  const canCreate = currentOrg && roleHasPermission(currentOrg.role, 'project:create');
  const usage = plan.data?.usage.usage.activeProjects;
  return (
    <div>
      <PageHeader
        title="My Projects"
        description={usage && !usage.unlimited ? `${usage.used} of ${usage.max} active projects on the Free plan. Archived projects don’t count.` : `All garment designs in ${currentOrg?.organizationName ?? 'your workspace'}.`}
        actions={
          canCreate && (
            <NewProjectDialog
              trigger={
                <Button>
                  <Plus /> New project
                </Button>
              }
            />
          )
        }
      />
      <div className="flex flex-wrap items-center gap-2 px-8 py-4">
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-faint" />
          <Input className="pl-8" placeholder="Search projects" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex gap-1">
          {TABS.map(([v, l]) => (
            <Button key={v} size="sm" variant="toggle" active={status === v} onClick={() => setStatus(v)}>
              {l}
            </Button>
          ))}
        </div>
        <div className="ml-auto flex gap-2">
          <Select className="w-40" value={template} onChange={(e) => setTemplate(e.target.value)} aria-label="Garment">
            <option value="">All garments</option>
            {GARMENT_TEMPLATES.filter((t) => t.status === 'available').map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          <Select className="w-36" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
            <option value="updated">Last edited</option>
            <option value="created">Newest</option>
            <option value="name">Name</option>
          </Select>
        </div>
      </div>
      {status === 'DELETED' && <p className="px-8 pb-3 text-[12px] text-muted">Projects in Trash are deleted permanently after the retention period.</p>}
      <div className="px-8 pb-10">
        {q.isLoading ? (
          <CardGridSkeleton />
        ) : q.data?.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">{q.data.map((p) => <ProjectCard key={p.id} p={p} trashed={status === 'DELETED'} />)}</div>
        ) : (
          <EmptyState icon={<FolderKanban />} title={debounced ? 'No matching projects' : status === 'DELETED' ? 'Trash is empty' : 'No projects here'}>
            {status === 'ACTIVE' && !debounced && (
              <>
                Create a project to start designing, or{' '}
                <Link to="/studio" className="text-accent">
                  <Wand2 className="inline size-3" /> try the studio
                </Link>
                .
              </>
            )}
          </EmptyState>
        )}
      </div>
    </div>
  );
}
