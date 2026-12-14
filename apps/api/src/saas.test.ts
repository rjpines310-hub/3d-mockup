import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '@loomcad/database';
import { createApp } from './app';
import { sandboxSignatureHeader } from './integrations/payments/sandbox';
import { runLifecycleTick } from './services/subscriptions';
import { claimNextExport, processExport, runSandboxRenewals } from './workers/jobRunner';
import { invalidatePlans } from './services/entitlements';

/** SaaS flows against the real database: auth lifecycle, entitlements, billing lifecycle, admin, exports. */
let dbUp = false;
try {
  await prisma.$queryRaw`SELECT 1`;
  dbUp = true;
} catch {
  dbUp = false;
}

const sfx = Date.now().toString(36);
const emails = { a: `saas_a_${sfx}@test.loomcad.dev`, b: `saas_b_${sfx}@test.loomcad.dev`, admin: `saas_admin_${sfx}@test.loomcad.dev` };
const pw = 'Design-2026';

async function lastEmailLink(to: string, path: string): Promise<string> {
  const m = await prisma.emailMessage.findFirst({ where: { to, text: { contains: path } }, orderBy: { createdAt: 'desc' } });
  const token = m?.text.match(new RegExp(`${path}\\?token=([^\\s]+)`))?.[1];
  if (!token) throw new Error(`no ${path} email for ${to}`);
  return decodeURIComponent(token);
}

