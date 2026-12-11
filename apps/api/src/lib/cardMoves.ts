import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { CardMove } from '@pulseboard/shared';
import type { DB, Tx } from '../db/client';
import { cardMoves, users } from '../db/schema';

/** Either the pool-backed database or an open transaction. */
export type ReadWriteDb = DB | Tx;

export interface RecordCardMoveInput {
  cardId: string;
  boardId: string;
  /** Null only for the creation entry. */
  fromListId: string | null;
  fromListTitle: string | null;
  toListId: string | null;
  toListTitle: string;
  /** The card's list_entered_at before this move; null for creation. */
  prevListEnteredAt: string | null;
  movedBy: string;
  /** Defaults to the current time. */
  movedAt?: string;
}

/** Appends a movement to the card's history and returns the new row id. */
export async function recordCardMove(
  db: ReadWriteDb,
  input: RecordCardMoveInput,
): Promise<string> {
  const id = randomUUID();
  await db.insert(cardMoves).values({
    id,
    cardId: input.cardId,
    boardId: input.boardId,
    fromListId: input.fromListId,
    fromListTitle: input.fromListTitle,
    toListId: input.toListId,
    toListTitle: input.toListTitle,
    prevListEnteredAt: input.prevListEnteredAt,
    movedAt: input.movedAt ?? new Date().toISOString(),
    movedBy: input.movedBy,
  });
  return id;
}

/** Newest-first timeline for the card detail view. */
export async function getCardMoves(db: DB, cardId: string): Promise<CardMove[]> {
  const rows = await db
    .select({
      id: cardMoves.id,
      cardId: cardMoves.cardId,
      boardId: cardMoves.boardId,
      fromListId: cardMoves.fromListId,
      fromListTitle: cardMoves.fromListTitle,
      toListId: cardMoves.toListId,
      toListTitle: cardMoves.toListTitle,
      movedAt: cardMoves.movedAt,
      movedBy: cardMoves.movedBy,
      movedByName: users.displayName,
    })
    .from(cardMoves)
    .innerJoin(users, eq(users.id, cardMoves.movedBy))
    .where(eq(cardMoves.cardId, cardId))
    .orderBy(desc(cardMoves.movedAt), desc(cardMoves.id));

  return rows;
}
