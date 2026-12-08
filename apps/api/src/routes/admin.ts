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
import { badRequest } from '../lib/errors';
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
    const [userCount] = await app.db.select({ n: sql<number>`count(*)` }).from(users);
    const [activeUsers] = await app.db
      .select({ n: sql<number>`count(*)` })
      .from(users)
      .where(eq(users.isActive, true));
    const [workspaceCount] = await app.db.select({ n: sql<number>`count(*)` }).from(workspaces);
    const [boardCount] = await app.db.select({ n: sql<number>`count(*)` }).from(boards);
    const [cardCount] = await app.db.select({ n: sql<number>`count(*)` }).from(cards);

    let databaseBytes = 0;
    try {
      const result = await app.db.execute(
        sql`SELECT pg_database_size(current_database()) AS bytes`,
      );
      const bytes = (result.rows[0] as { bytes?: string | number } | undefined)?.bytes;
      databaseBytes = Number(bytes ?? 0);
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

    const rows = await app.db.select().from(users);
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

    const totals = await app.db
      .select({ userId: boardMembers.userId, n: sql<number>`count(*)` })
      .from(boardMembers)
      .groupBy(boardMembers.userId);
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

    const [usernameTaken] = await app.db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    if (usernameTaken) {
      throw badRequest('That username is already taken');
    }
    if (email) {
      const [emailTaken] = await app.db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (emailTaken) throw badRequest('That email is already registered');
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
    await app.db.insert(users).values(row);
    await createPersonalWorkspace(app.db, {
      id: row.id,
      displayName: row.displayName,
      createdAt: now,
    });

    return reply.code(201).send({ user: publicUser(row), tempPassword });
  });

  app.patch('/api/admin/users/:userId', async (req) => {
    const actor = req.user!;
    const { userId } = req.params as { userId: string };
    const target = await activeUserOrThrow(app.db, userId);
    const input = adminUpdateUserInputSchema.parse(req.body);

    if (userId === actor.id && input.isActive === false) {
      throw badRequest('You cannot deactivate your own account');
    }
    if (input.email) {
      const [existing] = await app.db
        .select()
        .from(users)
        .where(and(eq(users.email, input.email), ne(users.id, userId)))
        .limit(1);
      if (existing) throw badRequest('That email is already registered');
    }

    const [updated] = await app.db
      .update(users)
      .set({
        displayName: input.displayName ?? target.displayName,
        email: input.email !== undefined ? input.email : target.email,
        isActive: input.isActive !== undefined ? input.isActive : target.isActive,
      })
      .where(eq(users.id, userId))
      .returning();

    if (input.isActive === false) {
      await app.db.delete(sessions).where(eq(sessions.userId, userId));
    }

    return { user: publicUser(updated) };
  });

  app.post('/api/admin/users/:userId/reset-password', async (req) => {
    const { userId } = req.params as { userId: string };
    await activeUserOrThrow(app.db, userId);
    const tempPassword = generateTempPassword();
    const [updated] = await app.db
      .update(users)
      .set({
        passwordHash: hashPassword(tempPassword),
        mustChangePassword: true,
      })
      .where(eq(users.id, userId))
      .returning();
    await app.db.delete(sessions).where(eq(sessions.userId, userId));

    return { user: publicUser(updated), tempPassword };
  });

  app.delete('/api/admin/users/:userId', async (req) => {
    const actor = req.user!;
    const { userId } = req.params as { userId: string };
    if (userId === actor.id) throw badRequest('You cannot delete your own account');
    const target = await activeUserOrThrow(app.db, userId);
    const input = adminDeleteUserInputSchema.parse(req.body ?? {});

    if (target.role === 'admin') {
      const [admins] = await app.db
        .select({ n: sql<number>`count(*)` })
        .from(users)
        .where(eq(users.role, 'admin'));
      if (Number(admins?.n ?? 0) <= 1) throw badRequest('Promote another admin first');
    }

    if (input.action === 'transfer') {
      if (!input.transferToUserId) throw badRequest('Choose who should receive the content');
      if (input.transferToUserId === userId) throw badRequest('Pick a different account');
      const heir = await activeUserOrThrow(app.db, input.transferToUserId);

      const ownedBoards = await app.db
        .select({ id: boards.id })
        .from(boards)
        .where(eq(boards.ownerId, userId));
      for (const board of ownedBoards) {
        await app.db.update(boards).set({ ownerId: heir.id }).where(eq(boards.id, board.id));
        await app.db
          .insert(boardMembers)
          .values({ boardId: board.id, userId: heir.id, addedAt: new Date().toISOString() })
          .onConflictDoNothing();
      }

      const ownedWorkspaces = await app.db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.ownerId, userId));
      for (const workspace of ownedWorkspaces) {
        await app.db
          .update(workspaces)
          .set({ ownerId: heir.id, updatedAt: new Date().toISOString() })
          .where(eq(workspaces.id, workspace.id));
        await app.db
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
          });
      }
    } else {
      const ownedWorkspaces = await app.db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.ownerId, userId));
      const ownedWorkspaceIds = ownedWorkspaces.map((row) => row.id);
      // `boards.workspace_id` cascades with the workspace, but delete the
      // boards first so their cards/comments are removed in a fixed order.
      if (ownedWorkspaceIds.length > 0) {
        await app.db.delete(boards).where(inArray(boards.workspaceId, ownedWorkspaceIds));
      }
      for (const workspaceId of ownedWorkspaceIds) {
        await app.db.delete(workspaces).where(eq(workspaces.id, workspaceId));
      }
      await app.db.delete(boards).where(eq(boards.ownerId, userId));
    }

    await app.db.delete(users).where(eq(users.id, userId));
    return { ok: true };
  });

  app.get('/api/admin/settings', async () => {
    return {
      signupMode: await getSignupMode(app.db),
      modes: ['open', 'invite_only', 'closed'],
    };
  });

  app.patch('/api/admin/settings', async (req) => {
    const input = adminSettingsInputSchema.parse(req.body);
    await setSignupMode(app.db, input.signupMode as SignupMode);
    return { signupMode: input.signupMode };
  });
}
