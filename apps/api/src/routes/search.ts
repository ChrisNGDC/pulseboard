import { inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  globalSearchQuerySchema,
  type GlobalSearchResult,
} from '@pulseboard/shared';
import { boards, cards, lists } from '../db/schema';
import { loadSerializedCard } from '../lib/cards';
import { authenticate } from '../lib/guard';
import { resolveBoardAccess, type BoardAccess, type BoardRow } from '../lib/permissions';
import { buildFtsQuery, SEARCH_RANK_WEIGHTS } from '../lib/search';

export function searchRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.get('/api/search', async (req) => {
    const user = req.user!;
    const input = globalSearchQuerySchema.parse(req.query ?? {});
    const fts = buildFtsQuery(input.q);
    if (!fts) return { results: [] as GlobalSearchResult[] };

    const limit = input.limit ?? 20;
    const matchResult = await app.db.execute(sql`
      SELECT id FROM cards
      WHERE search_vector @@ to_tsquery('simple', unaccent(${fts}))
      ORDER BY ts_rank_cd(
        ${sql.raw(`'${SEARCH_RANK_WEIGHTS}'::float4[]`)},
        search_vector,
        to_tsquery('simple', unaccent(${fts})),
        32
      ) DESC
      LIMIT ${limit * 4}
    `);
    const ids = (matchResult.rows as unknown as { id: string }[]).map((row) => row.id);
    if (ids.length === 0) return { results: [] };

    const cardRows = await app.db.select().from(cards).where(inArray(cards.id, ids));
    const cardById = new Map(cardRows.map((row) => [row.id, row]));

    const listRows = await app.db
      .select()
      .from(lists)
      .where(inArray(lists.id, cardRows.map((row) => row.listId)));
    const listTitles = new Map(listRows.map((row) => [row.id, row.title]));

    const boardIds = [...new Set(cardRows.map((row) => row.boardId))];
    const boardRows = boardIds.length
      ? await app.db.select().from(boards).where(inArray(boards.id, boardIds))
      : [];
    const boardById = new Map<string, BoardRow>(boardRows.map((row) => [row.id, row]));
    const accessByBoard = new Map<string, BoardAccess | null>();

    const results: GlobalSearchResult[] = [];
    for (const id of ids) {
      if (results.length >= limit) break;
      const card = cardById.get(id);
      if (!card) continue;
      const board = boardById.get(card.boardId);
      if (!board || board.archivedAt) continue;

      let access = accessByBoard.get(board.id);
      if (access === undefined) {
        access = await resolveBoardAccess(app.db, board, user);
        accessByBoard.set(board.id, access);
      }
      if (!access) continue;
      if (access.workspace.archivedAt) continue;
      const workspace = access.workspace;

      results.push({
        card: await loadSerializedCard(app.db, card),
        boardId: board.id,
        boardName: board.name,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        listTitle: listTitles.get(card.listId) ?? '',
      });
    }

    return { results };
  });
}
