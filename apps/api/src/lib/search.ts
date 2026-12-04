import { and, asc, eq, inArray, isNotNull, lt, sql, gt, lte } from 'drizzle-orm';
import type { CardFilterQuery } from '@pulseboard/shared';
import { parseDateOnly } from '@pulseboard/shared';
import type { DB } from '../db/client';
import { cardAssignees, cardLabels, cards } from '../db/schema';

const DAY_MS = 86_400_000;
const SOON_DAYS = 7;

function addDays(dateOnly: string, days: number): string {
  const base = parseDateOnly(dateOnly);
  if (base === null) return dateOnly;
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Turn a user's free-text query into an FTS5 MATCH expression.
 * Tokens are quoted and prefix-matched, so `offl` finds "offline queue"
 * without exposing raw FTS syntax to the client. Returns null when there
 * is nothing searchable.
 */
export function buildFtsQuery(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const tokens = raw
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((token) => token.length > 0)
    .slice(0, 8);
  if (tokens.length === 0) return null;
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"*`).join(' AND ');
}

export interface CardFilterOptions extends CardFilterQuery {
  /** The caller's calendar date; defaults to the server's local date. */
  today: string;
}

/**
 * Resolve a search/filter request into an ordered list of card ids.
 * Free-text search is ranked by FTS relevance (title weighted highest);
 * pure filters keep the board's manual order unless `sort=due`.
 */
export function filterCardIds(db: DB, boardId: string, options: CardFilterOptions): string[] {
  const conditions = [eq(cards.boardId, boardId)];

  if (options.assigneeId) {
    conditions.push(
      inArray(
        cards.id,
        db
          .select({ id: cardAssignees.cardId })
          .from(cardAssignees)
          .where(eq(cardAssignees.userId, options.assigneeId)),
      ),
    );
  }

  if (options.labelId) {
    conditions.push(
      inArray(
        cards.id,
        db
          .select({ id: cardLabels.cardId })
          .from(cardLabels)
          .where(eq(cardLabels.labelId, options.labelId)),
      ),
    );
  }

  if (options.due) {
    const today = options.today;
    const soonEnd = addDays(today, SOON_DAYS);
    switch (options.due) {
      case 'overdue':
        conditions.push(isNotNull(cards.dueDate), lt(cards.dueDate, today));
        break;
      case 'today':
        conditions.push(eq(cards.dueDate, today));
        break;
      case 'soon':
        conditions.push(isNotNull(cards.dueDate), gt(cards.dueDate, today), lte(cards.dueDate, soonEnd));
        break;
      case 'none':
        conditions.push(sql`${cards.dueDate} IS NULL`);
        break;
    }
  }

  const rows = db
    .select({ id: cards.id })
    .from(cards)
    .where(and(...conditions))
    .orderBy(
      ...(options.sort === 'due'
        ? [asc(sql`CASE WHEN ${cards.dueDate} IS NULL THEN 1 ELSE 0 END`), asc(cards.dueDate)]
        : []),
    )
    .all();

  const ids = rows.map((row) => row.id);
  const fts = buildFtsQuery(options.q);
  if (!fts) return ids;

  // FTS5 bm25 weights: card_id, board_id (unindexed), title, description,
  // comments, checklist. Lower bm25 = better match.
  const matches = db.all<{ card_id: string }>(sql`
    SELECT card_id FROM card_search
    WHERE card_search MATCH ${fts} AND board_id = ${boardId}
    ORDER BY bm25(card_search, 0.0, 0.0, 8.0, 1.5, 1.0, 1.2)
    LIMIT 500
  `);

  const rank = new Map<string, number>();
  matches.forEach((row, index) => rank.set(row.card_id, index));
  const candidates = new Set(ids);
  return matches
    .map((row) => row.card_id)
    .filter((id) => candidates.has(id) && rank.has(id));
}
