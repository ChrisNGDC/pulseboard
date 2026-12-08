import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  cardFilterQuerySchema,
  createBoardInputSchema,
  moveBoardInputSchema,
  todayDateString,
  updateBoardInputSchema,
  type Actor,
  type Board,
  type WorkspaceRole,
} from '@pulseboard/shared';
import { boardMembers, boards, favorites, workspaceMembers, workspaces } from '../db/schema';
import { createPersonalWorkspace, personalWorkspaceId } from '../lib/accounts';
import { getActivity, logActivity } from '../lib/activity';
import { getBoardDetail, listAccessibleBoards } from '../lib/boards';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import {
  isWorkspaceManager,
  requireBoardAccess,
  type BoardRow,
} from '../lib/permissions';
import { rankBetweenOrBadRequest, rankForAppend } from '../lib/rank';
import { filterCardIds } from '../lib/search';

function actorOf(user: { id: string; displayName: string }): Actor {
  return { id: user.id, displayName: user.displayName };
}

async function lastBoardRank(
  app: FastifyInstance,
  workspaceId: string,
): Promise<string | null> {
  const [row] = await app.db
    .select({ rank: boards.rank })
    .from(boards)
    .where(and(eq(boards.workspaceId, workspaceId), isNull(boards.archivedAt)))
    .orderBy(desc(boards.rank))
    .limit(1);
  return row?.rank ?? null;
}

async function findWorkspace(app: FastifyInstance, workspaceId: string) {
  const [row] = await app.db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return row;
}

