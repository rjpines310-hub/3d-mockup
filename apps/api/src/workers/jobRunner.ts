import { prisma } from '@loomcad/database';
import { addMonth } from '@loomcad/subscription-engine';
import { storage } from '../lib/storage';
import { generateServerExport, SERVER_FORMATS, type ServerExportFormat } from '../services/exports';
import { runLifecycleTick } from '../services/subscriptions';
import { deliverSandboxEvent, sandboxId } from '../integrations/payments/sandbox';
import { config } from '../config';
import { reprocessFailedWebhooks } from '../routes/billing';
import { purgeProject } from '../routes/projects';
import { getSetting } from '../services/settings';
import { notifyUser } from '../services/notify';

/**
 * Background jobs backed by PostgreSQL (no Redis needed). ExportJob rows are the queue: a worker claims a
 * QUEUED row with FOR UPDATE SKIP LOCKED, so several API/worker processes can run safely side by side.
 * Runs inside the API by default; set JOBS_ENABLED=false there and run apps/workers to split it out.
 */
const MAX_ATTEMPTS = 3;

export async function claimNextExport(): Promise<{ id: string } | null> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "ExportJob" SET status = 'RUNNING', "startedAt" = now(), attempts = attempts + 1
    WHERE id = (
      SELECT id FROM "ExportJob" WHERE status = 'QUEUED' ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1
    ) RETURNING id`;
  return rows[0] ?? null;
}

export async function processExport(id: string) {
  const job = await prisma.exportJob.findUniqueOrThrow({ where: { id }, include: { project: { select: { id: true, name: true } } } });
  try {
    if (!SERVER_FORMATS.includes(job.format as ServerExportFormat)) throw new Error(`Unsupported server export format ${job.format}`);
    const out = await generateServerExport(job.format as ServerExportFormat, job.projectId, job.params as { views?: { label: string; key: string }[] });
    const ext = out.fileName.split('.').pop();
    const key = `exports/${job.projectId}/${job.id}.${ext}`;
    await storage.put(key, out.body, out.contentType);
    await prisma.exportJob.update({ where: { id }, data: { status: 'SUCCEEDED', fileKey: key, fileName: out.fileName, sizeBytes: out.body.length, finishedAt: new Date(), error: null } });
    if (job.requestedById) await notifyUser(job.requestedById, { type: 'project', title: `${out.fileName} is ready`, body: job.project.name, link: '/app/exports' });
  } catch (e) {
    const message = String((e as Error).message ?? e).slice(0, 500);
    const retry = job.attempts < MAX_ATTEMPTS && !/no saved design|Unsupported/.test(message);
    await prisma.exportJob.update({ where: { id }, data: { status: retry ? 'QUEUED' : 'FAILED', error: message, finishedAt: retry ? null : new Date() } });
    if (!retry && job.requestedById) await notifyUser(job.requestedById, { type: 'project', title: 'Export failed', body: `${job.format} for ${job.project.name}: ${message}`, link: '/app/exports' });
    console.error(`[jobs] export ${id} failed (attempt ${job.attempts}):`, message);
  }
}

/** Drain the export queue. */
export async function runExportQueue(max = 10) {
  for (let i = 0; i < max; i++) {
    const next = await claimNextExport();
    if (!next) return;
    await processExport(next.id);
  }
}

/** Requeue jobs stuck RUNNING (process died mid-job). */
async function recoverStuck() {
  await prisma.exportJob.updateMany({ where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - 10 * 60_000) } }, data: { status: 'QUEUED' } });
}

/**
 * Sandbox provider simulator: what a real processor does on its side at period end — charge the saved card
 * and send a webhook. Workspaces with settings.sandboxDeclineRenewals=true get declined renewals (retried daily).
 */
export async function runSandboxRenewals(now = new Date()) {
  if (!config.payments.sandboxEnabled) return;
  const due = await prisma.subscription.findMany({ where: { provider: 'sandbox', planId: 'premium', cancelAtPeriodEnd: false, status: { in: ['ACTIVE', 'PAST_DUE'] }, currentPeriodEnd: { lte: now } }, include: { organization: true } });
  for (const sub of due) {
    const lastFail = await prisma.payment.findFirst({ where: { subscriptionId: sub.id, status: 'FAILED' }, orderBy: { createdAt: 'desc' } });
    if (sub.status === 'PAST_DUE' && lastFail && now.getTime() - lastFail.createdAt.getTime() < 24 * 3600_000) continue;
    const decline = (sub.organization.settings as Record<string, unknown>)?.sandboxDeclineRenewals === true;
    if (decline) {
      await deliverSandboxEvent('payment.failed', { paymentId: sandboxId('pay'), subscriptionId: sub.providerSubscriptionId, organizationId: sub.organizationId, amountCents: sub.priceCents, currency: sub.currency, reason: 'Card declined (sandbox renewal)' });
    } else {
      const start = sub.currentPeriodEnd!;
      await deliverSandboxEvent('payment.succeeded', { paymentId: sandboxId('pay'), subscriptionId: sub.providerSubscriptionId, organizationId: sub.organizationId, amountCents: sub.priceCents, currency: sub.currency, periodStart: start.toISOString(), periodEnd: addMonth(start).toISOString(), methodSummary: 'Test card •••• 4242' });
    }
  }
}

/** Purge projects that have been in the trash longer than the retention period. */
async function purgeTrash() {
  const days = await getSetting('retention.deletedProjectDays');
  const old = await prisma.project.findMany({ where: { deletedAt: { lt: new Date(Date.now() - days * 86400_000) } }, select: { id: true }, take: 50 });
  for (const p of old) await purgeProject(p.id);
}

let timers: NodeJS.Timeout[] = [];
let busy = { exports: false, lifecycle: false };

export function startJobRunner() {
  if (!config.jobsEnabled || timers.length) return;
  const tickExports = async () => {
    if (busy.exports) return;
    busy.exports = true;
    try {
      await runExportQueue();
    } catch (e) {
      console.error('[jobs] export queue', (e as Error).message);
    } finally {
      busy.exports = false;
    }
  };
  const tickLifecycle = async () => {
    if (busy.lifecycle) return;
    busy.lifecycle = true;
    try {
      await recoverStuck();
      await runSandboxRenewals();
      await runLifecycleTick();
      await reprocessFailedWebhooks(20);
      await purgeTrash();
    } catch (e) {
      console.error('[jobs] lifecycle', (e as Error).message);
    } finally {
      busy.lifecycle = false;
    }
  };
  timers = [setInterval(tickExports, 2000), setInterval(tickLifecycle, 60_000)];
  setTimeout(tickLifecycle, 3000);
  console.log('[jobs] runner started (exports every 2 s, lifecycle every 60 s)');
}

export function stopJobRunner() {
  for (const t of timers) clearInterval(t);
  timers = [];
}

/** Wake the export worker immediately (called after enqueueing). */
export function kickExports() {
  if (!config.jobsEnabled) return;
  setImmediate(() => void runExportQueue(3).catch((e) => console.error('[jobs]', e)));
}
