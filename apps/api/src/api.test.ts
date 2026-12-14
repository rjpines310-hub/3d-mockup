import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '@loomcad/database';
import { createApp } from './app';

/**
 * Integration tests against the real PostgreSQL database (npm run db:start).
 * Skipped automatically if the database is not reachable.
 */
let dbUp = false;
try {
  await prisma.$queryRaw`SELECT 1`;
  dbUp = true;
} catch {
  dbUp = false;
}

const suffix = Date.now().toString(36);
const owner = { email: `owner_${suffix}@test.loomcad.dev`, password: 'correct-horse-1', name: 'Test Owner' };
const viewer = { email: `viewer_${suffix}@test.loomcad.dev`, password: 'correct-horse-2', name: 'Test Viewer' };

describe.skipIf(!dbUp)('API (integration)', () => {
  const app = createApp();
  const ownerAgent = request.agent(app);
  const viewerAgent = request.agent(app);
  let orgId = '';
  let projectId = '';

  beforeAll(async () => {
    const r = await ownerAgent.post('/api/auth/register').send({ ...owner, organizationName: 'Test Atelier' });
    expect(r.status).toBe(201);
    orgId = r.body.memberships[0].organizationId;
    expect(r.body.memberships[0].role).toBe('OWNER');
    const v = await viewerAgent.post('/api/auth/register').send(viewer);
    expect(v.status).toBe(201);
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { memberships: { some: { user: { email: { in: [owner.email, viewer.email] } } } } } });
    await prisma.auditLog.deleteMany({ where: { user: { email: { in: [owner.email, viewer.email] } } } });
    await prisma.user.deleteMany({ where: { email: { in: [owner.email, viewer.email] } } });
  });

  it('rejects invalid registration input', async () => {
    const r = await request(app).post('/api/auth/register').send({ email: 'nope', password: 'x', name: '' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('validation_error');
  });

  it('rejects duplicate email and wrong password', async () => {
    expect((await request(app).post('/api/auth/register').send(owner)).status).toBe(409);
    expect((await request(app).post('/api/auth/login').send({ email: owner.email, password: 'wrong-password' })).status).toBe(401);
  });

  it('requires authentication', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get(`/api/organizations/${orgId}/projects`)).status).toBe(401);
  });

  it('creates and lists projects with a default T-shirt document', async () => {
    const c = await ownerAgent.post(`/api/organizations/${orgId}/projects`).send({ name: 'SS27 Drop', description: 'Launch tees' });
    expect(c.status).toBe(201);
    projectId = c.body.id;
    const d = await ownerAgent.get(`/api/projects/${projectId}`);
    expect(d.body.document.garmentTemplateId).toBe('tshirt-classic');
    expect(d.body.document.measurements.chestWidth).toBeGreaterThan(40);
    const list = await ownerAgent.get(`/api/organizations/${orgId}/projects`);
    expect(list.body.map((p: { id: string }) => p.id)).toContain(projectId);
  });

  it('refuses templates that are not implemented yet', async () => {
    const r = await ownerAgent.post(`/api/organizations/${orgId}/projects`).send({ name: 'Cap', garmentTemplateId: 'cap' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('template_unavailable');
  });

  it('validates design documents on save', async () => {
    const d = (await ownerAgent.get(`/api/projects/${projectId}`)).body.document;
    const bad = await ownerAgent.patch(`/api/projects/${projectId}`).send({ document: { ...d, colorHex: 'red' } });
    expect(bad.status).toBe(400);
    const blob = await ownerAgent.patch(`/api/projects/${projectId}`).send({ document: { ...d, assets: [{ id: 'a', name: 'x', url: 'data:image/png;base64,AAAA', mimeType: 'image/png', width: 1, height: 1 }] } });
    expect(blob.status).toBe(400);
    const ok = await ownerAgent.patch(`/api/projects/${projectId}`).send({ document: { ...d, colorHex: '#112233' } });
    expect(ok.status).toBe(200);
    expect((await ownerAgent.get(`/api/projects/${projectId}`)).body.document.colorHex).toBe('#112233');
  });

  it('snapshots and lists versions', async () => {
    const v = await ownerAgent.post(`/api/projects/${projectId}/versions`).send({ label: 'First proof' });
    expect(v.status).toBe(201);
    expect(v.body.number).toBe(1);
    const list = await ownerAgent.get(`/api/projects/${projectId}/versions`);
    expect(list.body).toHaveLength(1);
  });

  it('enforces organisation membership and role permissions', async () => {
    expect((await viewerAgent.get(`/api/projects/${projectId}`)).status).toBe(404);
    const add = await ownerAgent.post(`/api/organizations/${orgId}/members`).send({ email: viewer.email, role: 'VIEWER' });
    expect(add.status).toBe(201);
    expect((await viewerAgent.get(`/api/projects/${projectId}`)).status).toBe(200);
    expect((await viewerAgent.patch(`/api/projects/${projectId}`).send({ name: 'hijack' })).status).toBe(403);
    expect((await viewerAgent.delete(`/api/projects/${projectId}`)).status).toBe(403);
    expect((await viewerAgent.post(`/api/organizations/${orgId}/members`).send({ email: owner.email })).status).toBe(403);
  });

  it('protects the last owner', async () => {
    const me = (await ownerAgent.get('/api/auth/me')).body.user.id;
    const r = await ownerAgent.patch(`/api/organizations/${orgId}/members/${me}`).send({ role: 'ADMIN' });
    expect(r.status).toBe(409);
  });

  it('accepts real images and rejects disguised files', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
    const ok = await ownerAgent.post(`/api/projects/${projectId}/assets`).field('width', '1').field('height', '1').attach('file', png, { filename: 'dot.png', contentType: 'image/png' });
    expect(ok.status).toBe(201);
    expect(ok.body.url).toMatch(/^\/api\/assets\//);
    const file = await ownerAgent.get(ok.body.url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    const fake = await ownerAgent.post(`/api/projects/${projectId}/assets`).field('width', '1').field('height', '1').attach('file', Buffer.from('MZ not an image'), { filename: 'evil.png', contentType: 'image/png' });
    expect(fake.status).toBe(415);
  });

  it('writes an audit trail', async () => {
    const logs = await ownerAgent.get(`/api/organizations/${orgId}/audit`);
    const actions = logs.body.map((l: { action: string }) => l.action);
    expect(actions).toEqual(expect.arrayContaining(['project.create', 'project.save', 'member.add', 'asset.upload']));
  });
});
