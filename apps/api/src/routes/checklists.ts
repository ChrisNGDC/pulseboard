import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createChecklistItemInputSchema,
  moveChecklistItemInputSchema,
  updateChecklistItemInputSchema,
  type Actor,
} from '@pulseboard/shared';
import { cards, checklistItems } from '../db/schema';
import { logAndBroadcast } from '../lib/activity';
import { requireBoardAccess } from '../lib/permissions';
import { loadSerializedCard, type CardRow } from '../lib/cards';
import { badRequest, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { rankBetweenOrBadRequest, rankForAppend } from '../lib/rank';

function actorOf(user: { id: string; displayName: string }): Actor {
  return { id: user.id, displayName: user.displayName };
}

function loadCard(app: FastifyInstance, cardId: string): CardRow {
  const row = app.db.select().from(cards).where(eq(cards.id, cardId)).get();
  if (!row) throw notFound('Card not found');
  return row;
}

function loadItem(app: FastifyInstance, cardId: string, itemId: string) {
  const item = app.db
    .select()
    .from(checklistItems)
    .where(and(eq(checklistItems.id, itemId), eq(checklistItems.cardId, cardId)))
    .get();
  if (!item) throw notFound('Checklist item not found');
  return item;
}

function lastItemRank(app: FastifyInstance, cardId: string): string | null {
  const row = app.db
    .select({ rank: checklistItems.rank })
    .from(checklistItems)
    .where(eq(checklistItems.cardId, cardId))
    .orderBy(desc(checklistItems.rank))
    .limit(1)
    .get();
  return row?.rank ?? null;
}

function broadcastChecklistChange(app: FastifyInstance, row: CardRow, actor: Actor) {
  const card = loadSerializedCard(app.db, row);
  logAndBroadcast(app, {
    boardId: row.boardId,
    actor,
    type: 'card.updated',
    data: { cardId: row.id, title: row.title, fields: ['checklist'] },
  });
  app.hub.broadcast(row.boardId, {
    type: 'card.updated',
    boardId: row.boardId,
    card,
    actor,
  });
  return card;
}

export function checklistRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.post('/api/cards/:cardId/checklist', async (req, reply) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const row = loadCard(app, cardId);
    requireBoardAccess(app.db, row.boardId, user, 'edit');
    const input = createChecklistItemInputSchema.parse(req.body);
    const now = new Date().toISOString();

    app.db
      .insert(checklistItems)
      .values({
        id: randomUUID(),
        cardId: row.id,
        title: input.title,
        done: false,
        rank: rankForAppend(lastItemRank(app, row.id)),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const card = broadcastChecklistChange(app, row, actorOf(user));
    return reply.code(201).send({ card });
  });

  app.patch('/api/cards/:cardId/checklist/:itemId', async (req) => {
    const user = req.user!;
    const { cardId, itemId } = req.params as { cardId: string; itemId: string };
    const row = loadCard(app, cardId);
    requireBoardAccess(app.db, row.boardId, user, 'edit');
    const item = loadItem(app, row.id, itemId);
    const input = updateChecklistItemInputSchema.parse(req.body);

    app.db
      .update(checklistItems)
      .set({
        title: input.title ?? item.title,
        done: input.done !== undefined ? input.done : item.done,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(checklistItems.id, item.id))
      .run();

    const card = broadcastChecklistChange(app, row, actorOf(user));
    return { card };
  });

  app.delete('/api/cards/:cardId/checklist/:itemId', async (req) => {
    const user = req.user!;
    const { cardId, itemId } = req.params as { cardId: string; itemId: string };
    const row = loadCard(app, cardId);
    requireBoardAccess(app.db, row.boardId, user, 'edit');
    const item = loadItem(app, row.id, itemId);

    app.db.delete(checklistItems).where(eq(checklistItems.id, item.id)).run();

    const card = broadcastChecklistChange(app, row, actorOf(user));
    return { card };
  });

  app.post('/api/cards/:cardId/checklist/:itemId/move', async (req) => {
    const user = req.user!;
    const { cardId, itemId } = req.params as { cardId: string; itemId: string };
    const row = loadCard(app, cardId);
    requireBoardAccess(app.db, row.boardId, user, 'edit');
    const item = loadItem(app, row.id, itemId);
    const input = moveChecklistItemInputSchema.parse(req.body ?? {});

    if (input.prevItemId === item.id || input.nextItemId === item.id) {
      throw badRequest('An item cannot be its own neighbour');
    }

    const prev = input.prevItemId ? loadItem(app, row.id, input.prevItemId) : null;
    const next = input.nextItemId ? loadItem(app, row.id, input.nextItemId) : null;

    const rank = rankBetweenOrBadRequest(prev?.rank ?? null, next?.rank ?? null);
    app.db
      .update(checklistItems)
      .set({ rank, updatedAt: new Date().toISOString() })
      .where(eq(checklistItems.id, item.id))
      .run();

    const card = broadcastChecklistChange(app, row, actorOf(user));
    return { card };
  });
}
