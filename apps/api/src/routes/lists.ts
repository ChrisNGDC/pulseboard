import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createListInputSchema,
  moveListInputSchema,
  updateListInputSchema,
  type Actor,
  type KanbanList,
} from '@pulseboard/shared';
import { lists } from '../db/schema';
import { logAndBroadcast } from '../lib/activity';
import { requireBoardAccess } from '../lib/permissions';
import { badRequest, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { rankBetweenOrBadRequest, rankForAppend } from '../lib/rank';

function actorOf(user: { id: string; displayName: string }): Actor {
  return { id: user.id, displayName: user.displayName };
}

function findList(app: FastifyInstance, listId: string): KanbanList | undefined {
  return app.db.select().from(lists).where(eq(lists.id, listId)).get();
}

function loadList(app: FastifyInstance, listId: string): KanbanList {
  const list = findList(app, listId);
  if (!list) throw notFound('List not found');
  return list;
}

function lastListRank(app: FastifyInstance, boardId: string): string | null {
  const row = app.db
    .select({ rank: lists.rank })
    .from(lists)
    .where(eq(lists.boardId, boardId))
    .orderBy(desc(lists.rank))
    .limit(1)
    .get();
  return row?.rank ?? null;
}

export function listRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.post('/api/boards/:boardId/lists', async (req, reply) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    requireBoardAccess(app.db, boardId, user, 'edit');
    const input = createListInputSchema.parse(req.body);
    const now = new Date().toISOString();

    const list: KanbanList = {
      id: randomUUID(),
      boardId,
      title: input.title,
      rank: rankForAppend(lastListRank(app, boardId)),
      createdAt: now,
      updatedAt: now,
    };

    app.db.insert(lists).values(list).run();

    logAndBroadcast(app, {
      boardId,
      actor: actorOf(user),
      type: 'list.created',
      data: { listId: list.id, title: list.title },
    });
    app.hub.broadcast(boardId, {
      type: 'list.created',
      boardId,
      list,
      actor: actorOf(user),
    });

    return reply.code(201).send({ list });
  });

  app.patch('/api/lists/:listId', async (req) => {
    const user = req.user!;
    const { listId } = req.params as { listId: string };
    const list = loadList(app, listId);
    requireBoardAccess(app.db, list.boardId, user, 'edit');
    const input = updateListInputSchema.parse(req.body);

    const updated = app.db
      .update(lists)
      .set({ title: input.title, updatedAt: new Date().toISOString() })
      .where(eq(lists.id, list.id))
      .returning()
      .get();

    logAndBroadcast(app, {
      boardId: list.boardId,
      actor: actorOf(user),
      type: 'list.renamed',
      data: { listId: list.id, title: updated.title, previousTitle: list.title },
    });
    app.hub.broadcast(list.boardId, {
      type: 'list.updated',
      boardId: list.boardId,
      list: updated,
      actor: actorOf(user),
    });

    return { list: updated };
  });

  app.delete('/api/lists/:listId', async (req) => {
    const user = req.user!;
    const { listId } = req.params as { listId: string };
    const list = loadList(app, listId);
    requireBoardAccess(app.db, list.boardId, user, 'edit');

    app.db.delete(lists).where(eq(lists.id, list.id)).run();

    logAndBroadcast(app, {
      boardId: list.boardId,
      actor: actorOf(user),
      type: 'list.deleted',
      data: { listId: list.id, title: list.title },
    });
    app.hub.broadcast(list.boardId, {
      type: 'list.deleted',
      boardId: list.boardId,
      listId: list.id,
      actor: actorOf(user),
    });

    return { ok: true };
  });

  app.post('/api/lists/:listId/reorder', async (req) => {
    const user = req.user!;
    const { listId } = req.params as { listId: string };
    const list = loadList(app, listId);
    requireBoardAccess(app.db, list.boardId, user, 'edit');
    const input = moveListInputSchema.parse(req.body ?? {});

    if (input.prevListId === list.id || input.nextListId === list.id) {
      throw badRequest('A list cannot be its own neighbour');
    }

    let prev: KanbanList | null = null;
    let next: KanbanList | null = null;
    if (input.prevListId) {
      prev = findList(app, input.prevListId) ?? null;
      if (!prev || prev.boardId !== list.boardId) {
        throw badRequest('Previous list must belong to the same board');
      }
    }
    if (input.nextListId) {
      next = findList(app, input.nextListId) ?? null;
      if (!next || next.boardId !== list.boardId) {
        throw badRequest('Next list must belong to the same board');
      }
    }

    const rank = rankBetweenOrBadRequest(prev?.rank ?? null, next?.rank ?? null);

    const updated = app.db
      .update(lists)
      .set({ rank, updatedAt: new Date().toISOString() })
      .where(eq(lists.id, list.id))
      .returning()
      .get();

    logAndBroadcast(app, {
      boardId: list.boardId,
      actor: actorOf(user),
      type: 'list.reordered',
      data: { listId: list.id, title: list.title },
    });
    app.hub.broadcast(list.boardId, {
      type: 'list.moved',
      boardId: list.boardId,
      list: updated,
      actor: actorOf(user),
    });

    return { list: updated };
  });
}
