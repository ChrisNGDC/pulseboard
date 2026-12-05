import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  changePasswordInputSchema,
  loginInputSchema,
  registerInputSchema,
  type AuthConfig,
  type User,
} from '@pulseboard/shared';
import { users } from '../db/schema';
import {
  acceptInvite,
  autoAcceptPendingInvites,
  countUsers,
  createPersonalWorkspace,
  findInviteByToken,
  inviteIsUsable,
  pendingInvitesForEmail,
} from '../lib/accounts';
import { HttpError, badRequest, forbidden, unauthorized } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { hashPassword, verifyPassword } from '../lib/password';
import {
  createSession,
  destroySession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from '../lib/session';
import { getSignupMode } from '../lib/settings';

type UserRow = typeof users.$inferSelect;

export function toPublicUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    email: row.email ?? null,
    role: row.role === 'admin' ? 'admin' : 'user',
    isActive: row.isActive,
    mustChangePassword: row.mustChangePassword,
    avatarColor: row.avatarColor ?? null,
    lastSeenAt: row.lastSeenAt ?? null,
    createdAt: row.createdAt,
  };
}

function setSessionCookie(reply: FastifyReply, value: string): void {
  reply.setCookie(SESSION_COOKIE, value, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

function configFor(app: FastifyInstance): AuthConfig {
  const signupMode = getSignupMode(app.db);
  const needsBootstrap = countUsers(app.db) === 0;
  return {
    signupMode,
    registrationOpen: needsBootstrap || signupMode !== 'closed',
    needsBootstrap,
  };
}

export function authRoutes(app: FastifyInstance): void {
  app.get('/api/auth/config', async () => configFor(app));

  app.post('/api/auth/register', async (req, reply) => {
    const input = registerInputSchema.parse(req.body);
    const username = input.username.toLowerCase();
    const email = input.email ? input.email.toLowerCase() : null;

    const existing = app.db.select().from(users).where(eq(users.username, username)).get();
    if (existing) {
      throw new HttpError(409, 'username_taken', 'That username is already taken');
    }
    if (email) {
      const emailTaken = app.db.select().from(users).where(eq(users.email, email)).get();
      if (emailTaken) {
        throw new HttpError(409, 'email_taken', 'That email is already registered');
      }
    }

    const isFirstUser = countUsers(app.db) === 0;
    const signupMode = getSignupMode(app.db);

    if (!isFirstUser) {
      if (signupMode === 'closed') {
        throw forbidden('Registration is closed on this instance');
      }
      if (signupMode === 'invite_only') {
        const tokenInvite = input.inviteToken ? findInviteByToken(app.db, input.inviteToken) : null;
        const emailInvites = email ? pendingInvitesForEmail(app.db, email) : [];
        if (!tokenInvite && emailInvites.length === 0) {
          throw forbidden('An invite is required to register');
        }
      }
    }

    // Validate the explicit token before creating the account so a bad link
    // never leaves a half-applied registration behind.
    const tokenInvite = input.inviteToken ? findInviteByToken(app.db, input.inviteToken) : null;
    if (input.inviteToken && !tokenInvite) throw badRequest('That invite link is not valid');
    if (tokenInvite && !inviteIsUsable(tokenInvite)) {
      throw badRequest('That invite has expired or been used up');
    }
    if (tokenInvite?.email && tokenInvite.email.toLowerCase() !== (email ?? '')) {
      throw forbidden('This invite was issued to a different email address');
    }

    const now = new Date().toISOString();
    const row: UserRow = {
      id: randomUUID(),
      username,
      displayName: input.displayName,
      email,
      passwordHash: hashPassword(input.password),
      role: isFirstUser ? 'admin' : 'user',
      isActive: true,
      mustChangePassword: false,
      avatarColor: null,
      lastSeenAt: now,
      createdAt: now,
    };

    app.db.insert(users).values(row).run();
    createPersonalWorkspace(app.db, {
      id: row.id,
      displayName: row.displayName,
      createdAt: now,
    });

    if (email) autoAcceptPendingInvites(app.db, { id: row.id, email });
    if (tokenInvite) {
      acceptInvite(app.db, tokenInvite, { id: row.id, email });
    }

    const cookieValue = createSession(app.db, row.id, app.sessionSecret);
    setSessionCookie(reply, cookieValue);

    return reply.code(201).send({ user: toPublicUser(row) });
  });

  app.post('/api/auth/login', async (req, reply) => {
    const input = loginInputSchema.parse(req.body);
    const row = app.db
      .select()
      .from(users)
      .where(eq(users.username, input.username.toLowerCase()))
      .get();

    if (!row || !verifyPassword(input.password, row.passwordHash)) {
      throw new HttpError(401, 'invalid_credentials', 'Incorrect username or password');
    }
    if (!row.isActive) {
      throw forbidden('This account has been deactivated');
    }

    const now = new Date().toISOString();
    app.db.update(users).set({ lastSeenAt: now }).where(eq(users.id, row.id)).run();

    const cookieValue = createSession(app.db, row.id, app.sessionSecret);
    setSessionCookie(reply, cookieValue);

    return { user: toPublicUser({ ...row, lastSeenAt: now }) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    destroySession(app.db, req.cookies[SESSION_COOKIE], app.sessionSecret);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', { preHandler: authenticate }, async (req) => {
    return { user: req.user };
  });

  app.post('/api/auth/change-password', { preHandler: authenticate }, async (req) => {
    const user = req.user!;
    const input = changePasswordInputSchema.parse(req.body);

    const row = app.db.select().from(users).where(eq(users.id, user.id)).get();
    if (!row) throw unauthorized();
    if (!verifyPassword(input.currentPassword, row.passwordHash)) {
      throw unauthorized('Your current password is incorrect');
    }
    if (input.currentPassword === input.newPassword) {
      throw badRequest('Pick a password different from your current one');
    }

    const updated = app.db
      .update(users)
      .set({
        passwordHash: hashPassword(input.newPassword),
        mustChangePassword: false,
        lastSeenAt: new Date().toISOString(),
      })
      .where(eq(users.id, user.id))
      .returning()
      .get();

    return { user: toPublicUser(updated) };
  });

}

