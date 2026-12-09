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

async function findList(app: FastifyInstance, listId: string): Promise<KanbanList | undefined> {
  const [row] = await app.db.select().from(lists).where(eq(lists.id, listId)).limit(1);
  return row;
}

async function loadList(app: FastifyInstance, listId: string): Promise<KanbanList> {
  const list = await findList(app, listId);
  if (!list) throw notFound('List not found');
  return list;
}

async function lastListRank(app: FastifyInstance, boardId: string): Promise<string | null> {
  const [row] = await app.db
    .select({ rank: lists.rank })
    .from(lists)
    .where(eq(lists.boardId, boardId))
    .orderBy(desc(lists.rank))
    .limit(1);
  return row?.rank ?? null;
}

export function listRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.post('/api/boards/:boardId/lists', async (req, reply) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    await requireBoardAccess(app.db, boardId, user, 'edit');
    const input = createListInputSchema.parse(req.body);
    const now = new Date().toISOString();

    const list: KanbanList = {
      id: randomUUID(),
      boardId,
      title: input.title,
      rank: rankForAppend(await lastListRank(app, boardId)),
      createdAt: now,
      updatedAt: now,
    };

    await app.db.insert(lists).values(list);

    await logAndBroadcast(app, {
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
    const list = await loadList(app, listId);
    await requireBoardAccess(app.db, list.boardId, user, 'edit');
    const input = updateListInputSchema.parse(req.body);

    const [updated] = await app.db
      .update(lists)
      .set({ title: input.title, updatedAt: new Date().toISOString() })
      .where(eq(lists.id, list.id))
      .returning();

    await logAndBroadcast(app, {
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
    const list = await loadList(app, listId);
    await requireBoardAccess(app.db, list.boardId, user, 'edit');

    await app.db.delete(lists).where(eq(lists.id, list.id));

    await logAndBroadcast(app, {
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
    const list = await loadList(app, listId);
    await requireBoardAccess(app.db, list.boardId, user, 'edit');
    const input = moveListInputSchema.parse(req.body ?? {});

    if (input.prevListId === list.id || input.nextListId === list.id) {
      throw badRequest('A list cannot be its own neighbour');
    }

    // Lock the board's lists so concurrent reorders cannot compute the same
    // fractional rank. Validation and the update share one transaction.
    const updated = await app.db.transaction(async (tx) => {
      const boardLists = await tx
        .select()
        .from(lists)
        .where(eq(lists.boardId, list.boardId))
        .orderBy(lists.rank)
        .for('update');

      if (!boardLists.some((row) => row.id === list.id)) {
        throw notFound('List not found');
      }

      const prev = input.prevListId
        ? boardLists.find((row) => row.id === input.prevListId) ?? null
        : null;
      const next = input.nextListId
        ? boardLists.find((row) => row.id === input.nextListId) ?? null
        : null;
      if (input.prevListId && !prev) {
        throw badRequest('Previous list must belong to the same board');
      }
      if (input.nextListId && !next) {
        throw badRequest('Next list must belong to the same board');
      }

      const rank = rankBetweenOrBadRequest(prev?.rank ?? null, next?.rank ?? null);

      const [row] = await tx
        .update(lists)
        .set({ rank, updatedAt: new Date().toISOString() })
        .where(eq(lists.id, list.id))
        .returning();
      return row;
    });

    await logAndBroadcast(app, {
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
