import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { loginInputSchema, registerInputSchema, type User } from '@pulseboard/shared';
import { users } from '../db/schema';
import { HttpError } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { hashPassword, verifyPassword } from '../lib/password';
import {
  createSession,
  destroySession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from '../lib/session';

type UserRow = typeof users.$inferSelect;

function toPublicUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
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

export function authRoutes(app: FastifyInstance): void {
  app.post('/api/auth/register', async (req, reply) => {
    const input = registerInputSchema.parse(req.body);
    const username = input.username.toLowerCase();

    const existing = app.db.select().from(users).where(eq(users.username, username)).get();
    if (existing) {
      throw new HttpError(409, 'username_taken', 'That username is already taken');
    }

    const row: UserRow = {
      id: randomUUID(),
      username,
      displayName: input.displayName,
      passwordHash: hashPassword(input.password),
      createdAt: new Date().toISOString(),
    };
    app.db.insert(users).values(row).run();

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

    const cookieValue = createSession(app.db, row.id, app.sessionSecret);
    setSessionCookie(reply, cookieValue);

    return { user: toPublicUser(row) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    destroySession(app.db, req.cookies[SESSION_COOKIE], app.sessionSecret);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', { preHandler: authenticate }, async (req) => {
    return { user: req.user };
  });
}
