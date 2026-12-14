import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { ArrowLeft, LifeBuoy, Loader2, Plus, Send } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Input, Label, Select } from '@/components/ui';
import { PageHeader } from '@/components/AppShell';
import { api, type TicketDto } from '@/lib/api';
import { useSession } from '@/lib/session';
import { cn, timeAgo } from '@/lib/utils';
import { errorText } from './Auth';
import { useProjects } from './Projects';

const CATEGORIES = [
  ['account', 'Account & sign-in'],
  ['billing', 'Billing & plans'],
  ['studio', 'Design studio'],
  ['bug', 'Something is broken'],
  ['feature', 'Feature request'],
  ['content-report', 'Report content'],
  ['other', 'Other'],
] as const;
const STATUS_TONE: Record<TicketDto['status'], 'accent' | 'warning' | 'success' | 'default'> = { OPEN: 'accent', PENDING: 'warning', RESOLVED: 'success', CLOSED: 'default' };

export function SupportPage() {
  const q = useQuery({ queryKey: ['tickets'], queryFn: api.tickets });
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <PageHeader
        title="Support"
        description="Questions, bugs and billing help. We reply by email and here."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> New ticket
          </Button>
        }
      />
      <div className="max-w-4xl space-y-6 px-8 py-6">
        {creating && <NewTicket onDone={() => setCreating(false)} />}
        <Card className="divide-y divide-border">
          {q.data?.length ? (
            q.data.map((t, i) => (
              <motion.div key={t.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}>
                <Link to={`/app/support/${t.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-elevated">
                  <span className="w-12 text-[11.5px] tabular-nums text-faint">#{t.number}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{t.subject}</div>
                    <div className="text-[11.5px] text-faint">
                      {CATEGORIES.find(([c]) => c === t.category)?.[1] ?? t.category} · updated {timeAgo(t.updatedAt)} · {t.messages.length} message{t.messages.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  {t.messages.at(-1)?.isStaff && t.status !== 'CLOSED' && <Badge tone="accent">Reply</Badge>}
                  <Badge tone={STATUS_TONE[t.status]}>{t.status.toLowerCase()}</Badge>
                </Link>
              </motion.div>
            ))
          ) : (
            <EmptyState icon={<LifeBuoy />} title={q.isLoading ? 'Loading…' : 'No tickets yet'}>
              Open a ticket and a person on the DropMesh team will reply.
            </EmptyState>
          )}
        </Card>
      </div>
    </div>
  );
}

function NewTicket({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { currentOrg } = useSession();
  const projects = useProjects({ status: 'ALL' });
  const [f, setF] = useState({ subject: '', category: 'studio', priority: 'NORMAL', message: '', projectId: '' });
  const m = useMutation({
    mutationFn: () =>
      api.createTicket({
        subject: f.subject,
        category: f.category,
        priority: f.priority,
        message: f.message,
        organizationId: currentOrg?.organizationId,
        ...(f.projectId ? { referenceType: 'project' as const, referenceId: f.projectId } : {}),
      }),
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: ['tickets'] });
      onDone();
      nav(`/app/support/${t.id}`);
    },
  });
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="overflow-hidden">
      <Card className="p-5">
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
          <div className="grid grid-cols-[1fr_200px_140px] gap-3">
            <div className="space-y-1.5">
              <Label>Subject</Label>
              <Input required minLength={3} maxLength={150} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Topic</Label>
              <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
                {CATEGORIES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
                <option value="LOW">Low</option>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Related project {f.category === 'content-report' ? '(the content you are reporting)' : '(optional)'}</Label>
            <Select value={f.projectId} required={f.category === 'content-report'} onChange={(e) => setF({ ...f, projectId: e.target.value })}>
              <option value="">None</option>
              {projects.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            {f.projectId && <p className="text-[11px] text-faint">Support staff can see this project’s thumbnail only while handling this ticket. Access is logged.</p>}
          </div>
          <div className="space-y-1.5">
            <Label>Message</Label>
            <textarea required minLength={5} maxLength={10000} rows={5} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} className="w-full rounded-md border border-border bg-bg px-2.5 py-2 text-[12.5px] focus:border-accent/60 focus:outline-none" />
          </div>
          {m.error && <p className="text-[12px] text-danger">{errorText(m.error)}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
            <Button type="submit" disabled={m.isPending}>
              {m.isPending ? <Loader2 className="animate-spin" /> : <Send />} Send
            </Button>
          </div>
        </form>
      </Card>
    </motion.div>
  );
}

export function TicketPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ticket', ticketId], queryFn: () => api.ticket(ticketId!), refetchInterval: 30_000 });
  const [body, setBody] = useState('');
  const set = (t: TicketDto) => {
    qc.setQueryData(['ticket', ticketId], t);
    void qc.invalidateQueries({ queryKey: ['tickets'] });
  };
  const reply = useMutation({ mutationFn: () => api.replyTicket(ticketId!, body), onSuccess: (t) => (setBody(''), set(t)) });
  const close = useMutation({ mutationFn: () => api.closeTicket(ticketId!), onSuccess: set });
  if (!q.data) return <div className="p-8 text-muted">{q.error ? errorText(q.error) : 'Loading…'}</div>;
  const t = q.data;
  return (
    <div className="max-w-3xl px-8 py-6">
      <Link to="/app/support" className="mb-3 inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg">
        <ArrowLeft className="size-3" /> Support
      </Link>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[18px] font-semibold">{t.subject}</h1>
          <p className="mt-1 text-[12px] text-muted">
            #{t.number} · {CATEGORIES.find(([c]) => c === t.category)?.[1]} · opened {timeAgo(t.createdAt)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={STATUS_TONE[t.status]}>{t.status.toLowerCase()}</Badge>
          {t.status !== 'CLOSED' && (
            <Button size="sm" variant="ghost" onClick={() => close.mutate()}>
              Close ticket
            </Button>
          )}
        </div>
      </div>
      <div className="mt-6 space-y-3">
        {t.messages.map((m, i) => (
          <motion.div key={m.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} className={cn('flex', m.isStaff ? 'justify-start' : 'justify-end')}>
            <div className={cn('max-w-[85%] rounded-2xl px-4 py-3', m.isStaff ? 'rounded-tl-sm border border-accent/25 bg-accent/10' : 'rounded-tr-sm bg-elevated')}>
              <div className="mb-1 text-[11px] text-faint">
                {m.author} · {timeAgo(m.createdAt)}
              </div>
              <div className="whitespace-pre-wrap text-[13px] leading-relaxed">{m.body}</div>
            </div>
          </motion.div>
        ))}
      </div>
      {t.status === 'CLOSED' ? (
        <p className="mt-6 text-[12.5px] text-muted">This ticket is closed. Open a new one if you need more help.</p>
      ) : (
        <form className="mt-6 space-y-2" onSubmit={(e) => (e.preventDefault(), reply.mutate())}>
          <textarea required rows={4} maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a reply…" className="w-full rounded-md border border-border bg-bg px-3 py-2 text-[13px] focus:border-accent/60 focus:outline-none" />
          {reply.error && <p className="text-[12px] text-danger">{errorText(reply.error)}</p>}
          <div className="flex justify-end">
            <Button type="submit" disabled={reply.isPending || !body.trim()}>
              {reply.isPending ? <Loader2 className="animate-spin" /> : <Send />} Reply
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
