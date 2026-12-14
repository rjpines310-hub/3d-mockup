import { Router } from 'express';
import { prisma, type Prisma } from '@loomcad/database';
import { z } from 'zod';
import { HttpError, notFound, parse } from '../lib/http';
import { idParam } from '../lib/schemas';
import { requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/security';
import { audit } from '../lib/audit';
import { getSettings, PUBLIC_KEYS } from '../services/settings';
import { notifyUser } from '../services/notify';
import { link } from '../services/mailer';

// ───────────── public: CMS content, announcements, contact ─────────────
export const publicRouter = Router();

publicRouter.get('/content', async (_req, res) => {
  res.json(await getSettings(PUBLIC_KEYS));
});

publicRouter.get('/announcements', async (_req, res) => {
  const now = new Date();
  const a = await prisma.announcement.findMany({ where: { active: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, orderBy: { startsAt: 'desc' }, take: 3 });
  res.json(a.map((x) => ({ id: x.id, title: x.title, body: x.body, level: x.level })));
});

const contactLimit = rateLimit({ name: 'contact', windowMs: 3600_000, max: 5 });
publicRouter.post('/contact', contactLimit, async (req, res) => {
  const b = parse(
    z.object({
      name: z.string().trim().min(1).max(100),
      email: z.string().trim().toLowerCase().email().max(200),
      company: z.string().trim().max(100).optional(),
      topic: z.enum(['sales', 'support', 'billing', 'partnership', 'press', 'other']).default('other'),
      message: z.string().trim().min(10, 'Tell us a little more (10+ characters)').max(5000),
      // Honeypot: humans leave it empty.
      website: z.string().max(0).optional(),
    }),
    req.body,
  );
  await prisma.contactMessage.create({ data: { name: b.name, email: b.email, company: b.company ?? null, topic: b.topic, message: b.message } });
  res.status(201).json({ ok: true });
});

// ───────────── notifications ─────────────
export const notificationRouter = Router();
notificationRouter.use(requireAuth);

notificationRouter.get('/', async (req, res) => {
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: req.userId! }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.notification.count({ where: { userId: req.userId!, readAt: null } }),
  ]);
  res.json({ unread, items: items.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, read: !!n.readAt, createdAt: n.createdAt.toISOString() })) });
});

