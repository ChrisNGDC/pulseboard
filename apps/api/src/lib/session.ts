import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { User } from '@pulseboard/shared';
import type { DB } from '../db/client';
import { sessions, users } from '../db/schema';

export const SESSION_COOKIE = 'pb_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function sign(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('base64url');
}

/** Cookie value: <token>.<hmac> — tamper-evident and httpOnly at the cookie layer. */
export function signSessionToken(token: string, secret: string): string {
  return `${token}.${sign(token, secret)}`;
}

export function verifySessionCookie(value: string | undefined, secret: string): string | null {
  if (!value) return null;
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return null;

  const token = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  if (!token || !signature) return null;

  const expected = sign(token, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return token;
}

export async function createSession(
  db: DB,
  userId: string,
  secret: string,
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  // Opportunistic cleanup of expired sessions.
  await db.delete(sessions).where(lt(sessions.expiresAt, now.toISOString()));

  await db.insert(sessions).values({
    id: sha256Hex(token),
    userId,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });

  return signSessionToken(token, secret);
}

export async function resolveSession(
  db: DB,
  cookieValue: string | undefined,
  secret: string,
): Promise<User | null> {
  const token = verifySessionCookie(cookieValue, secret);
  if (!token) return null;

  const now = new Date().toISOString();
  const [row] = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
      avatarColor: users.avatarColor,
      lastSeenAt: users.lastSeenAt,
      createdAt: users.createdAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256Hex(token)), gt(sessions.expiresAt, now)))
    .limit(1);

  if (!row || !row.isActive) return null;
  return {
    ...row,
    role: row.role === 'admin' ? 'admin' : 'user',
  };
}

export async function destroySession(
  db: DB,
  cookieValue: string | undefined,
  secret: string,
): Promise<void> {
  const token = verifySessionCookie(cookieValue, secret);
  if (!token) return;
  await db.delete(sessions).where(eq(sessions.id, sha256Hex(token)));
}

/** Minimal Cookie header parser (used during the WebSocket upgrade). */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}
