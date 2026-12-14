import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { prisma, type AuthTokenType } from '@loomcad/database';
import { config } from '../config';

export const SESSION_COOKIE = 'loomcad_session';

export interface SessionClaims {
  sub: string;
  /** User.sessionVersion at sign-in; a mismatch means the session was revoked. */
  ver: number;
}

export function signSession(userId: string, ver: number): string {
  return jwt.sign({ sub: userId, ver } satisfies SessionClaims, config.jwtSecret, { expiresIn: '7d', issuer: 'loomcad' });
}

export function verifySession(token: string): SessionClaims | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret, { issuer: 'loomcad' });
    if (typeof decoded === 'object' && typeof decoded.sub === 'string') return { sub: decoded.sub, ver: typeof decoded.ver === 'number' ? decoded.ver : 0 };
    return null;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, userId: string, ver: number) {
  res.cookie(SESSION_COOKIE, signSession(userId, ver), {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    maxAge: 7 * 24 * 3600 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, 11);
export const verifyPassword = (pw: string, hash: string | null) => (hash ? bcrypt.compare(pw, hash) : Promise.resolve(false));

// ───────────── single-use tokens (email verification, password reset) ─────────────

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Create a token and return the raw value (only its hash is stored). Older unused tokens of the same type are invalidated. */
export async function issueToken(userId: string, type: AuthTokenType, ttlMs: number): Promise<string> {
  const raw = randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.authToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.authToken.create({ data: { userId, type, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + ttlMs) } }),
  ]);
  return raw;
}

/** Atomically consume a token. Returns the user id, or null if unknown, used or expired. */
export async function consumeToken(raw: string, type: AuthTokenType): Promise<string | null> {
  const tokenHash = sha256(raw);
  const t = await prisma.authToken.findUnique({ where: { tokenHash } });
  if (!t || t.type !== type || t.usedAt || t.expiresAt.getTime() < Date.now()) return null;
  // Conditional update so two concurrent requests cannot both consume it.
  const r = await prisma.authToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
  return r.count === 1 ? t.userId : null;
}
