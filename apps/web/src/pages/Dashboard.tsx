import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ArrowRight, ClipboardList, FileOutput, FolderKanban, HardDrive, History, ImageIcon, Plus, Scissors, Shirt, Sparkles, Wand2 } from 'lucide-react';
import { roleHasPermission } from '@loomcad/shared-types';
import { formatBytes } from '@loomcad/subscription-engine';
import { Button, Card, EmptyState } from '@/components/ui';
import { PageHeader, usePlan } from '@/components/AppShell';
import { Stagger, StaggerItem } from '@/components/motion';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn, timeAgo } from '@/lib/utils';
import { NewProjectDialog, ProjectCard, useProjects } from './Projects';
import { FORMAT_LABEL, useExports } from './Production';

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

function Stat({ label, value, sub, icon: Icon, pct }: { label: string; value: string | number; sub?: string; icon: React.ComponentType<{ className?: string }>; pct?: number }) {
  return (
    <Card className="relative overflow-hidden p-4">
      <div className="flex items-center justify-between text-muted">
        <span className="text-[12px]">{label}</span>
        <Icon className="size-4" />
      </div>
      <div className="mt-2 text-[24px] font-semibold tabular-nums tracking-tight">{value}</div>
      {sub && <div className="text-[11px] text-faint">{sub}</div>}
      {pct !== undefined && (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-border">
          <motion.div className={cn('h-full rounded-full', pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-accent')} initial={{ width: 0 }} animate={{ width: `${Math.min(100, pct)}%` }} transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.2 }} />
        </div>
      )}
    </Card>
  );
}

export function DashboardPage() {
  const { session, currentOrg } = useSession();
  const projects = useProjects({ status: 'ACTIVE' });
  const plan = usePlan();
  const exports = useExports();
  const audit = useQuery({
    queryKey: ['audit', currentOrg?.organizationId],
    queryFn: () => api.audit(currentOrg!.organizationId),
    enabled: !!currentOrg && roleHasPermission(currentOrg.role, 'org:members'),
  });
  const u = plan.data?.usage.usage;
  const premium = plan.data?.subscription.effectivePlanId === 'premium';
  const recent = projects.data?.slice(0, 4) ?? [];
  const canCreate = !!currentOrg && roleHasPermission(currentOrg.role, 'project:create');
  const quick = [
    { to: '/app/studio', icon: Wand2, label: 'Quick studio', hint: 'Try ideas without saving' },
    { to: '/app/patterns', icon: Scissors, label: 'Pattern Studio', hint: 'Graded pattern pieces' },
    { to: '/app/assets', icon: ImageIcon, label: 'Upload artwork', hint: 'Logos and prints' },
    { to: '/app/technical-packs', icon: ClipboardList, label: 'Tech packs', hint: 'For your manufacturer' },
  ];
  return (
    <div>
      <PageHeader
        title={`${greeting()}, ${session?.user.name.split(' ')[0] ?? ''}`}
        description={`${currentOrg?.organizationName ?? ''} · ${premium ? 'Premium' : 'Free plan'}`}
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
      <Stagger className="grid grid-cols-2 gap-4 px-8 py-6 xl:grid-cols-4">
        <StaggerItem>
          <Stat label="Active projects" icon={FolderKanban} value={u ? `${u.activeProjects.used}${u.activeProjects.unlimited ? '' : ` / ${u.activeProjects.max}`}` : '–'} sub={u ? `${u.totalProjects} total incl. archived` : undefined} pct={u && !u.activeProjects.unlimited ? (u.activeProjects.used / u.activeProjects.max) * 100 : undefined} />
        </StaggerItem>
        <StaggerItem>
          <Stat label="Storage" icon={HardDrive} value={u ? formatBytes(u.storageBytes.used) : '–'} sub={u ? `of ${formatBytes(u.storageBytes.max)}` : undefined} pct={u ? (u.storageBytes.used / u.storageBytes.max) * 100 : undefined} />
        </StaggerItem>
        <StaggerItem>
          <Stat label="Exports this month" icon={FileOutput} value={u ? `${u.exports.used} / ${u.exports.max}` : '–'} pct={u ? (u.exports.used / u.exports.max) * 100 : undefined} />
        </StaggerItem>
        <StaggerItem>
          <Stat label="Uploads this month" icon={ImageIcon} value={u ? `${u.uploads.used}${u.uploads.unlimited ? '' : ` / ${u.uploads.max}`}` : '–'} sub={u?.uploads.unlimited ? 'Unlimited' : undefined} pct={u && !u.uploads.unlimited && u.uploads.max ? (u.uploads.used / u.uploads.max) * 100 : undefined} />
        </StaggerItem>
      </Stagger>

      {!premium && plan.data && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="px-8 pb-6">
          <div className="relative flex flex-wrap items-center gap-4 overflow-hidden rounded-xl border border-accent/30 bg-gradient-to-r from-brand-forest/60 via-brand-forest/30 to-transparent px-5 py-4">
            <motion.div aria-hidden className="absolute -left-10 top-0 h-full w-40 bg-gradient-to-r from-transparent via-white/10 to-transparent" animate={{ x: ['-20%', '900%'] }} transition={{ duration: 4, repeat: Infinity, repeatDelay: 3, ease: 'easeInOut' }} />
            <Sparkles className="size-5 text-accent" />
            <div className="flex-1">
              <div className="text-[13.5px] font-semibold">Unlock every garment, tech packs and pattern exports</div>
              <div className="text-[12px] text-muted">Premium is {plan.data.premium.price} / month. Cancel any time.</div>
            </div>
            <Link to="/app/billing?upgrade=1">
              <Button>Upgrade</Button>
            </Link>
          </div>
        </motion.div>
      )}

      <div className="grid grid-cols-1 gap-6 px-8 pb-10 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[14px] font-semibold">Recent projects</h2>
              <Link to="/app/projects" className="flex items-center gap-1 text-[12px] text-muted hover:text-fg">
                All projects <ArrowRight className="size-3" />
              </Link>
            </div>
            {recent.length ? (
              <Stagger className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4" delay={0.15}>
                {recent.map((p) => (
                  <StaggerItem key={p.id}>
                    <ProjectCard p={p} />
                  </StaggerItem>
                ))}
              </Stagger>
            ) : (
              <Card>
                <EmptyState icon={<Shirt />} title="Start your first garment">
                  Create a project to design in 2D and 3D: pick a garment, set the fit, add artwork and export.
                </EmptyState>
              </Card>
            )}
          </section>
          <section>
            <h2 className="mb-3 text-[14px] font-semibold">Quick actions</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {quick.map((x) => (
                <Link key={x.to} to={x.to}>
                  <motion.div whileHover={{ y: -3 }} transition={{ type: 'spring', stiffness: 300, damping: 20 }}>
                    <Card className="p-4 transition hover:border-border-strong">
                      <x.icon className="size-5 text-accent" />
                      <div className="mt-3 text-[13px] font-medium">{x.label}</div>
                      <div className="text-[11.5px] text-muted">{x.hint}</div>
                    </Card>
                  </motion.div>
                </Link>
              ))}
            </div>
          </section>
        </div>
        <div className="space-y-6">
          <section>
            <h2 className="mb-3 flex items-center justify-between text-[14px] font-semibold">
              Latest exports
              <Link to="/app/exports" className="text-[12px] font-normal text-muted hover:text-fg">
                All
              </Link>
            </h2>
            <Card className="divide-y divide-border">
              {exports.data?.length ? (
                exports.data.slice(0, 5).map((j) => (
                  <div key={j.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                    <span className="min-w-0 truncate">
                      {FORMAT_LABEL[j.format]} <span className="text-faint">· {j.projectName}</span>
                    </span>
                    {j.downloadUrl ? (
                      <a href={j.downloadUrl} className="shrink-0 text-accent hover:underline">
                        Download
                      </a>
                    ) : (
                      <span className="shrink-0 text-[11px] text-faint">{j.status.toLowerCase()}</span>
                    )}
                  </div>
                ))
              ) : (
                <div className="p-4 text-[12px] text-muted">No exports yet.</div>
              )}
            </Card>
          </section>
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-[14px] font-semibold">
              <History className="size-4 text-muted" /> Activity
            </h2>
            <Card className="divide-y divide-border">
              {audit.data?.length ? (
                audit.data.slice(0, 10).map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-[12px]">
                    <span className="truncate">
                      <span className="text-fg">{a.user ?? 'System'}</span> <span className="text-muted">{a.action.replace(/[._]/g, ' ')}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-faint">{timeAgo(a.createdAt)}</span>
                  </div>
                ))
              ) : (
                <div className="p-4 text-[12px] text-muted">{audit.isEnabled === false ? 'Activity is visible to owners and admins.' : 'No activity yet.'}</div>
              )}
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}