describe.skipIf(!dbUp)('SaaS platform (integration)', () => {
  const app = createApp();
  const a = request.agent(app);
  const b = request.agent(app);
  const admin = request.agent(app);
  let orgA = '';

  beforeAll(async () => {
    const r = await a.post('/api/auth/register').send({ name: 'Ana Designer', email: emails.a, password: pw, confirmPassword: pw, accountType: 'BRAND', companyName: 'Ana Label' });
    expect(r.status).toBe(201);
    orgA = r.body.memberships[0].organizationId;
    expect(r.body.user.emailVerified).toBe(false);
    expect((await b.post('/api/auth/register').send({ name: 'Ben', email: emails.b, password: pw })).status).toBe(201);
    expect((await admin.post('/api/auth/register').send({ name: 'Admin', email: emails.admin, password: pw })).status).toBe(201);
    await prisma.user.update({ where: { email: emails.admin }, data: { platformRole: 'ADMIN' } });
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({ where: { email: { in: Object.values(emails) } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    await prisma.organization.deleteMany({ where: { memberships: { some: { userId: { in: ids } } } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
    await prisma.supportTicket.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.emailMessage.deleteMany({ where: { to: { in: Object.values(emails) } } });
    await prisma.subscriptionPlan.update({ where: { id: 'premium' }, data: { priceCents: 499 } });
    invalidatePlans();
  });

  it('validates registration (password rules, confirmation)', async () => {
    const weak = await request(app).post('/api/auth/register').send({ name: 'x', email: `w_${sfx}@t.dev`, password: 'abcdefgh' });
    expect(weak.status).toBe(400);
    const mismatch = await request(app).post('/api/auth/register').send({ name: 'x', email: `w_${sfx}@t.dev`, password: pw, confirmPassword: 'nope' });
    expect(mismatch.status).toBe(400);
  });

  it('verifies email with a single-use token', async () => {
    const token = await lastEmailLink(emails.a, '/verify-email');
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(200);
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(400);
    expect((await a.get('/api/auth/me')).body.user.emailVerified).toBe(true);
  });

  it('resets a password and revokes older sessions', async () => {
    const other = request.agent(app);
    expect((await other.post('/api/auth/login').send({ email: emails.b, password: pw })).status).toBe(200);
    expect((await request(app).post('/api/auth/forgot-password').send({ email: emails.b })).status).toBe(200);
    expect((await request(app).post('/api/auth/forgot-password').send({ email: `nobody_${sfx}@t.dev` })).status).toBe(200);
    const token = await lastEmailLink(emails.b, '/reset-password');
    const r = await b.post('/api/auth/reset-password').send({ token, password: 'NewPass-2027' });
    expect(r.status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect((await b.get('/api/auth/me')).status).toBe(200);
    expect((await request(app).post('/api/auth/login').send({ email: emails.b, password: pw })).status).toBe(401);
  });

  it('blocks cross-site state-changing requests', async () => {
    const r = await a.post(`/api/organizations/${orgA}/projects`).set('Origin', 'https://evil.example').send({ name: 'x' });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('bad_origin');
  });

  it('enforces the Free plan: 3 active projects, basic templates', async () => {
    for (let i = 1; i <= 3; i++) expect((await a.post(`/api/organizations/${orgA}/projects`).send({ name: `P${i}` })).status).toBe(201);
    const fourth = await a.post(`/api/organizations/${orgA}/projects`).send({ name: 'P4' });
    expect(fourth.status).toBe(402);
    expect(fourth.body.error.code).toBe('plan_limit');
    expect(fourth.body.error.details).toMatchObject({ limit: 'projects', max: 3, planId: 'free' });
    // Archiving frees a slot; un-archiving is blocked while at the limit.
    const list = (await a.get(`/api/organizations/${orgA}/projects`)).body as { id: string }[];
    expect((await a.patch(`/api/projects/${list[0]!.id}`).send({ status: 'ARCHIVED' })).status).toBe(200);
    expect((await a.post(`/api/organizations/${orgA}/projects`).send({ name: 'P4' })).status).toBe(201);
    expect((await a.patch(`/api/projects/${list[0]!.id}`).send({ status: 'DRAFT' })).status).toBe(402);
    // Premium-only template and design features.
    expect((await a.post(`/api/organizations/${orgA}/projects`).send({ name: 'H', garmentTemplateId: 'hoodie-pullover' })).status).toBe(402);
    const p = list[1]!.id;
    const doc = (await a.get(`/api/projects/${p}`)).body.document;
    const silk = await a.patch(`/api/projects/${p}`).send({ document: { ...doc, fabricId: 'silk' } });
    expect(silk.body.error?.details?.limit).toBe('fabric');
    const custom = await a.patch(`/api/projects/${p}`).send({ document: { ...doc, size: 'custom' } });
    expect(custom.body.error?.details?.limit).toBe('advancedMeasurements');
  });

  it('soft-deletes projects to the trash and restores them', async () => {
    const list = (await a.get(`/api/organizations/${orgA}/projects?status=ACTIVE`)).body as { id: string }[];
    const id = list[0]!.id;
    expect((await a.delete(`/api/projects/${id}`)).status).toBe(204);
    expect((await a.get(`/api/projects/${id}`)).status).toBe(404);
    const trash = (await a.get(`/api/organizations/${orgA}/projects?status=DELETED`)).body as { id: string }[];
    expect(trash.map((x) => x.id)).toContain(id);
    expect((await a.post(`/api/projects/${id}/restore`)).status).toBe(200);
  });

  it('gates tech packs behind Premium', async () => {
    const id = ((await a.get(`/api/organizations/${orgA}/projects?status=ACTIVE`)).body as { id: string }[])[0]!.id;
    const r = await a.post(`/api/projects/${id}/exports`).field('format', 'techpack-pdf');
    expect(r.status).toBe(402);
    expect(r.body.error.details.limit).toBe('techPacks');
    const csv = await a.post(`/api/projects/${id}/exports`).field('format', 'measurements-csv');
    expect(csv.status).toBe(202);
  });

  it('requires a verified email for checkout and never trusts the redirect', async () => {
    const orgB = (await b.get('/api/auth/me')).body.memberships[0].organizationId;
    await prisma.user.update({ where: { email: emails.b }, data: { emailVerifiedAt: null } });
    expect((await b.post('/api/billing/checkout').send({ organizationId: orgB })).body.error.code).toBe('email_unverified');
    // Returning to the success URL does nothing on its own.
    expect((await a.get(`/api/billing/organizations/${orgA}`)).body.subscription.effectivePlanId).toBe('free');
  });

  it('rejects webhooks with a bad signature', async () => {
    const body = JSON.stringify({ id: 'evt_x', type: 'payment.succeeded', created: new Date().toISOString(), data: { organizationId: orgA } });
    const r = await request(app).post('/api/webhooks/sandbox').set('Content-Type', 'application/json').set('X-Sandbox-Signature', 't=1,v1=00').send(body);
    expect(r.status).toBe(400);
  });

  it('upgrades through sandbox checkout → signed webhook → Premium entitlements', async () => {
    const co = await a.post('/api/billing/checkout').send({ organizationId: orgA });
    expect(co.status).toBe(201);
    const page = await a.get(new URL(co.body.url).pathname);
    expect(page.text).toContain('Pay $4.99');
    const done = await a.post(`/api/billing/sandbox/checkout/${co.body.checkoutSessionId}/complete`).type('form').send({ outcome: 'success' });
    expect(done.status).toBe(302);
    const bill = (await a.get(`/api/billing/organizations/${orgA}`)).body;
    expect(bill.subscription.effectivePlanId).toBe('premium');
    expect(bill.subscription.autoRenews).toBe(true);
    expect(bill.payments[0]).toMatchObject({ status: 'SUCCEEDED', amount: '$4.99' });
    expect(bill.invoices[0].number).toMatch(/^DM-\d{4}-\d{6}$/);
    expect((await a.post(`/api/organizations/${orgA}/projects`).send({ name: 'Hoodie', garmentTemplateId: 'hoodie-pullover' })).status).toBe(201);
    expect((await a.post('/api/billing/checkout').send({ organizationId: orgA })).status).toBe(409);
  });

  it('processes duplicate webhook deliveries once', async () => {
    const pay = await prisma.payment.findFirstOrThrow({ where: { organizationId: orgA } });
    const body = JSON.stringify({ id: `evt_dup_${sfx}`, type: 'payment.succeeded', created: new Date().toISOString(), data: { paymentId: pay.providerPaymentId, organizationId: orgA, amountCents: 499, currency: 'USD' } });
    for (let i = 0; i < 2; i++) {
      const r = await request(app).post('/api/webhooks/sandbox').set('Content-Type', 'application/json').set('X-Sandbox-Signature', sandboxSignatureHeader(body)).send(body);
      expect(r.status).toBe(200);
    }
    expect(await prisma.payment.count({ where: { organizationId: orgA } })).toBe(1);
  });

  it('generates a tech pack PDF in the background for Premium', async () => {
    const id = ((await a.get(`/api/organizations/${orgA}/projects?status=ACTIVE`)).body as { id: string }[])[0]!.id;
    const q = await a.post(`/api/projects/${id}/exports`).field('format', 'techpack-pdf');
    expect(q.status).toBe(202);
    for (let next = await claimNextExport(); next; next = await claimNextExport()) await processExport(next.id);
    const job = (await a.get(`/api/exports/${q.body.id}`)).body;
    expect(job.status).toBe('SUCCEEDED');
    const file = await a.get(job.downloadUrl).buffer(true).parse((res, cb) => {
      const c: Buffer[] = [];
      res.on('data', (d: Buffer) => c.push(d));
      res.on('end', () => cb(null, Buffer.concat(c)));
    });
    expect((file.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const dxf = await a.post(`/api/projects/${id}/exports`).field('format', 'pattern-dxf');
    expect(dxf.status).toBe(202);
  });

  it('cancels at period end, keeps access, then returns to Free without deleting data', async () => {
    const c = await a.post('/api/billing/cancel').send({ organizationId: orgA, reason: 'test' });
    expect(c.body).toMatchObject({ cancelAtPeriodEnd: true, effectivePlanId: 'premium' });
    const projectsBefore = await prisma.project.count({ where: { organizationId: orgA } });
    await prisma.subscription.update({ where: { organizationId: orgA }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    await runLifecycleTick();
    const bill = (await a.get(`/api/billing/organizations/${orgA}`)).body;
    expect(bill.subscription.effectivePlanId).toBe('free');
    expect(await prisma.project.count({ where: { organizationId: orgA } })).toBe(projectsBefore);
    expect((await a.post(`/api/organizations/${orgA}/projects`).send({ name: 'more' })).status).toBe(402);
  });

  it('handles failed renewals with a grace period, then expiry', async () => {
    const co = await a.post('/api/billing/checkout').send({ organizationId: orgA });
    await a.post(`/api/billing/sandbox/checkout/${co.body.checkoutSessionId}/complete`).type('form').send({ outcome: 'success' });
    await prisma.organization.update({ where: { id: orgA }, data: { settings: { sandboxDeclineRenewals: true } } });
    await prisma.subscription.update({ where: { organizationId: orgA }, data: { currentPeriodEnd: new Date(Date.now() - 1000) } });
    await runSandboxRenewals();
    let sub = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgA } });
    expect(sub.status).toBe('PAST_DUE');
    expect(sub.graceUntil!.getTime()).toBeGreaterThan(Date.now());
    expect((await a.get(`/api/billing/organizations/${orgA}`)).body.subscription.effectivePlanId).toBe('premium');
    await prisma.subscription.update({ where: { organizationId: orgA }, data: { graceUntil: new Date(Date.now() - 1000) } });
    await runLifecycleTick();
    sub = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgA } });
    expect(sub.planId).toBe('free');
    const notes = (await a.get('/api/notifications')).body.items.map((n: { title: string }) => n.title);
    expect(notes).toEqual(expect.arrayContaining(['Payment failed', 'Your workspace is now on Free']));
  });

  it('protects the admin portal and audits admin changes', async () => {
    expect((await a.get('/api/admin/overview')).status).toBe(403);
    const o = await admin.get('/api/admin/overview');
    expect(o.status).toBe(200);
    expect(o.body.totals.users).toBeGreaterThan(0);
    const price = await admin.patch('/api/admin/plans/premium').send({ priceCents: 599 });
    expect(price.body.priceCents).toBe(599);
    expect((await request(app).get('/api/billing/plans')).body.find((p: { id: string }) => p.id === 'premium').price).toBe('$5.99');
    expect((await admin.patch('/api/admin/plans/free').send({ priceCents: 100 })).status).toBe(400);
    const logs = (await admin.get('/api/admin/audit?adminOnly=true')).body.logs.map((l: { action: string }) => l.action);
    expect(logs).toContain('admin.plan_price');
    // Suspension ends sessions immediately.
    const userB = await prisma.user.findUniqueOrThrow({ where: { email: emails.b } });
    expect((await admin.post(`/api/admin/users/${userB.id}/suspend`).send({ reason: 'test suspension' })).status).toBe(200);
    expect((await b.get('/api/auth/me')).status).toBe(401);
    expect((await admin.post(`/api/admin/users/${userB.id}/reactivate`)).status).toBe(200);
  });

  it('runs the support ticket loop between customer and staff', async () => {
    const t = await a.post('/api/support/tickets').send({ subject: 'Export question', category: 'studio', message: 'How do I export DXF?' });
    expect(t.status).toBe(201);
    const r = await admin.post(`/api/admin/tickets/${t.body.id}/reply`).send({ body: 'Use Exports → Pattern DXF.' });
    expect(r.body.status).toBe('PENDING');
    const mine = (await a.get(`/api/support/tickets/${t.body.id}`)).body;
    expect(mine.messages.at(-1)).toMatchObject({ isStaff: true, author: 'DropMesh Support' });
  });
});
