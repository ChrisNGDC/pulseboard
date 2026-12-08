import type { FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { users } from '../db/schema';
import { HttpError, unauthorized } from './errors';
import { resolveSession, SESSION_COOKIE } from './session';

/** Routes a user with a pending forced password change may still call. */
const PASSWORD_CHANGE_ALLOWLIST = new Set([
  '/api/me',
  '/api/auth/change-password',
  '/api/auth/logout',
  '/api/auth/config',
]);

const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

export async function authenticate(req: FastifyRequest): Promise<void> {
  const user = await resolveSession(
    req.server.db,
    req.cookies[SESSION_COOKIE],
    req.server.sessionSecret,
  );
  if (!user) throw unauthorized();
  req.user = user;

  const route = req.routeOptions.url ?? req.raw.url?.split('?')[0] ?? '';
  if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWLIST.has(route)) {
    throw new HttpError(
      403,
      'password_change_required',
      'You must change your password before continuing',
    );
  }

  const lastSeen = user.lastSeenAt ? Date.parse(user.lastSeenAt) : 0;
  if (!Number.isFinite(lastSeen) || Date.now() - lastSeen > LAST_SEEN_THROTTLE_MS) {
    const now = new Date().toISOString();
    await req.server.db.update(users).set({ lastSeenAt: now }).where(eq(users.id, user.id));
    req.user = { ...user, lastSeenAt: now };
  }
}
