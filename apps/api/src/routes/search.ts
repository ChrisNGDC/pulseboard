import { eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  globalSearchQuerySchema,
  type GlobalSearchResult,
} from '@pulseboard/shared';
import { boards, cards, lists, workspaces } from '../db/schema';
import { loadSerializedCard } from '../lib/cards';
import { authenticate } from '../lib/guard';
import { resolveBoardAccess } from '../lib/permissions';
import { buildFtsQuery } from '../lib/search';

export function searchRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.get('/api/search', async (req) => {
    const user = req.user!;
    const input = globalSearchQuerySchema.parse(req.query ?? {});
    const fts = buildFtsQuery(input.q);
    if (!fts) return { results: [] as GlobalSearchResult[] };

    const limit = input.limit ?? 20;
    const matches = app.db.all<{ card_id: string }>(sql`
      SELECT card_id FROM card_search
      WHERE card_search MATCH ${fts}
      ORDER BY bm25(card_search, 0.0, 0.0, 8.0, 1.5, 1.0, 1.2)
      LIMIT ${limit * 4}
    `);
    const ids = matches.map((row) => row.card_id);
    if (ids.length === 0) return { results: [] };

    const cardRows = app.db.select().from(cards).where(inArray(cards.id, ids)).all();
    const cardById = new Map(cardRows.map((row) => [row.id, row]));
    const listRows = app.db
      .select()
      .from(lists)
      .where(inArray(lists.id, cardRows.map((row) => row.listId)))
      .all();
    const listTitles = new Map(listRows.map((row) => [row.id, row.title]));

    const results: GlobalSearchResult[] = [];
    for (const id of ids) {
      if (results.length >= limit) break;
      const card = cardById.get(id);
      if (!card) continue;
      const board = app.db.select().from(boards).where(eq(boards.id, card.boardId)).get();
      if (!board || board.archivedAt) continue;
      const access = resolveBoardAccess(app.db, board, user);
      if (!access) continue;
      if (access.workspace.archivedAt) continue;
      const workspace = access.workspace;

      results.push({
        card: loadSerializedCard(app.db, card),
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
