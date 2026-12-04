import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  cardFilterQuerySchema,
  createBoardInputSchema,
  todayDateString,
  updateBoardInputSchema,
  type Actor,
  type Board,
} from '@pulseboard/shared';
import { boardMembers, boards } from '../db/schema';
import { getActivity, logActivity } from '../lib/activity';
import { getBoardDetail, requireBoardMembership } from '../lib/boards';
import { authenticate } from '../lib/guard';
import { filterCardIds } from '../lib/search';

function actorOf(user: { id: string; displayName: string }): Actor {
  return { id: user.id, displayName: user.displayName };
}

export function boardRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.get('/api/boards', async (req) => {
    const user = req.user!;
    const rows: Board[] = app.db
      .select({
        id: boards.id,
        name: boards.name,
        ownerId: boards.ownerId,
        createdAt: boards.createdAt,
        updatedAt: boards.updatedAt,
      })
      .from(boards)
      .innerJoin(boardMembers, eq(boardMembers.boardId, boards.id))
      .where(eq(boardMembers.userId, user.id))
      .orderBy(asc(boards.createdAt))
      .all();
    return { boards: rows };
  });

  app.post('/api/boards', async (req, reply) => {
    const user = req.user!;
    const input = createBoardInputSchema.parse(req.body);
    const now = new Date().toISOString();
    const board: Board = {
      id: randomUUID(),
      name: input.name,
      ownerId: user.id,
      createdAt: now,
      updatedAt: now,
    };

    app.db.insert(boards).values(board).run();
    app.db
      .insert(boardMembers)
      .values({ boardId: board.id, userId: user.id, addedAt: now })
      .run();

    const event = logActivity(app.db, {
      boardId: board.id,
      actor: actorOf(user),
      type: 'board.created',
      data: { boardId: board.id, name: board.name },
    });
    app.hub.broadcast(board.id, { type: 'activity.created', boardId: board.id, activity: event });

    return reply.code(201).send({ board });
  });

  app.get('/api/boards/:boardId', async (req) => {
    const { boardId } = req.params as { boardId: string };
    requireBoardMembership(app.db, boardId, req.user!.id);
    return getBoardDetail(app.db, boardId);
  });

  app.get('/api/boards/:boardId/cards', async (req) => {
    const { boardId } = req.params as { boardId: string };
    requireBoardMembership(app.db, boardId, req.user!.id);
    const query = cardFilterQuerySchema.parse(req.query ?? {});
    const today = query.today ?? todayDateString();

    const cardIds = filterCardIds(app.db, boardId, { ...query, today });
    return { cardIds, total: cardIds.length, today };
  });

  app.patch('/api/boards/:boardId', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    const board = requireBoardMembership(app.db, boardId, user.id);
    const input = updateBoardInputSchema.parse(req.body);

    const updated = app.db
      .update(boards)
      .set({ name: input.name, updatedAt: new Date().toISOString() })
      .where(eq(boards.id, board.id))
      .returning()
      .get();

    const event = logActivity(app.db, {
      boardId: board.id,
      actor: actorOf(user),
      type: 'board.renamed',
      data: { boardId: board.id, name: updated.name, previousName: board.name },
    });
    app.hub.broadcast(board.id, { type: 'activity.created', boardId: board.id, activity: event });

    return { board: updated };
  });

  app.delete('/api/boards/:boardId', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    const board = requireBoardMembership(app.db, boardId, user.id);

    app.db.delete(boards).where(eq(boards.id, board.id)).run();
    app.hub.broadcast(board.id, { type: 'board.deleted', boardId: board.id });

    return { ok: true };
  });

  app.get('/api/boards/:boardId/activity', async (req) => {
    const { boardId } = req.params as { boardId: string };
    requireBoardMembership(app.db, boardId, req.user!.id);

    const raw = Number((req.query as { limit?: string } | undefined)?.limit ?? 50);
    const limit = Number.isFinite(raw) ? Math.min(100, Math.max(1, Math.floor(raw))) : 50;

    return { activity: getActivity(app.db, boardId, limit) };
  });
}
