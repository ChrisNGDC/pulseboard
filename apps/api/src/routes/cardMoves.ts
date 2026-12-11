import { desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { undoCardMovesInputSchema, type Actor } from '@pulseboard/shared';
import type { Tx } from '../db/client';
import { cardMoves, cards, lists } from '../db/schema';
import { logAndBroadcast } from '../lib/activity';
import { getCardMoves, recordCardMove } from '../lib/cardMoves';
import { serializeBoardCards, type CardRow } from '../lib/cards';
import { badRequest, forbidden, HttpError, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { requireBoardAccess } from '../lib/permissions';
import { rankForAppend } from '../lib/rank';

function actorOf(user: { id: string; displayName: string }): Actor {
  return { id: user.id, displayName: user.displayName };
}

async function lastRankIn(tx: Tx, listId: string): Promise<string | null> {
  const [row] = await tx
    .select({ rank: cards.rank })
    .from(cards)
    .where(eq(cards.listId, listId))
    .orderBy(desc(cards.rank))
    .limit(1);
  return row?.rank ?? null;
}

export function cardMoveRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  /** Timeline for the card detail modal; loaded on demand. */
  app.get('/api/cards/:cardId/moves', async (req) => {
    const { cardId } = req.params as { cardId: string };
    const [card] = await app.db
      .select({ boardId: cards.boardId })
      .from(cards)
      .where(eq(cards.id, cardId))
      .limit(1);
    if (!card) throw notFound('Card not found');
    await requireBoardAccess(app.db, card.boardId, req.user!, 'view');
    return { moves: await getCardMoves(app.db, cardId) };
  });

  /**
   * Undo one or more moves made by the caller: put each card back in its
   * previous list, restore the previous list_entered_at and append an undo
   * entry to the history. Transactional and scoped to the acting user.
   */
  app.post('/api/card-moves/undo', async (req) => {
    const user = req.user!;
    const input = undoCardMovesInputSchema.parse(req.body);

    const rows = await app.db
      .select()
      .from(cardMoves)
      .where(inArray(cardMoves.id, input.moveIds));
    if (rows.length !== input.moveIds.length) throw notFound('Move not found');
    if (rows.some((row) => row.movedBy !== user.id)) {
      throw forbidden('You can only undo your own moves');
    }
    const boardId = rows[0]!.boardId;
    if (rows.some((row) => row.boardId !== boardId)) {
      throw badRequest('Moves must belong to one board');
    }
    await requireBoardAccess(app.db, boardId, user, 'edit');

    const ordered = input.moveIds.map((id) => rows.find((row) => row.id === id)!);
    const now = new Date().toISOString();

    const updatedRows = await app.db.transaction(async (tx) => {
      const locked = await tx
        .select()
        .from(cardMoves)
        .where(inArray(cardMoves.id, input.moveIds))
        .for('update');
      if (locked.length !== input.moveIds.length) throw notFound('Move not found');
      if (locked.some((row) => row.movedBy !== user.id)) {
        throw forbidden('You can only undo your own moves');
      }

      const lockedById = new Map(locked.map((row) => [row.id, row] as const));
      const orderedRows = input.moveIds.map((id) => lockedById.get(id)!);
      const cardIds = [...new Set(orderedRows.map((row) => row.cardId))];
      const cardRows = await tx
        .select()
        .from(cards)
        .where(inArray(cards.id, cardIds))
        .for('update');
      const cardById = new Map(cardRows.map((row) => [row.id, row] as const));

      const listIds = [
        ...new Set(
          orderedRows
            .map((row) => row.fromListId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      const listRows = listIds.length
        ? await tx.select().from(lists).where(inArray(lists.id, listIds))
        : [];
      const titleById = new Map(listRows.map((row) => [row.id, row.title] as const));

      const lastRanks = new Map<string, string | null>();
      const out: CardRow[] = [];

      for (const move of orderedRows) {
        const card = cardById.get(move.cardId);
        if (!card) throw notFound('Card not found');
        if (!move.fromListId || !move.prevListEnteredAt) {
          throw badRequest('This move cannot be undone');
        }
        if (card.listId !== move.toListId) {
          throw new HttpError(
            409,
            'conflict',
            'That card has moved since; there is nothing to undo.',
          );
        }

        let previousRank = lastRanks.get(move.fromListId);
        if (previousRank === undefined) {
          previousRank = await lastRankIn(tx, move.fromListId);
        }
        const rank = rankForAppend(previousRank);
        lastRanks.set(move.fromListId, rank);

        const [updated] = await tx
          .update(cards)
          .set({
            listId: move.fromListId,
            rank,
            listEnteredAt: move.prevListEnteredAt,
            version: card.version + 1,
            updatedAt: now,
          })
          .where(eq(cards.id, card.id))
          .returning();
        if (!updated) throw notFound('Card not found');
        out.push(updated);
        cardById.set(updated.id, updated);

        const restoredTitle =
          move.fromListTitle ?? titleById.get(move.fromListId) ?? 'the previous list';
        await recordCardMove(tx, {
          cardId: card.id,
          boardId: move.boardId,
          fromListId: move.toListId,
          fromListTitle: move.toListTitle,
          toListId: move.fromListId,
          toListTitle: restoredTitle,
          prevListEnteredAt: card.listEnteredAt,
          movedBy: user.id,
          movedAt: now,
        });
      }

      return out;
    });

    const restored = await serializeBoardCards(app.db, boardId, updatedRows);
    const moveByCard = new Map(ordered.map((row) => [row.cardId, row] as const));

    for (const card of restored) {
      const move = moveByCard.get(card.id);
      app.hub.broadcast(boardId, {
        type: 'card.moved',
        boardId,
        card,
        fromListId: move?.toListId ?? card.listId,
        toListId: card.listId,
        actor: actorOf(user),
      });
    }

    if (restored.length > 0) {
      const first = ordered[0]!;
      await logAndBroadcast(app, {
        boardId,
        actor: actorOf(user),
        type: restored.length === 1 ? 'card.moved' : 'cards.bulk_moved',
        data:
          restored.length === 1
            ? {
                cardId: restored[0]!.id,
                title: restored[0]!.title,
                fromListId: first.toListId,
                fromListTitle: first.toListTitle,
                toListId: restored[0]!.listId,
                toListTitle: first.fromListTitle ?? '',
              }
            : {
                count: restored.length,
                fromListId: first.toListId,
                fromListTitle: first.toListTitle,
                toListId: first.fromListId,
                toListTitle: first.fromListTitle ?? '',
              },
      });
    }

    return { cards: restored };
  });
}
