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

function lastBoardRank(app: FastifyInstance, workspaceId: string): string | null {
  const row = app.db
    .select({ rank: boards.rank })
    .from(boards)
    .where(and(eq(boards.workspaceId, workspaceId), isNull(boards.archivedAt)))
    .orderBy(desc(boards.rank))
    .limit(1)
    .get();
  return row?.rank ?? null;
}

function findWorkspace(app: FastifyInstance, workspaceId: string) {
  return app.db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
}

export function boardRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.get('/api/boards', async (req) => {
    return { boards: listAccessibleBoards(app.db, req.user!) };
  });

  app.post('/api/boards', async (req, reply) => {
    const user = req.user!;
    const input = createBoardInputSchema.parse(req.body);
    const now = new Date().toISOString();

    let workspaceId = input.workspaceId ?? personalWorkspaceId(user.id);
    let workspace = findWorkspace(app, workspaceId);
    if (!workspace && !input.workspaceId) {
      workspace = createPersonalWorkspace(app.db, {
        id: user.id,
        displayName: user.displayName,
        createdAt: now,
      });
    }
    if (!workspace) throw notFound('Workspace not found');
    if (workspace.archivedAt) throw forbidden('This workspace is archived');
    workspaceId = workspace.id;

    const membership = app.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, user.id),
        ),
      )
      .get();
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
      rank: rankForAppend(lastBoardRank(app, workspaceId)),
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    app.db.insert(boards).values(board).run();
    app.db.insert(boardMembers).values({ boardId: board.id, userId: user.id, addedAt: now }).run();

    const event = logActivity(app.db, {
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
    const access = requireBoardAccess(app.db, boardId, user, 'view');
    return getBoardDetail(app.db, boardId, access, user.id);
  });

  app.get('/api/boards/:boardId/cards', async (req) => {
    const { boardId } = req.params as { boardId: string };
    requireBoardAccess(app.db, boardId, req.user!, 'view');
    const query = cardFilterQuerySchema.parse(req.query ?? {});
    const today = query.today ?? todayDateString();

    const cardIds = filterCardIds(app.db, boardId, { ...query, today });
    return { cardIds, total: cardIds.length, today };
  });

  app.patch('/api/boards/:boardId', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    const access = requireBoardAccess(app.db, boardId, user, 'manage', {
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

    const updated = app.db
      .update(boards)
      .set({
        name: input.name ?? board.name,
        visibility: input.visibility ?? board.visibility,
        archivedAt: nextArchivedAt,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(boards.id, board.id))
      .returning()
      .get();

    const event = logActivity(app.db, {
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
    const access = requireBoardAccess(app.db, boardId, user, 'manage', {
      allowArchivedBoard: true,
    });

    app.db.delete(boards).where(eq(boards.id, access.board.id)).run();
    app.hub.broadcast(access.board.id, { type: 'board.deleted', boardId: access.board.id });

    return { ok: true };
  });

  app.get('/api/boards/:boardId/activity', async (req) => {
    const { boardId } = req.params as { boardId: string };
    requireBoardAccess(app.db, boardId, req.user!, 'view');

    const raw = Number((req.query as { limit?: string } | undefined)?.limit ?? 50);
    const limit = Number.isFinite(raw) ? Math.min(100, Math.max(1, Math.floor(raw))) : 50;

    return { activity: getActivity(app.db, boardId, limit) };
  });

  /* -------------------------- favourites -------------------------- */

  app.put('/api/boards/:boardId/favorite', async (req) => {
    const { boardId } = req.params as { boardId: string };
    const user = req.user!;
    requireBoardAccess(app.db, boardId, user, 'view');
    app.db
      .insert(favorites)
      .values({ userId: user.id, boardId, createdAt: new Date().toISOString() })
      .onConflictDoNothing()
      .run();
    return { favorite: true };
  });

  app.delete('/api/boards/:boardId/favorite', async (req) => {
    const { boardId } = req.params as { boardId: string };
    const user = req.user!;
    requireBoardAccess(app.db, boardId, user, 'view');
    app.db
      .delete(favorites)
      .where(and(eq(favorites.userId, user.id), eq(favorites.boardId, boardId)))
      .run();
    return { favorite: false };
  });

  /* ---------------------- move between workspaces ---------------------- */

  app.post('/api/boards/:boardId/move', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    const access = requireBoardAccess(app.db, boardId, user, 'manage');
    const board = access.board;
    const input = moveBoardInputSchema.parse(req.body);

    const target = findWorkspace(app, input.workspaceId);
    if (!target) throw notFound('Target workspace not found');
    if (target.archivedAt) throw badRequest('Target workspace is archived');

    const membership = app.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, target.id),
          eq(workspaceMembers.userId, user.id),
        ),
      )
      .get();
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
      prev = app.db.select().from(boards).where(eq(boards.id, input.prevBoardId)).get() ?? null;
      if (!prev || prev.workspaceId !== target.id) {
        throw badRequest('Previous board must belong to the target workspace');
      }
    }
    if (input.nextBoardId) {
      if (input.nextBoardId === board.id) throw badRequest('A board cannot be its own neighbour');
      next = app.db.select().from(boards).where(eq(boards.id, input.nextBoardId)).get() ?? null;
      if (!next || next.workspaceId !== target.id) {
        throw badRequest('Next board must belong to the target workspace');
      }
    }

    const rank = rankBetweenOrBadRequest(prev?.rank ?? null, next?.rank ?? null);

    const updated = app.db
      .update(boards)
      .set({ workspaceId: target.id, rank, updatedAt: new Date().toISOString() })
      .where(eq(boards.id, board.id))
      .returning()
      .get();

    return { board: updated };
  });
}
