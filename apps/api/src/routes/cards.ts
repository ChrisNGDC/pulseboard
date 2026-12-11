import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  bulkMoveCardsInputSchema,
  createCardInputSchema,
  createCommentInputSchema,
  moveCardInputSchema,
  updateCardInputSchema,
  type Actor,
  type Card,
  type Comment,
  type KanbanList,
} from '@pulseboard/shared';
import { cardAssignees, cardLabels, cards, comments, labels, lists } from '../db/schema';
import { logAndBroadcast } from '../lib/activity';
import { getCardComments } from '../lib/boards';
import { recordCardMove } from '../lib/cardMoves';
import { requireBoardAccess } from '../lib/permissions';
import {
  loadSerializedCard,
  serializeBoardCards,
  type CardRow,
} from '../lib/cards';
import { badRequest, conflict, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { rankBetweenOrBadRequest, rankForAppend } from '../lib/rank';

/** Raised inside a move transaction when the card changed since it was read. */
class StaleMoveError extends Error {}

function actorOf(user: { id: string; displayName: string }): Actor {
  return { id: user.id, displayName: user.displayName };
}

async function findList(app: FastifyInstance, listId: string): Promise<KanbanList | undefined> {
  const [row] = await app.db.select().from(lists).where(eq(lists.id, listId)).limit(1);
  return row;
}

async function findCard(app: FastifyInstance, cardId: string): Promise<CardRow | undefined> {
  const [row] = await app.db.select().from(cards).where(eq(cards.id, cardId)).limit(1);
  return row;
}

async function loadCard(app: FastifyInstance, cardId: string): Promise<CardRow> {
  const card = await findCard(app, cardId);
  if (!card) throw notFound('Card not found');
  return card;
}

async function lastCardRank(app: FastifyInstance, listId: string): Promise<string | null> {
  const [row] = await app.db
    .select({ rank: cards.rank })
    .from(cards)
    .where(eq(cards.listId, listId))
    .orderBy(desc(cards.rank))
    .limit(1);
  return row?.rank ?? null;
}

export function cardRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.post('/api/lists/:listId/cards', async (req, reply) => {
    const user = req.user!;
    const { listId } = req.params as { listId: string };
    const list = await findList(app, listId);
    if (!list) throw notFound('List not found');
    await requireBoardAccess(app.db, list.boardId, user, 'edit');

    const input = createCardInputSchema.parse(req.body);
    const now = new Date().toISOString();

    const row: CardRow = {
      id: randomUUID(),
      boardId: list.boardId,
      listId: list.id,
      title: input.title,
      description: input.description ?? '',
      color: null,
      dueDate: null,
      rank: rankForAppend(await lastCardRank(app, list.id)),
      version: 1,
      createdAt: now,
      updatedAt: now,
      listEnteredAt: now,
      createdBy: user.id,
    };

    await app.db.transaction(async (tx) => {
      await tx.insert(cards).values(row);
      await recordCardMove(tx, {
        cardId: row.id,
        boardId: list.boardId,
        fromListId: null,
        fromListTitle: null,
        toListId: list.id,
        toListTitle: list.title,
        prevListEnteredAt: null,
        movedBy: user.id,
        movedAt: now,
      });
    });
    const card = await loadSerializedCard(app.db, row);

    await logAndBroadcast(app, {
      boardId: list.boardId,
      actor: actorOf(user),
      type: 'card.created',
      data: { cardId: card.id, title: card.title, listId: list.id, listTitle: list.title },
    });
    app.hub.broadcast(list.boardId, {
      type: 'card.created',
      boardId: list.boardId,
      card,
      actor: actorOf(user),
    });

    return reply.code(201).send({ card });
  });

  app.get('/api/cards/:cardId', async (req) => {
    const { cardId } = req.params as { cardId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, req.user!, 'view');

    const list = await findList(app, row.listId);
    if (!list) throw notFound('List not found');

    const card = await loadSerializedCard(app.db, row);
    return { card, list, comments: await getCardComments(app.db, card.id) };
  });

  app.patch('/api/cards/:cardId', async (req) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');

    const input = updateCardInputSchema.parse(req.body);
    if (input.baseVersion !== row.version) {
      throw conflict(await loadSerializedCard(app.db, row));
    }

    const [updated] = await app.db
      .update(cards)
      .set({
        title: input.title ?? row.title,
        description: input.description ?? row.description,
        color: input.color !== undefined ? input.color : row.color,
        dueDate: input.dueDate !== undefined ? input.dueDate : row.dueDate,
        version: row.version + 1,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(cards.id, row.id))
      .returning();

    const changed = [
      ...(input.title !== undefined ? ['title'] : []),
      ...(input.description !== undefined ? ['description'] : []),
      ...(input.color !== undefined ? ['color'] : []),
      ...(input.dueDate !== undefined ? ['dueDate'] : []),
    ];

    const card = await loadSerializedCard(app.db, updated);

    await logAndBroadcast(app, {
      boardId: row.boardId,
      actor: actorOf(user),
      type: 'card.updated',
      data: { cardId: row.id, title: updated.title, fields: changed },
    });
    app.hub.broadcast(row.boardId, {
      type: 'card.updated',
      boardId: row.boardId,
      card,
      actor: actorOf(user),
    });

    return { card };
  });

  app.post('/api/cards/:cardId/move', async (req) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');

    const input = moveCardInputSchema.parse(req.body);

    const targetList = await findList(app, input.toListId);
    if (!targetList) throw notFound('Target list not found');
    if (targetList.boardId !== row.boardId) {
      throw badRequest('Cards cannot move across boards');
    }

    if (input.baseVersion !== row.version) {
      throw conflict(await loadSerializedCard(app.db, row));
    }

    if (input.prevCardId === row.id || input.nextCardId === row.id) {
      throw badRequest('A card cannot be its own neighbour');
    }

    const prev = input.prevCardId ? await findCard(app, input.prevCardId) : undefined;
    const next = input.nextCardId ? await findCard(app, input.nextCardId) : undefined;
    if (input.prevCardId && (!prev || prev.listId !== targetList.id)) {
      throw badRequest('Previous card must be in the target list');
    }
    if (input.nextCardId && (!next || next.listId !== targetList.id)) {
      throw badRequest('Next card must be in the target list');
    }

    const rank = rankBetweenOrBadRequest(prev?.rank ?? null, next?.rank ?? null);
    const fromList = await findList(app, row.listId);
    const listChanged = targetList.id !== row.listId;
    const now = new Date().toISOString();

    let updated: CardRow;
    let moveId: string | null = null;
    try {
      const result = await app.db.transaction(async (tx) => {
        // Lock the card and re-check the version so a racing move cannot be
        // overwritten and the history row always matches the write.
        const [fresh] = await tx
          .select()
          .from(cards)
          .where(eq(cards.id, row.id))
          .for('update');
        if (!fresh) throw notFound('Card not found');
        if (fresh.version !== input.baseVersion) throw new StaleMoveError();

        const [nextRow] = await tx
          .update(cards)
          .set({
            listId: targetList.id,
            rank,
            version: fresh.version + 1,
            updatedAt: now,
            ...(listChanged ? { listEnteredAt: now } : {}),
          })
          .where(eq(cards.id, fresh.id))
          .returning();

        const historyId =
          listChanged && nextRow
            ? await recordCardMove(tx, {
                cardId: fresh.id,
                boardId: fresh.boardId,
                fromListId: fresh.listId,
                fromListTitle: fromList?.title ?? '',
                toListId: targetList.id,
                toListTitle: targetList.title,
                prevListEnteredAt: fresh.listEnteredAt,
                movedBy: user.id,
                movedAt: now,
              })
            : null;

        return { row: nextRow!, moveId: historyId };
      });
      updated = result.row;
      moveId = result.moveId;
    } catch (error) {
      if (error instanceof StaleMoveError) {
        const current = await findCard(app, row.id);
        if (current) throw conflict(await loadSerializedCard(app.db, current));
      }
      throw error;
    }

    const card = await loadSerializedCard(app.db, updated);

    if (listChanged) {
      await logAndBroadcast(app, {
        boardId: row.boardId,
        actor: actorOf(user),
        type: 'card.moved',
        data: {
          cardId: row.id,
          title: updated.title,
          fromListId: row.listId,
          fromListTitle: fromList?.title ?? '',
          toListId: targetList.id,
          toListTitle: targetList.title,
        },
      });
      app.hub.broadcast(row.boardId, {
        type: 'card.moved',
        boardId: row.boardId,
        card,
        fromListId: row.listId,
        toListId: targetList.id,
        actor: actorOf(user),
      });
    }

    return { card, moveId };
  });

  /**
   * Move every card in a list (optionally narrowed by label/assignee) to
   * another list of the same board in one transaction. Cards already in the
   * target are skipped by definition because the target must differ.
   */
  app.post('/api/lists/:listId/cards/bulk-move', async (req) => {
    const user = req.user!;
    const { listId } = req.params as { listId: string };
    const source = await findList(app, listId);
    if (!source) throw notFound('List not found');
    await requireBoardAccess(app.db, source.boardId, user, 'edit');

    const input = bulkMoveCardsInputSchema.parse(req.body);
    const target = await findList(app, input.toListId);
    if (!target) throw notFound('Target list not found');
    if (target.boardId !== source.boardId) {
      throw badRequest('Cards cannot move across boards');
    }
    if (target.id === source.id) {
      throw badRequest('Choose a different list');
    }

    const filter = input.filter ?? undefined;
    if (filter?.labelId) {
      const [label] = await app.db
        .select({ id: labels.id })
        .from(labels)
        .where(and(eq(labels.id, filter.labelId), eq(labels.boardId, source.boardId)))
        .limit(1);
      if (!label) throw badRequest('Label must belong to this board');
    }

    const now = new Date().toISOString();
    const result = await app.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(cards)
        .where(eq(cards.listId, source.id))
        .orderBy(cards.rank)
        .for('update');

      let candidates = rows;
      if (filter?.labelId) {
        const tagged = await tx
          .select({ cardId: cardLabels.cardId })
          .from(cardLabels)
          .where(eq(cardLabels.labelId, filter.labelId));
        const taggedIds = new Set(tagged.map((entry) => entry.cardId));
        candidates = candidates.filter((card) => taggedIds.has(card.id));
      }
      if (filter?.assigneeId) {
        const assigned = await tx
          .select({ cardId: cardAssignees.cardId })
          .from(cardAssignees)
          .where(eq(cardAssignees.userId, filter.assigneeId));
        const assignedIds = new Set(assigned.map((entry) => entry.cardId));
        candidates = candidates.filter((card) => assignedIds.has(card.id));
      }

      const movedRows: CardRow[] = [];
      const moveIds: string[] = [];
      if (candidates.length === 0) return { movedRows, moveIds };

      const [last] = await tx
        .select({ rank: cards.rank })
        .from(cards)
        .where(eq(cards.listId, target.id))
        .orderBy(desc(cards.rank))
        .limit(1);

      let previousRank: string | null = last?.rank ?? null;
      for (const card of candidates) {
        const rank = rankForAppend(previousRank);
        previousRank = rank;
        const [updated] = await tx
          .update(cards)
          .set({
            listId: target.id,
            rank,
            version: card.version + 1,
            updatedAt: now,
            listEnteredAt: now,
          })
          .where(eq(cards.id, card.id))
          .returning();
        if (!updated) continue;
        movedRows.push(updated);
        moveIds.push(
          await recordCardMove(tx, {
            cardId: card.id,
            boardId: card.boardId,
            fromListId: source.id,
            fromListTitle: source.title,
            toListId: target.id,
            toListTitle: target.title,
            prevListEnteredAt: card.listEnteredAt,
            movedBy: user.id,
            movedAt: now,
          }),
        );
      }
      return { movedRows, moveIds };
    });

    const movedCards = await serializeBoardCards(app.db, source.boardId, result.movedRows);

    if (result.movedRows.length > 0) {
      await logAndBroadcast(app, {
        boardId: source.boardId,
        actor: actorOf(user),
        type: 'cards.bulk_moved',
        data: {
          count: movedCards.length,
          fromListId: source.id,
          fromListTitle: source.title,
          toListId: target.id,
          toListTitle: target.title,
        },
      });
      app.hub.broadcast(source.boardId, {
        type: 'cards.moved',
        boardId: source.boardId,
        cards: movedCards,
        fromListId: source.id,
        toListId: target.id,
        actor: actorOf(user),
      });
    }

    return { cards: movedCards, moveIds: result.moveIds, count: movedCards.length };
  });

  app.delete('/api/cards/:cardId', async (req) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const card = await loadCard(app, cardId);
    await requireBoardAccess(app.db, card.boardId, user, 'edit');

    await app.db.delete(cards).where(eq(cards.id, card.id));

    await logAndBroadcast(app, {
      boardId: card.boardId,
      actor: actorOf(user),
      type: 'card.deleted',
      data: { cardId: card.id, title: card.title, listId: card.listId },
    });
    app.hub.broadcast(card.boardId, {
      type: 'card.deleted',
      boardId: card.boardId,
      cardId: card.id,
      listId: card.listId,
      title: card.title,
      actor: actorOf(user),
    });

    return { ok: true };
  });

  app.post('/api/cards/:cardId/comments', async (req, reply) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const card = await loadCard(app, cardId);
    await requireBoardAccess(app.db, card.boardId, user, 'comment');

    const input = createCommentInputSchema.parse(req.body);
    const commentId = randomUUID();
    const createdAt = new Date().toISOString();

    await app.db
      .insert(comments)
      .values({
        id: commentId,
        cardId: card.id,
        boardId: card.boardId,
        authorId: user.id,
        body: input.body,
        createdAt,
      });

    const comment: Comment = {
      id: commentId,
      cardId: card.id,
      boardId: card.boardId,
      authorId: user.id,
      authorName: user.displayName,
      body: input.body,
      createdAt,
    };

    await logAndBroadcast(app, {
      boardId: card.boardId,
      actor: actorOf(user),
      type: 'comment.created',
      data: { cardId: card.id, cardTitle: card.title, commentId },
    });
    app.hub.broadcast(card.boardId, {
      type: 'comment.created',
      boardId: card.boardId,
      comment,
      actor: actorOf(user),
    });

    return reply.code(201).send({ comment });
  });

  app.get('/api/cards/:cardId/comments', async (req) => {
    const { cardId } = req.params as { cardId: string };
    const card = await loadCard(app, cardId);
    await requireBoardAccess(app.db, card.boardId, req.user!, 'view');
    return { comments: await getCardComments(app.db, card.id) };
  });
}