notificationRouter.post('/read', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(idParam).max(100).optional() }), req.body ?? {});
  await prisma.notification.updateMany({ where: { userId: req.userId!, readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
  res.json({ ok: true });
});

notificationRouter.delete('/:id', async (req, res) => {
  await prisma.notification.deleteMany({ where: { id: parse(idParam, req.params.id), userId: req.userId! } });
  res.status(204).end();
});

// ───────────── support tickets (customer side) ─────────────
export const supportRouter = Router();
supportRouter.use(requireAuth);

export const TICKET_CATEGORIES = ['account', 'billing', 'studio', 'bug', 'feature', 'content-report', 'other'] as const;
const ticketLimit = rateLimit({ name: 'ticket', windowMs: 3600_000, max: 10, key: (req) => req.userId ?? req.ip ?? '' });

type TicketRow = Prisma.SupportTicketGetPayload<{ include: { messages: { include: { author: { select: { name: true } } } }; user: { select: { name: true; email: true } } } }>;
export const ticketDto = (t: TicketRow, staffView = false) => ({
  id: t.id,
  number: t.number,
  subject: t.subject,
  category: t.category,
  priority: t.priority,
  status: t.status,
  referenceType: t.referenceType,
  referenceId: t.referenceId,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
  ...(staffView ? { user: t.user } : {}),
  messages: t.messages.map((m) => ({ id: m.id, body: m.body, isStaff: m.isStaff, author: m.isStaff && !staffView ? 'DropMesh Support' : m.author.name, createdAt: m.createdAt.toISOString() })),
});
export const ticketInclude = { messages: { include: { author: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }, user: { select: { name: true, email: true } } } as const;

supportRouter.get('/tickets', async (req, res) => {
  const ts = await prisma.supportTicket.findMany({ where: { userId: req.userId! }, include: ticketInclude, orderBy: { updatedAt: 'desc' }, take: 100 });
  res.json(ts.map((t) => ticketDto(t)));
});

supportRouter.post('/tickets', ticketLimit, async (req, res) => {
  const b = parse(
    z.object({
      subject: z.string().trim().min(3).max(150),
      category: z.enum(TICKET_CATEGORIES),
      priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
      message: z.string().trim().min(5).max(10000),
      organizationId: idParam.optional(),
      referenceType: z.enum(['project', 'asset']).optional(),
      referenceId: idParam.optional(),
    }),
    req.body,
  );
  if (b.organizationId && !(await prisma.organizationMembership.findUnique({ where: { userId_organizationId: { userId: req.userId!, organizationId: b.organizationId } } }))) throw notFound('Organization');
  const t = await prisma.supportTicket.create({
    data: { userId: req.userId!, organizationId: b.organizationId ?? null, subject: b.subject, category: b.category, priority: b.priority, referenceType: b.referenceType ?? null, referenceId: b.referenceId ?? null, messages: { create: { authorId: req.userId!, body: b.message } } },
    include: ticketInclude,
  });
  await audit(req, 'support.ticket_create', 'SupportTicket', t.id, b.organizationId ?? null, { category: b.category });
  res.status(201).json(ticketDto(t));
});

async function ownTicket(id: string, userId: string) {
  const t = await prisma.supportTicket.findUnique({ where: { id }, include: ticketInclude });
  if (!t || t.userId !== userId) throw notFound('Ticket');
  return t;
}

supportRouter.get('/tickets/:id', async (req, res) => {
  res.json(ticketDto(await ownTicket(parse(idParam, req.params.id), req.userId!)));
});

supportRouter.post('/tickets/:id/messages', ticketLimit, async (req, res) => {
  const t = await ownTicket(parse(idParam, req.params.id), req.userId!);
  if (t.status === 'CLOSED') throw new HttpError(409, 'This ticket is closed. Open a new one.', 'closed');
  const { body } = parse(z.object({ body: z.string().trim().min(1).max(10000) }), req.body);
  await prisma.$transaction([prisma.supportMessage.create({ data: { ticketId: t.id, authorId: req.userId!, body } }), prisma.supportTicket.update({ where: { id: t.id }, data: { status: 'OPEN' } })]);
  res.status(201).json(ticketDto(await ownTicket(t.id, req.userId!)));
});

supportRouter.post('/tickets/:id/close', async (req, res) => {
  const t = await ownTicket(parse(idParam, req.params.id), req.userId!);
  await prisma.supportTicket.update({ where: { id: t.id }, data: { status: 'CLOSED' } });
  res.json(ticketDto(await ownTicket(t.id, req.userId!)));
});

/** Staff reply helper (used by the admin router). */
export async function staffReply(ticketId: string, staffId: string, body: string, status?: 'OPEN' | 'PENDING' | 'RESOLVED' | 'CLOSED') {
  const t = await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticketId } });
  await prisma.$transaction([
    prisma.supportMessage.create({ data: { ticketId, authorId: staffId, body, isStaff: true } }),
    prisma.supportTicket.update({ where: { id: ticketId }, data: { status: status ?? 'PENDING' } }),
  ]);
  await notifyUser(t.userId, { type: 'support', title: `Reply on ticket #${t.number}`, body: t.subject, link: `/app/support/${t.id}` }, {
    template: 'ticket-reply',
    content: { subject: `[DropMesh #${t.number}] ${t.subject}`, title: 'Support replied to your ticket', paragraphs: [body.slice(0, 1500)], cta: { label: 'View ticket', url: link(`/app/support/${t.id}`) } },
  });
}
