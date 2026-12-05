import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  assignCardInputSchema,
  createLabelInputSchema,
  setCardLabelsInputSchema,
  updateLabelInputSchema,
  type Actor,
  type Card,
  type Label,
} from '@pulseboard/shared';
import {
  boardMembers,
  cardAssignees,
  cardLabels,
  cards,
  labels,
  users,
  workspaceMembers,
} from '../db/schema';
import { logAndBroadcast } from '../lib/activity';
import { requireBoardAccess } from '../lib/permissions';
import { loadSerializedCard, type CardRow } from '../lib/cards';
import { badRequest, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';

function actorOf(user: { id: string; displayName: string }): Actor {
  return { id: user.id, displayName: user.displayName };
}

function loadCard(app: FastifyInstance, cardId: string): CardRow {
  const row = app.db.select().from(cards).where(eq(cards.id, cardId)).get();
  if (!row) throw notFound('Card not found');
  return row;
}

/** Persist + broadcast the refreshed card after a metadata mutation. */
function broadcastCardUpdate(
  app: FastifyInstance,
  row: CardRow,
  actor: Actor,
  fields: string[],
): Card {
  const card = loadSerializedCard(app.db, row);
  logAndBroadcast(app, {
    boardId: row.boardId,
    actor,
    type: 'card.updated',
    data: { cardId: row.id, title: row.title, fields },
  });
  app.hub.broadcast(row.boardId, {
    type: 'card.updated',
    boardId: row.boardId,
    card,
    actor,
  });
  return card;
}

export function cardMetaRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  /* ----------------------------- assignees ----------------------------- */

  app.post('/api/cards/:cardId/assignees', async (req, reply) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const row = loadCard(app, cardId);
    const access = requireBoardAccess(app.db, row.boardId, user, 'edit');
    const input = assignCardInputSchema.parse(req.body);

    const workspaceMember = app.db
      .select({ displayName: users.displayName })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, access.board.workspaceId),
          eq(workspaceMembers.userId, input.userId),
        ),
      )
      .get();
    const directMember = app.db
      .select({ displayName: users.displayName })
      .from(boardMembers)
      .innerJoin(users, eq(users.id, boardMembers.userId))
      .where(and(eq(boardMembers.boardId, row.boardId), eq(boardMembers.userId, input.userId)))
      .get();
    if (!workspaceMember && !directMember) {
      throw badRequest('Only workspace members can be assigned');
    }

    app.db
      .insert(cardAssignees)
      .values({ cardId: row.id, userId: input.userId, addedAt: new Date().toISOString() })
      .onConflictDoNothing()
      .run();

    const card = broadcastCardUpdate(app, row, actorOf(user), ['assignees']);
    return reply.code(201).send({ card });
  });

  app.delete('/api/cards/:cardId/assignees/:userId', async (req) => {
    const user = req.user!;
    const { cardId, userId } = req.params as { cardId: string; userId: string };
    const row = loadCard(app, cardId);
    requireBoardAccess(app.db, row.boardId, user, 'edit');

    app.db
      .delete(cardAssignees)
      .where(and(eq(cardAssignees.cardId, row.id), eq(cardAssignees.userId, userId)))
      .run();

    const card = broadcastCardUpdate(app, row, actorOf(user), ['assignees']);
    return { card };
  });

  /* ------------------------- labels on cards --------------------------- */

  app.put('/api/cards/:cardId/labels', async (req) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const row = loadCard(app, cardId);
    requireBoardAccess(app.db, row.boardId, user, 'edit');
    const input = setCardLabelsInputSchema.parse(req.body);
    const labelIds = Array.from(new Set(input.labelIds));

    if (labelIds.length > 0) {
      const found = app.db
        .select({ id: labels.id })
        .from(labels)
        .where(and(inArray(labels.id, labelIds), eq(labels.boardId, row.boardId)))
        .all();
      if (found.length !== labelIds.length) {
        throw badRequest('One or more labels do not belong to this board');
      }
    }

    app.db.delete(cardLabels).where(eq(cardLabels.cardId, row.id)).run();
    const addedAt = new Date().toISOString();
    for (const labelId of labelIds) {
      app.db.insert(cardLabels).values({ cardId: row.id, labelId, addedAt }).run();
    }

    const card = broadcastCardUpdate(app, row, actorOf(user), ['labels']);
    return { card };
  });

  /* ------------------------- label definitions ------------------------- */

  app.post('/api/boards/:boardId/labels', async (req, reply) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    requireBoardAccess(app.db, boardId, user, 'edit');
    const input = createLabelInputSchema.parse(req.body);

    const label: Label = {
      id: randomUUID(),
      boardId,
      name: input.name,
      color: input.color,
      createdAt: new Date().toISOString(),
    };
    app.db.insert(labels).values(label).run();

    app.hub.broadcast(boardId, {
      type: 'label.created',
      boardId,
      label,
      actor: actorOf(user),
    });

    return reply.code(201).send({ label });
  });

  app.patch('/api/labels/:labelId', async (req) => {
    const user = req.user!;
    const { labelId } = req.params as { labelId: string };
    const existing = app.db.select().from(labels).where(eq(labels.id, labelId)).get();
    if (!existing) throw notFound('Label not found');
    requireBoardAccess(app.db, existing.boardId, user, 'edit');

    const input = updateLabelInputSchema.parse(req.body);
    const label = app.db
      .update(labels)
      .set({ name: input.name, color: input.color })
      .where(eq(labels.id, labelId))
      .returning()
      .get();

    app.hub.broadcast(existing.boardId, {
      type: 'label.updated',
      boardId: existing.boardId,
      label,
      actor: actorOf(user),
    });

    return { label };
  });

  app.delete('/api/labels/:labelId', async (req) => {
    const user = req.user!;
    const { labelId } = req.params as { labelId: string };
    const existing = app.db.select().from(labels).where(eq(labels.id, labelId)).get();
    if (!existing) throw notFound('Label not found');
    requireBoardAccess(app.db, existing.boardId, user, 'edit');

    app.db.delete(labels).where(eq(labels.id, labelId)).run();

    app.hub.broadcast(existing.boardId, {
      type: 'label.deleted',
      boardId: existing.boardId,
      labelId,
      actor: actorOf(user),
    });

    return { ok: true };
  });
}
