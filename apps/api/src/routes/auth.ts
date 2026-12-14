import { Router, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { prisma, type User } from '@loomcad/database';
import type { SessionDto } from '@loomcad/shared-types';
import { z } from 'zod';
import { SESSION_COOKIE, clearSessionCookie, consumeToken, hashPassword, issueToken, setSessionCookie, verifyPassword, verifySession } from '../lib/auth';
import { HttpError, parse } from '../lib/http';
import { changePasswordSchema, loginSchema, passwordSchema, registerSchema } from '../lib/schemas';
import { requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/security';
import { audit } from '../lib/audit';
import { uniqueSlug } from '../lib/slug';
import { link, queueEmail } from '../services/mailer';
import { notifyUser } from '../services/notify';
import { getSetting } from '../services/settings';
import { ensurePlans } from '../services/entitlements';
import { config } from '../config';

export const authRouter = Router();

const HOUR = 3600_000;
const loginLimit = rateLimit({ name: 'login', windowMs: 15 * 60_000, max: 10, key: (req) => `${req.ip}:${String(req.body?.email ?? '').toLowerCase()}` });
const registerLimit = rateLimit({ name: 'register', windowMs: HOUR, max: 10 });
const emailLimit = rateLimit({ name: 'auth-email', windowMs: HOUR, max: 6 });

export async function sessionFor(userId: string): Promise<SessionDto> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true, memberships: { include: { organization: true }, orderBy: { createdAt: 'asc' } } },
  });
  if (!user || user.deletedAt) throw new HttpError(401, 'Session user no longer exists', 'unauthenticated');
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: !!user.emailVerifiedAt,
      accountType: user.accountType,
      platformRole: user.platformRole,
      onboarded: !!user.onboardedAt,
      hasPassword: !!user.passwordHash,
      avatarUrl: user.profile?.avatarKey ? `/api/account/avatar/${user.id}?v=${user.profile.updatedAt.getTime()}` : null,
    },
    memberships: user.memberships.map((m) => ({
      organizationId: m.organizationId,
      organizationName: m.organization.name,
      organizationSlug: m.organization.slug,
      role: m.role,
    })),
  };
}

async function sendVerification(user: Pick<User, 'id' | 'email' | 'name'>) {
  const token = await issueToken(user.id, 'EMAIL_VERIFY', 48 * HOUR);
  queueEmail(user.email, 'verify-email', {
    subject: 'Verify your DropMesh email',
    title: `Welcome to DropMesh, ${user.name.split(' ')[0]}`,
    paragraphs: ['Confirm your email address to secure your account and unlock checkout and team invites.', 'This link expires in 48 hours.'],
    cta: { label: 'Verify email', url: link(`/verify-email?token=${encodeURIComponent(token)}`) },
  });
}

/** Create a user with their own workspace on the Free plan. */
export async function createUserWithWorkspace(data: { email: string; name: string; passwordHash: string | null; accountType: User['accountType']; companyName?: string | null; googleId?: string; verified?: boolean }) {
  const orgName = data.companyName || `${data.name}'s Studio`;
  await ensurePlans();
  return prisma.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        email: data.email,
        name: data.name,
        passwordHash: data.passwordHash,
        accountType: data.accountType,
        googleId: data.googleId ?? null,
        emailVerifiedAt: data.verified ? new Date() : null,
        profile: { create: { notificationPrefs: { billing: true, usageWarnings: true, productUpdates: true, support: true } } },
      },
    });
    const org = await tx.organization.create({ data: { name: orgName, slug: await uniqueSlug(orgName, tx) } });
    await tx.organizationMembership.create({ data: { userId: u.id, organizationId: org.id, role: 'OWNER' } });
    await tx.subscription.create({ data: { organizationId: org.id, planId: 'free', status: 'ACTIVE' } });
    return u;
  });
}

authRouter.get('/config', async (_req, res) => {
  res.json({ googleEnabled: !!(config.google.clientId && config.google.clientSecret), registrationOpen: await getSetting('platform.registrationOpen') });
});

