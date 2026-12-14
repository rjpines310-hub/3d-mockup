import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye, Send } from 'lucide-react';
import { Badge, Button, Card, Select } from '@/components/ui';
import { adminApi } from '@/lib/adminApi';
import { cn, timeAgo } from '@/lib/utils';
import { AdminHeader, StatusBadge, Table, Th, errText, fmtDate } from './shared';

const CATEGORY: Record<string, string> = { general: 'General', billing: 'Billing', technical: 'Technical', bug: 'Bug report', feature: 'Feature request', account: 'Account', 'content-report': 'Content report' };

export function AdminSupportPage() {
  const [status, setStatus] = useState('OPEN');
  const [category, setCategory] = useState('');
  const [tab, setTab] = useState<'tickets' | 'contact'>('tickets');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'tickets', status, category], queryFn: () => adminApi.tickets({ status: status || undefined, category: category || undefined }), enabled: tab === 'tickets' });
  const contact = useQuery({ queryKey: ['admin', 'contact'], queryFn: adminApi.contactMessages, enabled: tab === 'contact' });
  const mark = useMutation({ mutationFn: (v: { id: string; handled: boolean }) => adminApi.markContact(v.id, v.handled), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'contact'] }) });
  return (
    <div>
      <AdminHeader title="Support" description="Customer tickets and messages from the public contact form." />
      <div className="flex flex-wrap items-center gap-2 px-8 py-4">
        <div className="flex gap-0.5 rounded-lg border border-border p-0.5">
          {(['tickets', 'contact'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={cn('h-7 rounded-md px-3 text-[12px] font-medium', tab === t ? 'bg-elevated text-fg' : 'text-muted hover:text-fg')}>
              {t === 'tickets' ? 'Tickets' : 'Contact form'}
            </button>
          ))}
        </div>
        {tab === 'tickets' && (
          <>
            <Select className="w-32" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="">All</option>
              {['OPEN', 'PENDING', 'RESOLVED', 'CLOSED'].map((s) => (
                <option key={s} value={s}>
                  {s.toLowerCase()} {q.data?.counts[s] !== undefined ? `(${q.data.counts[s]})` : ''}
                </option>
              ))}
            </Select>
            <Select className="w-40" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
              <option value="">Any category</option>
              {Object.entries(CATEGORY).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </>
        )}
      </div>
      <div className="px-8 pb-10">
        {tab === 'tickets' ? (
          <>
            {q.error && <p className="mb-3 text-[12.5px] text-danger">{errText(q.error)}</p>}
            <Table>
              <thead className="border-b border-border">
                <tr>
                  <Th>Ticket</Th>
                  <Th>Customer</Th>
                  <Th>Category</Th>
                  <Th>Priority</Th>
                  <Th>Status</Th>
                  <Th>Last message</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {q.data?.tickets.map((t) => (
                  <tr key={t.id} className="hover:bg-elevated/50">
                    <td className="px-3 py-2">
                      <Link to={`/admin/support/${t.id}`} className="font-medium hover:underline">
                        #{t.number} {t.subject}
                      </Link>
                      <div className="text-[11px] text-faint">{t.messageCount ?? t.messages.length} messages</div>
                    </td>
                    <td className="px-3 py-2 text-muted">{t.user ? `${t.user.name} · ${t.user.email}` : '—'}</td>
                    <td className="px-3 py-2">{t.category === 'content-report' ? <Badge tone="danger">Content report</Badge> : <span className="text-muted">{CATEGORY[t.category] ?? t.category}</span>}</td>
                    <td className="px-3 py-2">
                      <StatusBadge s={t.priority} />
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge s={t.status} />
                    </td>
                    <td className="px-3 py-2 text-muted">{timeAgo(t.lastMessageAt ?? t.updatedAt)}</td>
                  </tr>
                ))}
                {q.data && !q.data.tickets.length && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-muted">
                      No tickets here.
                    </td>
                  </tr>
                )}
              </tbody>
            </Table>
          </>
        ) : (
          <div className="space-y-3">
            {contact.error && <p className="text-[12.5px] text-danger">{errText(contact.error)}</p>}
            {contact.data?.map((m) => (
              <Card key={m.id} className={cn('p-4', m.handled && 'opacity-60')}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-medium">
                      {m.name} <span className="font-normal text-muted">· {m.email}</span>
                      {m.company && <span className="font-normal text-muted"> · {m.company}</span>}
                    </div>
                    <div className="text-[11.5px] text-faint">
                      {m.topic} · {fmtDate(m.createdAt, true)}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <a href={`mailto:${m.email}?subject=${encodeURIComponent(`Re: your DropMesh ${m.topic} enquiry`)}`}>
                      <Button size="xs" variant="secondary">
                        Reply by email
                      </Button>
                    </a>
                    <Button size="xs" variant="ghost" onClick={() => mark.mutate({ id: m.id, handled: !m.handled })}>
                      {m.handled ? 'Mark unhandled' : 'Mark handled'}
                    </Button>
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-[12.5px] text-muted">{m.message}</p>
              </Card>
            ))}
            {contact.data?.length === 0 && <p className="text-[12.5px] text-muted">No contact messages yet.</p>}
          </div>
        )}
      </div>
    </div>
  );
}

