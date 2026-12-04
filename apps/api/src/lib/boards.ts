import { and, asc, eq } from 'drizzle-orm';
import type {
  Board,
  BoardDetail,
  BoardList,
  BoardMember,
  Card,
  Comment,
} from '@pulseboard/shared';
import type { DB } from '../db/client';
import { boardMembers, boards, cards, comments, lists, users } from '../db/schema';
import { getBoardLabels, serializeBoardCards } from './cards';
import { forbidden, notFound } from './errors';

export function getBoardForUser(db: DB, boardId: string, userId: string): Board | null {
  const board = db
    .select({
      id: boards.id,
      name: boards.name,
      ownerId: boards.ownerId,
      createdAt: boards.createdAt,
      updatedAt: boards.updatedAt,
    })
    .from(boards)
    .innerJoin(
      boardMembers,
      and(eq(boardMembers.boardId, boards.id), eq(boardMembers.userId, userId)),
    )
    .where(eq(boards.id, boardId))
    .get();
  return board ?? null;
}

export function requireBoardMembership(db: DB, boardId: string, userId: string): Board {
  const board = db.select().from(boards).where(eq(boards.id, boardId)).get();
  if (!board) throw notFound('Board not found');
  const member = db
    .select()
    .from(boardMembers)
    .where(and(eq(boardMembers.boardId, boardId), eq(boardMembers.userId, userId)))
    .get();
  if (!member) throw forbidden();
  return board;
}

export function getBoardDetail(db: DB, boardId: string): BoardDetail {
  const board = db.select().from(boards).where(eq(boards.id, boardId)).get();
  if (!board) throw notFound('Board not found');

  const listRows = db
    .select()
    .from(lists)
    .where(eq(lists.boardId, boardId))
    .orderBy(asc(lists.rank))
    .all();

  const cardRows = db
    .select()
    .from(cards)
    .where(eq(cards.boardId, boardId))
    .orderBy(asc(cards.rank))
    .all();

  const memberRows: BoardMember[] = db
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(boardMembers)
    .innerJoin(users, eq(users.id, boardMembers.userId))
    .where(eq(boardMembers.boardId, boardId))
    .orderBy(asc(users.displayName))
    .all();

  const byList = new Map<string, Card[]>();
  for (const card of serializeBoardCards(db, boardId, cardRows)) {
    const arr = byList.get(card.listId) ?? [];
    arr.push(card);
    byList.set(card.listId, arr);
  }

  const boardLists: BoardList[] = listRows.map((list) => ({
    ...list,
    cards: byList.get(list.id) ?? [],
  }));

  return { board, lists: boardLists, members: memberRows, labels: getBoardLabels(db, boardId) };
}

export function getCardComments(db: DB, cardId: string): Comment[] {
  return db
    .select({
      id: comments.id,
      cardId: comments.cardId,
      boardId: comments.boardId,
      authorId: comments.authorId,
      authorName: users.displayName,
      body: comments.body,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.authorId))
    .where(eq(comments.cardId, cardId))
    .orderBy(asc(comments.createdAt))
    .all();
}
