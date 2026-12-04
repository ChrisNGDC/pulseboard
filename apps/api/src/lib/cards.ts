import { and, asc, eq, inArray } from 'drizzle-orm';
import type {
  Card,
  CardAssignee,
  ChecklistItem,
  Label,
} from '@pulseboard/shared';
import type { DB } from '../db/client';
import {
  cardAssignees,
  cardLabels,
  cards,
  checklistItems,
  labels,
  users,
} from '../db/schema';

export type CardRow = typeof cards.$inferSelect;

export interface CardRelations {
  assignees: CardAssignee[];
  labels: Label[];
  checklist: ChecklistItem[];
}

const emptyRelations = (): CardRelations => ({ assignees: [], labels: [], checklist: [] });

/**
 * Load assignees, labels and checklist items for a set of cards in three
 * queries total (rather than N queries per card).
 */
export function loadCardRelations(
  db: DB,
  boardId: string,
  cardIds: string[],
): Map<string, CardRelations> {
  const result = new Map<string, CardRelations>();
  for (const id of cardIds) result.set(id, emptyRelations());
  if (cardIds.length === 0) return result;

  const labelRows = db
    .select({
      cardId: cardLabels.cardId,
      id: labels.id,
      boardId: labels.boardId,
      name: labels.name,
      color: labels.color,
      createdAt: labels.createdAt,
    })
    .from(cardLabels)
    .innerJoin(labels, eq(labels.id, cardLabels.labelId))
    .where(and(inArray(cardLabels.cardId, cardIds), eq(labels.boardId, boardId)))
    .orderBy(asc(labels.name))
    .all();

  for (const row of labelRows) {
    const { cardId, ...label } = row;
    result.get(cardId)?.labels.push(label);
  }

  const assigneeRows = db
    .select({
      cardId: cardAssignees.cardId,
      id: users.id,
      displayName: users.displayName,
    })
    .from(cardAssignees)
    .innerJoin(users, eq(users.id, cardAssignees.userId))
    .where(inArray(cardAssignees.cardId, cardIds))
    .orderBy(asc(users.displayName))
    .all();

  for (const row of assigneeRows) {
    const { cardId, ...assignee } = row;
    result.get(cardId)?.assignees.push(assignee);
  }

  const checklistRows = db
    .select()
    .from(checklistItems)
    .where(inArray(checklistItems.cardId, cardIds))
    .orderBy(asc(checklistItems.rank))
    .all();

  for (const item of checklistRows) {
    result.get(item.cardId)?.checklist.push(item);
  }

  return result;
}

export function serializeCard(row: CardRow, relations?: CardRelations): Card {
  const rel = relations ?? emptyRelations();
  return {
    ...row,
    color: row.color ?? null,
    dueDate: row.dueDate ?? null,
    assignees: rel.assignees,
    labels: rel.labels,
    checklist: rel.checklist,
  };
}

export function serializeBoardCards(db: DB, boardId: string, rows: CardRow[]): Card[] {
  const relations = loadCardRelations(
    db,
    boardId,
    rows.map((row) => row.id),
  );
  return rows.map((row) => serializeCard(row, relations.get(row.id)));
}

export function findSerializedCard(db: DB, cardId: string): Card | undefined {
  const row = db.select().from(cards).where(eq(cards.id, cardId)).get();
  if (!row) return undefined;
  return loadSerializedCard(db, row);
}

export function loadSerializedCard(db: DB, row: CardRow): Card {
  const relations = loadCardRelations(db, row.boardId, [row.id]);
  return serializeCard(row, relations.get(row.id));
}

export function getBoardLabels(db: DB, boardId: string): Label[] {
  return db
    .select()
    .from(labels)
    .where(eq(labels.boardId, boardId))
    .orderBy(asc(labels.createdAt), asc(labels.name))
    .all();
}