export function boardRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.get('/api/boards', async (req) => {
    return { boards: await listAccessibleBoards(app.db, req.user!) };
  });

  app.post('/api/boards', async (req, reply) => {
    const user = req.user!;
    const input = createBoardInputSchema.parse(req.body);
    const now = new Date().toISOString();

    let workspaceId = input.workspaceId ?? personalWorkspaceId(user.id);
    let workspace = await findWorkspace(app, workspaceId);
    if (!workspace && !input.workspaceId) {
      workspace = await createPersonalWorkspace(app.db, {
        id: user.id,
        displayName: user.displayName,
        createdAt: now,
      });
    }
    if (!workspace) throw notFound('Workspace not found');
    if (workspace.archivedAt) throw forbidden('This workspace is archived');
    workspaceId = workspace.id;

    const [membership] = await app.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, user.id),
        ),
      )
      .limit(1);
    const role = (membership?.role as WorkspaceRole | undefined) ?? null;
    const canCreate =
      role === 'owner' || role === 'admin' || role === 'editor' || isWorkspaceManager(workspace, role, user);
    if (!canCreate) {
      throw forbidden('You need editor access to create boards in this workspace');
    }

    const board: Board = {
      id: randomUUID(),
      name: input.name,
      ownerId: user.id,
      workspaceId,
      visibility: input.visibility ?? 'workspace',
      rank: rankForAppend(await lastBoardRank(app, workspaceId)),
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    await app.db.insert(boards).values(board);
    await app.db
      .insert(boardMembers)
      .values({ boardId: board.id, userId: user.id, addedAt: now });

    const event = await logActivity(app.db, {
      boardId: board.id,
      actor: actorOf(user),
      type: 'board.created',
      data: { boardId: board.id, name: board.name, workspaceId },
    });
    app.hub.broadcast(board.id, { type: 'activity.created', boardId: board.id, activity: event });

    return reply.code(201).send({ board });
  });

  app.get('/api/boards/:boardId', async (req) => {
    const { boardId } = req.params as { boardId: string };
    const user = req.user!;
    const access = await requireBoardAccess(app.db, boardId, user, 'view');
    return getBoardDetail(app.db, boardId, access, user.id);
  });

  app.get('/api/boards/:boardId/cards', async (req) => {
    const { boardId } = req.params as { boardId: string };
    await requireBoardAccess(app.db, boardId, req.user!, 'view');
    const query = cardFilterQuerySchema.parse(req.query ?? {});
    const today = query.today ?? todayDateString();

    const cardIds = await filterCardIds(app.db, boardId, { ...query, today });
    return { cardIds, total: cardIds.length, today };
  });

  app.patch('/api/boards/:boardId', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    const access = await requireBoardAccess(app.db, boardId, user, 'manage', {
      allowArchivedBoard: true,
    });
    const board = access.board;
    const input = updateBoardInputSchema.parse(req.body);

    const nextArchivedAt =
      input.archived === undefined
        ? board.archivedAt
        : input.archived
          ? (board.archivedAt ?? new Date().toISOString())
          : null;

    const [updated] = await app.db
      .update(boards)
      .set({
        name: input.name ?? board.name,
        visibility: input.visibility ?? board.visibility,
        archivedAt: nextArchivedAt,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(boards.id, board.id))
      .returning();

    const event = await logActivity(app.db, {
      boardId: board.id,
      actor: actorOf(user),
      type: 'board.renamed',
      data: {
        boardId: board.id,
        name: updated.name,
        previousName: board.name,
        visibility: updated.visibility,
        archived: Boolean(updated.archivedAt),
      },
    });
    app.hub.broadcast(board.id, { type: 'activity.created', boardId: board.id, activity: event });

    return { board: updated };
  });

  app.delete('/api/boards/:boardId', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    const access = await requireBoardAccess(app.db, boardId, user, 'manage', {
      allowArchivedBoard: true,
    });

    await app.db.delete(boards).where(eq(boards.id, access.board.id));
    app.hub.broadcast(access.board.id, { type: 'board.deleted', boardId: access.board.id });

    return { ok: true };
  });

  app.get('/api/boards/:boardId/activity', async (req) => {
    const { boardId } = req.params as { boardId: string };
    await requireBoardAccess(app.db, boardId, req.user!, 'view');

    const raw = Number((req.query as { limit?: string } | undefined)?.limit ?? 50);
    const limit = Number.isFinite(raw) ? Math.min(100, Math.max(1, Math.floor(raw))) : 50;

    return { activity: await getActivity(app.db, boardId, limit) };
  });

  /* -------------------------- favourites -------------------------- */

  app.put('/api/boards/:boardId/favorite', async (req) => {
    const { boardId } = req.params as { boardId: string };
    const user = req.user!;
    await requireBoardAccess(app.db, boardId, user, 'view');
    await app.db
      .insert(favorites)
      .values({ userId: user.id, boardId, createdAt: new Date().toISOString() })
      .onConflictDoNothing();
    return { favorite: true };
  });

  app.delete('/api/boards/:boardId/favorite', async (req) => {
    const { boardId } = req.params as { boardId: string };
    const user = req.user!;
    await requireBoardAccess(app.db, boardId, user, 'view');
    await app.db
      .delete(favorites)
      .where(and(eq(favorites.userId, user.id), eq(favorites.boardId, boardId)));
    return { favorite: false };
  });

  /* ---------------------- move between workspaces ---------------------- */

  app.post('/api/boards/:boardId/move', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    const access = await requireBoardAccess(app.db, boardId, user, 'manage');
    const board = access.board;
    const input = moveBoardInputSchema.parse(req.body);

    const target = await findWorkspace(app, input.workspaceId);
    if (!target) throw notFound('Target workspace not found');
    if (target.archivedAt) throw badRequest('Target workspace is archived');

    const [membership] = await app.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, target.id),
          eq(workspaceMembers.userId, user.id),
        ),
      )
      .limit(1);
    const targetRole = (membership?.role as WorkspaceRole | undefined) ?? null;
    if (
      !(
        targetRole === 'owner' ||
        targetRole === 'admin' ||
        targetRole === 'editor' ||
        isWorkspaceManager(target, targetRole, user)
      )
    ) {
      throw forbidden('You need editor access in the target workspace');
    }

    let prev: BoardRow | null = null;
    let next: BoardRow | null = null;
    if (input.prevBoardId) {
      if (input.prevBoardId === board.id) throw badRequest('A board cannot be its own neighbour');
      const [row] = await app.db
        .select()
        .from(boards)
        .where(eq(boards.id, input.prevBoardId))
        .limit(1);
      prev = row ?? null;
      if (!prev || prev.workspaceId !== target.id) {
        throw badRequest('Previous board must belong to the target workspace');
      }
    }
    if (input.nextBoardId) {
      if (input.nextBoardId === board.id) throw badRequest('A board cannot be its own neighbour');
      const [row] = await app.db
        .select()
        .from(boards)
        .where(eq(boards.id, input.nextBoardId))
        .limit(1);
      next = row ?? null;
      if (!next || next.workspaceId !== target.id) {
        throw badRequest('Next board must belong to the target workspace');
      }
    }

    const rank = rankBetweenOrBadRequest(prev?.rank ?? null, next?.rank ?? null);

    const [updated] = await app.db
      .update(boards)
      .set({ workspaceId: target.id, rank, updatedAt: new Date().toISOString() })
      .where(eq(boards.id, board.id))
      .returning();

    return { board: updated };
  });
}