authRouter.post('/register', registerLimit, async (req, res) => {
  if (!(await getSetting('platform.registrationOpen'))) throw new HttpError(403, 'Registration is temporarily closed.', 'registration_closed');
  const body = parse(registerSchema, req.body);
  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) throw new HttpError(409, 'An account with this email already exists', 'email_taken');
  const user = await createUserWithWorkspace({ email: body.email, name: body.name, passwordHash: await hashPassword(body.password), accountType: body.accountType, companyName: body.companyName });
  req.userId = user.id;
  await audit(req, 'user.register', 'User', user.id, null, { accountType: body.accountType });
  await sendVerification(user);
  setSessionCookie(res, user.id, user.sessionVersion);
  res.status(201).json(await sessionFor(user.id));
});

authRouter.post('/login', loginLimit, async (req, res) => {
  const body = parse(loginSchema, req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email } });
  // Same message for unknown email and wrong password (no account enumeration).
  if (!user || user.deletedAt || !(await verifyPassword(body.password, user.passwordHash))) throw new HttpError(401, 'Invalid email or password', 'invalid_credentials');
  if (user.status === 'SUSPENDED') throw new HttpError(403, 'This account is suspended. Contact support.', 'suspended');
  req.userId = user.id;
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit(req, 'user.login', 'User', user.id, null);
  setSessionCookie(res, user.id, user.sessionVersion);
  res.json(await sessionFor(user.id));
});

authRouter.post('/logout', (_req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

/** Session probe for the SPA: 200 with `null` when signed out (no 401 noise in the console). */
authRouter.get('/session', async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  const claims = token ? verifySession(token) : null;
  if (!claims) {
    res.json(null);
    return;
  }
  const u = await prisma.user.findUnique({ where: { id: claims.sub }, select: { sessionVersion: true, status: true, deletedAt: true } });
  if (!u || u.deletedAt || u.sessionVersion !== claims.ver || u.status === 'SUSPENDED') {
    clearSessionCookie(res);
    res.json(null);
    return;
  }
  res.json(await sessionFor(claims.sub));
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json(await sessionFor(req.userId!));
});

// ───────────── email verification ─────────────

authRouter.post('/verify-email', emailLimit, async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(10).max(200) }), req.body);
  const userId = await consumeToken(token, 'EMAIL_VERIFY');
  if (!userId) throw new HttpError(400, 'This verification link is invalid or has expired.', 'invalid_token');
  await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  req.userId = userId;
  await audit(req, 'user.verify_email', 'User', userId, null);
  res.json({ ok: true });
});

authRouter.post('/resend-verification', requireAuth, emailLimit, async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
  if (u.emailVerifiedAt) {
    res.json({ ok: true, alreadyVerified: true });
    return;
  }
  await sendVerification(u);
  res.json({ ok: true });
});

// ───────────── password reset / change ─────────────

authRouter.post('/forgot-password', emailLimit, async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  const u = await prisma.user.findUnique({ where: { email } });
  // Always 200: never reveal whether an account exists.
  if (u && !u.deletedAt && u.status === 'ACTIVE') {
    const token = await issueToken(u.id, 'PASSWORD_RESET', HOUR);
    queueEmail(u.email, 'password-reset', {
      subject: 'Reset your DropMesh password',
      title: 'Reset your password',
      paragraphs: ['Someone asked to reset the password for this DropMesh account. If it was you, choose a new password below. The link expires in 1 hour.', 'If you did not ask for this, you can ignore this email.'],
      cta: { label: 'Choose a new password', url: link(`/reset-password?token=${encodeURIComponent(token)}`) },
    });
  }
  res.json({ ok: true });
});

authRouter.post('/reset-password', emailLimit, async (req, res) => {
  const { token, password } = parse(z.object({ token: z.string().min(10).max(200), password: passwordSchema }), req.body);
  const userId = await consumeToken(token, 'PASSWORD_RESET');
  if (!userId) throw new HttpError(400, 'This reset link is invalid or has expired.', 'invalid_token');
  // Bump sessionVersion: every existing session is signed out. Reset also proves email ownership.
  const u = await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(password), sessionVersion: { increment: 1 }, emailVerifiedAt: { set: new Date() } } });
  req.userId = userId;
  await audit(req, 'user.password_reset', 'User', userId, null);
  await notifyUser(userId, { type: 'system', title: 'Your password was reset' }, { template: 'password-changed', content: { subject: 'Your DropMesh password was changed', title: 'Password changed', paragraphs: ['Your password was just reset and all other sessions were signed out. If this was not you, contact support immediately.'] } });
  setSessionCookie(res, u.id, u.sessionVersion);
  res.json(await sessionFor(u.id));
});

