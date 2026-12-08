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

async function loadCard(app: FastifyInstance, cardId: string): Promise<CardRow> {
  const [row] = await app.db.select().from(cards).where(eq(cards.id, cardId)).limit(1);
  if (!row) throw notFound('Card not found');
  return row;
}

async function loadItem(app: FastifyInstance, cardId: string, itemId: string) {
  const [item] = await app.db
    .select()
    .from(checklistItems)
    .where(and(eq(checklistItems.id, itemId), eq(checklistItems.cardId, cardId)))
    .limit(1);
  if (!item) throw notFound('Checklist item not found');
  return item;
}

async function lastItemRank(app: FastifyInstance, cardId: string): Promise<string | null> {
  const [row] = await app.db
    .select({ rank: checklistItems.rank })
    .from(checklistItems)
    .where(eq(checklistItems.cardId, cardId))
    .orderBy(desc(checklistItems.rank))
    .limit(1);
  return row?.rank ?? null;
}

async function broadcastChecklistChange(
  app: FastifyInstance,
  row: CardRow,
  actor: Actor,
) {
  const card = await loadSerializedCard(app.db, row);
  await logAndBroadcast(app, {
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
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');
    const input = createChecklistItemInputSchema.parse(req.body);
    const now = new Date().toISOString();

    await app.db
      .insert(checklistItems)
      .values({
        id: randomUUID(),
        cardId: row.id,
        title: input.title,
        done: false,
        rank: rankForAppend(await lastItemRank(app, row.id)),
        createdAt: now,
        updatedAt: now,
      });

    const card = await broadcastChecklistChange(app, row, actorOf(user));
    return reply.code(201).send({ card });
  });

  app.patch('/api/cards/:cardId/checklist/:itemId', async (req) => {
    const user = req.user!;
    const { cardId, itemId } = req.params as { cardId: string; itemId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');
    const item = await loadItem(app, row.id, itemId);
    const input = updateChecklistItemInputSchema.parse(req.body);

    await app.db
      .update(checklistItems)
      .set({
        title: input.title ?? item.title,
        done: input.done !== undefined ? input.done : item.done,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(checklistItems.id, item.id));

    const card = await broadcastChecklistChange(app, row, actorOf(user));
    return { card };
  });

  app.delete('/api/cards/:cardId/checklist/:itemId', async (req) => {
    const user = req.user!;
    const { cardId, itemId } = req.params as { cardId: string; itemId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');
    const item = await loadItem(app, row.id, itemId);

    await app.db.delete(checklistItems).where(eq(checklistItems.id, item.id));

    const card = await broadcastChecklistChange(app, row, actorOf(user));
    return { card };
  });

  app.post('/api/cards/:cardId/checklist/:itemId/move', async (req) => {
    const user = req.user!;
    const { cardId, itemId } = req.params as { cardId: string; itemId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');
    const item = await loadItem(app, row.id, itemId);
    const input = moveChecklistItemInputSchema.parse(req.body ?? {});

    if (input.prevItemId === item.id || input.nextItemId === item.id) {
      throw badRequest('An item cannot be its own neighbour');
    }

    const prev = input.prevItemId ? await loadItem(app, row.id, input.prevItemId) : null;
    const next = input.nextItemId ? await loadItem(app, row.id, input.nextItemId) : null;

    const rank = rankBetweenOrBadRequest(prev?.rank ?? null, next?.rank ?? null);
    await app.db
      .update(checklistItems)
      .set({ rank, updatedAt: new Date().toISOString() })
      .where(eq(checklistItems.id, item.id));

    const card = await broadcastChecklistChange(app, row, actorOf(user));
    return { card };
  });
}
