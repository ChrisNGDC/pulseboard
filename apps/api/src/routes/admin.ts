import { randomUUID } from 'node:crypto';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  adminCreateUserInputSchema,
  adminDeleteUserInputSchema,
  adminSettingsInputSchema,
  adminUpdateUserInputSchema,
  type AdminStats,
  type SignupMode,
  type User,
} from '@pulseboard/shared';
import {
  boardMembers,
  boards,
  cards,
  sessions,
  users,
  workspaceMembers,
  workspaces,
} from '../db/schema';
import {
  activeUserOrThrow,
  createPersonalWorkspace,
  generateTempPassword,
} from '../lib/accounts';
import { badRequest, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { hashPassword } from '../lib/password';
import { requireGlobalAdmin } from '../lib/permissions';
import { getSignupMode, setSignupMode } from '../lib/settings';
import { toPublicUser } from './auth';

type UserRow = typeof users.$inferSelect;

function publicUser(row: UserRow): User {
  return toPublicUser(row);
}

export function adminRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);
  app.addHook('preHandler', async (req) => {
    requireGlobalAdmin(req.user!);
  });

  app.get('/api/admin/stats', async () => {
    const userCount = app.db.select({ n: sql<number>`count(*)` }).from(users).get();
    const activeUsers = app.db
      .select({ n: sql<number>`count(*)` })
      .from(users)
      .where(eq(users.isActive, true))
      .get();
    const workspaceCount = app.db.select({ n: sql<number>`count(*)` }).from(workspaces).get();
    const boardCount = app.db.select({ n: sql<number>`count(*)` }).from(boards).get();
    const cardCount = app.db.select({ n: sql<number>`count(*)` }).from(cards).get();

    let databaseBytes = 0;
    try {
      const pageCount = app.sqlite.pragma('page_count', { simple: true }) as number;
      const pageSize = app.sqlite.pragma('page_size', { simple: true }) as number;
      databaseBytes = Number(pageCount) * Number(pageSize);
    } catch {
      databaseBytes = 0;
    }

    const stats: AdminStats = {
      users: Number(userCount?.n ?? 0),
      activeUsers: Number(activeUsers?.n ?? 0),
      workspaces: Number(workspaceCount?.n ?? 0),
      boards: Number(boardCount?.n ?? 0),
      cards: Number(cardCount?.n ?? 0),
      databaseBytes,
      uptimeSeconds: Math.floor(process.uptime()),
    };
    return { stats };
  });

  app.get('/api/admin/users', async (req) => {
    const query = req.query as {
      q?: string;
      sort?: string;
      page?: string;
      pageSize?: string;
      active?: string;
    };
    const search = (query.q ?? '').trim().toLowerCase();
    const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? '20', 10) || 20));
    const sortKey = query.sort ?? 'created';

    const rows = app.db.select().from(users).all();
    let filtered = rows;
    if (search) {
      filtered = rows.filter((row) =>
        [row.username, row.displayName, row.email ?? ''].some((value) =>
          value.toLowerCase().includes(search),
        ),
      );
    }
    if (query.active === 'true' || query.active === 'false') {
      const wanted = query.active === 'true';
      filtered = filtered.filter((row) => row.isActive === wanted);
    }

    const compare = (a: UserRow, b: UserRow): number => {
      switch (sortKey) {
        case 'username':
          return a.username.localeCompare(b.username);
        case 'displayName':
          return a.displayName.localeCompare(b.displayName);
        case 'lastSeen':
          return (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? '');
        case 'created':
          return b.createdAt.localeCompare(a.createdAt);
        default:
          return b.createdAt.localeCompare(a.createdAt);
      }
    };
    filtered.sort(compare);

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const pageRows = filtered.slice(start, start + pageSize);

    const totals = app.db
      .select({ userId: boardMembers.userId, n: sql<number>`count(*)` })
      .from(boardMembers)
      .groupBy(boardMembers.userId)
      .all();
    const boardTotals = new Map(totals.map((row) => [row.userId, Number(row.n)]));

    return {
      users: pageRows.map((row) => ({ ...publicUser(row), boardCount: boardTotals.get(row.id) ?? 0 })),
      total,
      page,
      pageSize,
      sort: sortKey,
    };
  });

  app.post('/api/admin/users', async (req, reply) => {
    const input = adminCreateUserInputSchema.parse(req.body);
    const username = input.username.toLowerCase();
    const email = input.email?.toLowerCase() ?? null;

    if (app.db.select().from(users).where(eq(users.username, username)).get()) {
      throw badRequest('That username is already taken');
    }
    if (email && app.db.select().from(users).where(eq(users.email, email)).get()) {
      throw badRequest('That email is already registered');
    }

    const tempPassword = input.password ?? generateTempPassword();
    const now = new Date().toISOString();
    const row: UserRow = {
      id: randomUUID(),
      username,
      displayName: input.displayName,
      email,
      passwordHash: hashPassword(tempPassword),
      role: 'user',
      isActive: true,
      mustChangePassword: true,
      avatarColor: null,
      lastSeenAt: null,
      createdAt: now,
    };
    app.db.insert(users).values(row).run();
    createPersonalWorkspace(app.db, { id: row.id, displayName: row.displayName, createdAt: now });

    return reply.code(201).send({ user: publicUser(row), tempPassword });
  });

  app.patch('/api/admin/users/:userId', async (req) => {
    const actor = req.user!;
    const { userId } = req.params as { userId: string };
    const target = activeUserOrThrow(app.db, userId);
    const input = adminUpdateUserInputSchema.parse(req.body);

    if (userId === actor.id && input.isActive === false) {
      throw badRequest('You cannot deactivate your own account');
    }
    if (input.email) {
      const existing = app.db
        .select()
        .from(users)
        .where(and(eq(users.email, input.email), ne(users.id, userId)))
        .get();
      if (existing) throw badRequest('That email is already registered');
    }

    const updated = app.db
      .update(users)
      .set({
        displayName: input.displayName ?? target.displayName,
        email: input.email !== undefined ? input.email : target.email,
        isActive: input.isActive !== undefined ? input.isActive : target.isActive,
      })
      .where(eq(users.id, userId))
      .returning()
      .get();

    if (input.isActive === false) {
      app.db.delete(sessions).where(eq(sessions.userId, userId)).run();
    }

    return { user: publicUser(updated) };
  });

  app.post('/api/admin/users/:userId/reset-password', async (req) => {
    const { userId } = req.params as { userId: string };
    const target = activeUserOrThrow(app.db, userId);
    const tempPassword = generateTempPassword();
    const updated = app.db
      .update(users)
      .set({
        passwordHash: hashPassword(tempPassword),
        mustChangePassword: true,
      })
      .where(eq(users.id, userId))
      .returning()
      .get();
    app.db.delete(sessions).where(eq(sessions.userId, userId)).run();

    return { user: publicUser(updated), tempPassword };
  });

  app.delete('/api/admin/users/:userId', async (req) => {
    const actor = req.user!;
    const { userId } = req.params as { userId: string };
    if (userId === actor.id) throw badRequest('You cannot delete your own account');
    const target = activeUserOrThrow(app.db, userId);
    const input = adminDeleteUserInputSchema.parse(req.body ?? {});

    if (target.role === 'admin') {
      const admins = app.db.select({ n: sql<number>`count(*)` }).from(users).where(eq(users.role, 'admin')).get();
      if (Number(admins?.n ?? 0) <= 1) throw badRequest('Promote another admin first');
    }

    if (input.action === 'transfer') {
      if (!input.transferToUserId) throw badRequest('Choose who should receive the content');
      if (input.transferToUserId === userId) throw badRequest('Pick a different account');
      const heir = activeUserOrThrow(app.db, input.transferToUserId);

      const ownedBoards = app.db.select({ id: boards.id }).from(boards).where(eq(boards.ownerId, userId)).all();
      for (const board of ownedBoards) {
        app.db.update(boards).set({ ownerId: heir.id }).where(eq(boards.id, board.id)).run();
        app.db
          .insert(boardMembers)
          .values({ boardId: board.id, userId: heir.id, addedAt: new Date().toISOString() })
          .onConflictDoNothing()
          .run();
      }

      const ownedWorkspaces = app.db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.ownerId, userId))
        .all();
      for (const workspace of ownedWorkspaces) {
        app.db
          .update(workspaces)
          .set({ ownerId: heir.id, updatedAt: new Date().toISOString() })
          .where(eq(workspaces.id, workspace.id))
          .run();
        app.db
          .insert(workspaceMembers)
          .values({
            workspaceId: workspace.id,
            userId: heir.id,
            role: 'owner',
            joinedAt: new Date().toISOString(),
          })
          .onConflictDoUpdate({
            target: [workspaceMembers.workspaceId, workspaceMembers.userId],
            set: { role: 'owner' },
          })
          .run();
      }
    } else {
      const ownedWorkspaceIds = app.db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.ownerId, userId))
        .all()
        .map((row) => row.id);
      // `boards.workspace_id` was added by an ALTER TABLE and has no cascading
      // delete, so remove those boards before their workspaces.
      if (ownedWorkspaceIds.length > 0) {
        app.db.delete(boards).where(inArray(boards.workspaceId, ownedWorkspaceIds)).run();
      }
      for (const workspaceId of ownedWorkspaceIds) {
        app.db.delete(workspaces).where(eq(workspaces.id, workspaceId)).run();
      }
      app.db.delete(boards).where(eq(boards.ownerId, userId)).run();
    }

    app.db.delete(users).where(eq(users.id, userId)).run();
    return { ok: true };
  });

  app.get('/api/admin/settings', async () => {
    return { signupMode: getSignupMode(app.db), modes: ['open', 'invite_only', 'closed'] };
  });

  app.patch('/api/admin/settings', async (req) => {
    const input = adminSettingsInputSchema.parse(req.body);
    setSignupMode(app.db, input.signupMode as SignupMode);
    return { signupMode: input.signupMode };
  });
}