authRouter.post('/change-password', requireAuth, loginLimit, async (req, res) => {
  const body = parse(changePasswordSchema, req.body);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
  if (u.passwordHash && !(await verifyPassword(body.currentPassword ?? '', u.passwordHash))) throw new HttpError(400, 'Current password is incorrect', 'wrong_password');
  const updated = await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(body.newPassword), sessionVersion: { increment: 1 } } });
  await audit(req, 'user.password_change', 'User', u.id, null);
  await notifyUser(u.id, { type: 'system', title: 'Your password was changed' }, { template: 'password-changed', content: { subject: 'Your DropMesh password was changed', title: 'Password changed', paragraphs: ['Your password was changed and other sessions were signed out. If this was not you, reset your password and contact support.'] } });
  setSessionCookie(res, updated.id, updated.sessionVersion);
  res.json({ ok: true });
});

/** Sign out everywhere else: bump the version and re-issue this session. */
authRouter.post('/sessions/revoke', requireAuth, async (req, res) => {
  const u = await prisma.user.update({ where: { id: req.userId! }, data: { sessionVersion: { increment: 1 } } });
  await audit(req, 'user.sessions_revoke', 'User', u.id, null);
  setSessionCookie(res, u.id, u.sessionVersion);
  res.json({ ok: true });
});

// ───────────── Google OAuth (optional; enabled when GOOGLE_CLIENT_ID/SECRET are set) ─────────────

const OAUTH_STATE = 'dm_oauth_state';
const googleRedirect = () => `${config.apiPublicUrl}/api/auth/google/callback`;

authRouter.get('/google/start', (req: Request, res: Response) => {
  if (!config.google.clientId) throw new HttpError(404, 'Google sign-in is not configured', 'not_configured');
  const state = randomBytes(16).toString('hex');
  res.cookie(OAUTH_STATE, state, { httpOnly: true, sameSite: 'lax', secure: config.isProduction, maxAge: 10 * 60_000, path: '/api/auth/google' });
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({ client_id: config.google.clientId, redirect_uri: googleRedirect(), response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' }).toString();
  res.redirect(u.toString());
});

authRouter.get('/google/callback', async (req, res) => {
  const fail = (reason: string) => res.redirect(`${config.appUrl}/login?error=${encodeURIComponent(reason)}`);
  const { code, state } = req.query as Record<string, string | undefined>;
  if (!config.google.clientId || !code || !state || state !== req.cookies?.[OAUTH_STATE]) return fail('Google sign-in failed. Please try again.');
  res.clearCookie(OAUTH_STATE, { path: '/api/auth/google' });
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: config.google.clientId, client_secret: config.google.clientSecret, redirect_uri: googleRedirect(), grant_type: 'authorization_code' }),
  });
  if (!tokenRes.ok) return fail('Google sign-in failed.');
  const tok = (await tokenRes.json()) as { access_token?: string };
  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } });
  if (!infoRes.ok) return fail('Google sign-in failed.');
  const info = (await infoRes.json()) as { sub: string; email?: string; email_verified?: boolean; name?: string };
  if (!info.email || !info.email_verified) return fail('Your Google account email is not verified.');
  const email = info.email.toLowerCase();
  let user = await prisma.user.findFirst({ where: { OR: [{ googleId: info.sub }, { email }] } });
  if (user?.deletedAt) return fail('This account was deleted.');
  if (user?.status === 'SUSPENDED') return fail('This account is suspended.');
  if (!user) {
    if (!(await getSetting('platform.registrationOpen'))) return fail('Registration is temporarily closed.');
    user = await createUserWithWorkspace({ email, name: info.name ?? email.split('@')[0]!, passwordHash: null, accountType: 'INDIVIDUAL', googleId: info.sub, verified: true });
    req.userId = user.id;
    await audit(req, 'user.register', 'User', user.id, null, { via: 'google' });
  } else {
    // Link Google to an existing email account (Google verified the email).
    user = await prisma.user.update({ where: { id: user.id }, data: { googleId: user.googleId ?? info.sub, emailVerifiedAt: user.emailVerifiedAt ?? new Date(), lastLoginAt: new Date() } });
    req.userId = user.id;
    await audit(req, 'user.login', 'User', user.id, null, { via: 'google' });
  }
  setSessionCookie(res, user.id, user.sessionVersion);
  res.redirect(`${config.appUrl}${user.onboardedAt ? '/app' : '/app/onboarding'}`);
});