export function AdminTicketPage() {
  const { ticketId } = useParams<{ ticketId: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'ticket', ticketId], queryFn: () => adminApi.ticket(ticketId!), enabled: !!ticketId });
  const [body, setBody] = useState('');
  const [nextStatus, setNextStatus] = useState('PENDING');
  const [showContent, setShowContent] = useState(false);
  const done = (t: unknown) => (qc.setQueryData(['admin', 'ticket', ticketId], t), qc.invalidateQueries({ queryKey: ['admin', 'tickets'] }));
  const reply = useMutation({ mutationFn: () => adminApi.replyTicket(ticketId!, body, nextStatus), onSuccess: (t) => (setBody(''), done(t)) });
  const update = useMutation({ mutationFn: (b: { status?: string; priority?: string }) => adminApi.updateTicket(ticketId!, b), onSuccess: done });
  const t = q.data;
  if (q.error) return <p className="p-8 text-danger">{errText(q.error)}</p>;
  if (!t) return <p className="p-8 text-muted">Loading…</p>;
  return (
    <div>
      <AdminHeader
        title={`#${t.number} ${t.subject}`}
        description={`${t.user ? `${t.user.name} · ${t.user.email}` : ''} · ${CATEGORY[t.category] ?? t.category} · opened ${fmtDate(t.createdAt, true)}`}
        actions={
          <Link to="/admin/support">
            <Button variant="ghost" size="sm">
              <ArrowLeft /> All tickets
            </Button>
          </Link>
        }
      />
      <div className="grid gap-6 px-8 py-6 xl:grid-cols-[1fr_300px]">
        <div className="space-y-3">
          {t.messages.map((m) => (
            <div key={m.id} className={cn('max-w-[80%] rounded-xl border px-4 py-3 text-[12.5px]', m.isStaff ? 'ml-auto border-accent/30 bg-accent/10' : 'border-border bg-panel')}>
              <div className="mb-1 flex items-center justify-between gap-4 text-[11px] text-faint">
                <span className="font-medium text-muted">
                  {m.author}
                  {m.isStaff && ' · staff'}
                </span>
                <span>{fmtDate(m.createdAt, true)}</span>
              </div>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </div>
          ))}
          <form
            className="space-y-2 rounded-xl border border-border bg-panel p-3"
            onSubmit={(e) => {
              e.preventDefault();
              reply.mutate();
            }}
          >
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={10000} placeholder="Reply to the customer (they are notified by email and in the app)" className="w-full resize-y rounded-md border border-border bg-bg px-3 py-2 text-[12.5px] outline-none focus:border-accent" />
            <div className="flex items-center justify-end gap-2">
              <span className="text-[11.5px] text-muted">then set</span>
              <Select className="w-32" value={nextStatus} onChange={(e) => setNextStatus(e.target.value)} aria-label="Status after reply">
                <option value="PENDING">pending</option>
                <option value="OPEN">open</option>
                <option value="RESOLVED">resolved</option>
              </Select>
              <Button type="submit" disabled={!body.trim() || reply.isPending}>
                <Send /> Send reply
              </Button>
            </div>
            {reply.error && <p className="text-[12px] text-danger">{errText(reply.error)}</p>}
          </form>
        </div>
        <div className="space-y-3">
          <Card className="space-y-3 p-4">
            <div>
              <div className="mb-1 text-[11.5px] text-faint">Status</div>
              <Select value={t.status} onChange={(e) => update.mutate({ status: e.target.value })} aria-label="Status">
                {['OPEN', 'PENDING', 'RESOLVED', 'CLOSED'].map((s) => (
                  <option key={s} value={s}>
                    {s.toLowerCase()}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <div className="mb-1 text-[11.5px] text-faint">Priority</div>
              <Select value={t.priority} onChange={(e) => update.mutate({ priority: e.target.value })} aria-label="Priority">
                {['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((s) => (
                  <option key={s} value={s}>
                    {s.toLowerCase()}
                  </option>
                ))}
              </Select>
            </div>
            {update.error && <p className="text-[12px] text-danger">{errText(update.error)}</p>}
          </Card>
          {t.category === 'content-report' && t.referenceId && (
            <Card className="p-4">
              <div className="text-[12.5px] font-semibold">Reported content</div>
              <p className="mt-1 text-[11.5px] text-muted">
                {t.referenceType} {t.referenceId.slice(0, 8)}. Viewing is recorded in the audit log.
              </p>
              {showContent ? (
                <img src={adminApi.reportedContentUrl(t.id)} alt="Reported content" className="checker mt-3 w-full rounded-md border border-border object-contain" />
              ) : (
                <Button size="sm" variant="secondary" className="mt-3" onClick={() => setShowContent(true)}>
                  <Eye /> View reported content
                </Button>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
