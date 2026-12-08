import { and, asc, eq, gt, inArray, isNotNull, lt, lte, sql } from 'drizzle-orm';
import type { CardFilterQuery } from '@pulseboard/shared';
import { parseDateOnly } from '@pulseboard/shared';
import type { DB } from '../db/client';
import { cardAssignees, cardLabels, cards } from '../db/schema';

const DAY_MS = 86_400_000;
const SOON_DAYS = 7;

/**
 * Relevance weights for `ts_rank_cd`, ordered `{D,C,B,A}`. They approximate
 * the previous FTS5 bm25 weighting: title 8, description 1.5, comments and
 * checklist share the C weight (1.0). Ranking differences versus bm25 are
 * possible but the ordering of title matches first is preserved.
 */
// ts_rank_cd weights are ordered {D,C,B,A} and must each lie in [0,1].
// We keep the legacy bm25-style ratios (title 8 : description 1.5 : body 1).
export const SEARCH_RANK_WEIGHTS = '{0.0125,0.125,0.1875,1.0}';

function addDays(dateOnly: string, days: number): string {
  const base = parseDateOnly(dateOnly);
  if (base === null) return dateOnly;
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Turn a user's free-text query into a Postgres `tsquery` string.
 * Tokens are unaccented, prefix-matched and AND-ed, so `offl` finds
 * "offline queue" without exposing raw tsquery syntax to the client.
 * Returns null when there is nothing searchable.
 */
export function buildFtsQuery(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const tokens = raw
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((token) => token.length > 0)
    .slice(0, 8);
  if (tokens.length === 0) return null;
  // Tokens are restricted to letters/numbers/underscore, which are safe
  // inside a tsquery lexeme; strip any residual tsquery metacharacters.
  return tokens.map((token) => `${token.replace(/['\\:*&|!()]/g, '')}:*`).join(' & ');
}

export interface CardFilterOptions extends CardFilterQuery {
  /** The caller's calendar date; defaults to the server's local date. */
  today: string;
}

interface IdRow {
  id: string;
}

/**
 * Resolve a search/filter request into an ordered list of card ids.
 * Free-text search is ranked by relevance (title weighted highest);
 * pure filters keep the board's manual order unless `sort=due`.
 */
export async function filterCardIds(
  db: DB,
  boardId: string,
  options: CardFilterOptions,
): Promise<string[]> {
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

  const fts = buildFtsQuery(options.q);
  if (fts) {
    const result = await db.execute(sql`
      SELECT id FROM ${cards}
      WHERE ${and(...conditions)}
        AND ${sql`search_vector`} @@ to_tsquery('simple', unaccent(${fts}))
      ORDER BY ts_rank_cd(
        ${sql.raw(`'${SEARCH_RANK_WEIGHTS}'::float4[]`)},
        ${sql`search_vector`},
        to_tsquery('simple', unaccent(${fts})),
        32
      ) DESC
      LIMIT 500
    `);
    return (result.rows as unknown as IdRow[]).map((row) => row.id);
  }

  const rows = await db
    .select({ id: cards.id })
    .from(cards)
    .where(and(...conditions))
    .orderBy(
      ...(options.sort === 'due'
        ? [asc(sql`CASE WHEN ${cards.dueDate} IS NULL THEN 1 ELSE 0 END`), asc(cards.dueDate)]
        : []),
    );

  return rows.map((row) => row.id);
}
