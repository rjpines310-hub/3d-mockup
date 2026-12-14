import nodemailer, { type Transporter } from 'nodemailer';
import { prisma } from '@loomcad/database';
import { config } from '../config';

/**
 * Transactional email. With SMTP_URL set, mail is delivered through SMTP; otherwise it is written to the
 * EmailMessage table with status "logged" (viewable in Admin → Settings → Email outbox) and printed to the
 * console, so development never sends real mail.
 */
let transport: Transporter | null = null;
function smtp(): Transporter | null {
  if (!config.mail.smtpUrl) return null;
  transport ??= nodemailer.createTransport(config.mail.smtpUrl);
  return transport;
}

export type EmailTemplate =
  | 'verify-email'
  | 'password-reset'
  | 'password-changed'
  | 'payment-succeeded'
  | 'payment-failed'
  | 'renewal-upcoming'
  | 'subscription-canceled'
  | 'subscription-expired'
  | 'usage-warning'
  | 'ticket-reply'
  | 'account-suspended';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function layout(title: string, paragraphs: string[], cta?: { label: string; url: string }): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.55">${esc(p)}</p>`).join('');
  const button = cta
    ? `<p style="margin:22px 0"><a href="${esc(cta.url)}" style="background:#1f4d3a;color:#f3eee3;padding:11px 20px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">${esc(cta.label)}</a></p><p style="font-size:12px;color:#6b776f;word-break:break-all">${esc(cta.url)}</p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f3eee3;font-family:Inter,Segoe UI,Arial,sans-serif;color:#12301f">
<div style="max-width:520px;margin:0 auto;padding:32px 24px">
<div style="font-weight:700;font-size:18px;letter-spacing:-0.04em;margin-bottom:24px">dropmesh</div>
<div style="background:#faf8f3;border:1px solid #e2dacb;border-radius:12px;padding:26px">
<h1 style="font-size:19px;margin:0 0 16px">${esc(title)}</h1>${body}${button}</div>
<p style="font-size:11px;color:#8a968d;margin-top:18px">DropMesh · Where Design Meets Dimension.</p></div></body></html>`;
}

export interface EmailContent {
  subject: string;
  title: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
}

export async function sendEmail(to: string, template: EmailTemplate, content: EmailContent): Promise<void> {
  const text = [content.title, '', ...content.paragraphs, ...(content.cta ? ['', `${content.cta.label}: ${content.cta.url}`] : [])].join('\n');
  const html = layout(content.title, content.paragraphs, content.cta);
  const row = await prisma.emailMessage.create({ data: { to, subject: content.subject, text, html, template, status: 'queued' } });
  const t = smtp();
  if (!t) {
    await prisma.emailMessage.update({ where: { id: row.id }, data: { status: 'logged', sentAt: new Date() } });
    if (!config.isTest) console.log(`[mail:outbox] to=${to} subject="${content.subject}"${content.cta ? ` link=${content.cta.url}` : ''}`);
    return;
  }
  try {
    await t.sendMail({ from: config.mail.from, to, subject: content.subject, text, html });
    await prisma.emailMessage.update({ where: { id: row.id }, data: { status: 'sent', sentAt: new Date() } });
  } catch (e) {
    await prisma.emailMessage.update({ where: { id: row.id }, data: { status: 'failed', error: String((e as Error).message).slice(0, 500) } });
    console.error('[mail] send failed', (e as Error).message);
  }
}

/** Fire-and-forget wrapper: email failure must never fail the request that triggered it. */
export function queueEmail(to: string, template: EmailTemplate, content: EmailContent) {
  void sendEmail(to, template, content).catch((e) => console.error('[mail]', e));
}

export const link = (path: string) => `${config.appUrl}${path}`;
