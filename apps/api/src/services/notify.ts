import { prisma } from '@loomcad/database';
import { queueEmail, type EmailContent, type EmailTemplate } from './mailer';

export type NotificationType = 'billing' | 'usage' | 'system' | 'support' | 'project';

/** Notification preference key controlling the email copy of each type (in-app notifications always appear). */
const PREF_KEY: Record<NotificationType, string> = { billing: 'billing', usage: 'usageWarnings', system: 'productUpdates', support: 'support', project: 'projects' };
/** Billing and security emails are transactional: always sent. */
const ALWAYS_EMAIL = new Set<EmailTemplate>(['payment-succeeded', 'payment-failed', 'subscription-canceled', 'subscription-expired', 'account-suspended', 'password-changed']);

export async function notifyUser(
  userId: string,
  n: { type: NotificationType; title: string; body?: string; link?: string },
  email?: { template: EmailTemplate; content: EmailContent },
) {
  await prisma.notification.create({ data: { userId, type: n.type, title: n.title, body: n.body ?? '', link: n.link ?? null } });
  if (!email) return;
  const u = await prisma.user.findUnique({ where: { id: userId }, include: { profile: true } });
  if (!u || u.deletedAt) return;
  const prefs = (u.profile?.notificationPrefs ?? {}) as Record<string, unknown>;
  if (ALWAYS_EMAIL.has(email.template) || prefs[PREF_KEY[n.type]] !== false) queueEmail(u.email, email.template, email.content);
}

/** Notify every owner/admin of an organisation (billing events concern the people who manage the workspace). */
export async function notifyOrgManagers(organizationId: string, n: Parameters<typeof notifyUser>[1], email?: Parameters<typeof notifyUser>[2]) {
  const ms = await prisma.organizationMembership.findMany({ where: { organizationId, role: { in: ['OWNER', 'ADMIN'] } }, select: { userId: true } });
  for (const m of ms) await notifyUser(m.userId, n, email);
}
