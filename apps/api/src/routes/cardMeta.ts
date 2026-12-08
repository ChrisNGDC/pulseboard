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

async function loadCard(app: FastifyInstance, cardId: string): Promise<CardRow> {
  const [row] = await app.db.select().from(cards).where(eq(cards.id, cardId)).limit(1);
  if (!row) throw notFound('Card not found');
  return row;
}

/** Persist + broadcast the refreshed card after a metadata mutation. */
async function broadcastCardUpdate(
  app: FastifyInstance,
  row: CardRow,
  actor: Actor,
  fields: string[],
): Promise<Card> {
  const card = await loadSerializedCard(app.db, row);
  await logAndBroadcast(app, {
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
    const row = await loadCard(app, cardId);
    const access = await requireBoardAccess(app.db, row.boardId, user, 'edit');
    const input = assignCardInputSchema.parse(req.body);

    const [workspaceMember] = await app.db
      .select({ displayName: users.displayName })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, access.board.workspaceId),
          eq(workspaceMembers.userId, input.userId),
        ),
      )
      .limit(1);
    const [directMember] = await app.db
      .select({ displayName: users.displayName })
      .from(boardMembers)
      .innerJoin(users, eq(users.id, boardMembers.userId))
      .where(and(eq(boardMembers.boardId, row.boardId), eq(boardMembers.userId, input.userId)))
      .limit(1);
    if (!workspaceMember && !directMember) {
      throw badRequest('Only workspace members can be assigned');
    }

    await app.db
      .insert(cardAssignees)
      .values({ cardId: row.id, userId: input.userId, addedAt: new Date().toISOString() })
      .onConflictDoNothing();

    const card = await broadcastCardUpdate(app, row, actorOf(user), ['assignees']);
    return reply.code(201).send({ card });
  });

  app.delete('/api/cards/:cardId/assignees/:userId', async (req) => {
    const user = req.user!;
    const { cardId, userId } = req.params as { cardId: string; userId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');

    await app.db
      .delete(cardAssignees)
      .where(and(eq(cardAssignees.cardId, row.id), eq(cardAssignees.userId, userId)));

    const card = await broadcastCardUpdate(app, row, actorOf(user), ['assignees']);
    return { card };
  });

  /* ------------------------- labels on cards --------------------------- */

  app.put('/api/cards/:cardId/labels', async (req) => {
    const user = req.user!;
    const { cardId } = req.params as { cardId: string };
    const row = await loadCard(app, cardId);
    await requireBoardAccess(app.db, row.boardId, user, 'edit');
    const input = setCardLabelsInputSchema.parse(req.body);
    const labelIds = Array.from(new Set(input.labelIds));

    if (labelIds.length > 0) {
      const found = await app.db
        .select({ id: labels.id })
        .from(labels)
        .where(and(inArray(labels.id, labelIds), eq(labels.boardId, row.boardId)));
      if (found.length !== labelIds.length) {
        throw badRequest('One or more labels do not belong to this board');
      }
    }

    await app.db.delete(cardLabels).where(eq(cardLabels.cardId, row.id));
    const addedAt = new Date().toISOString();
    if (labelIds.length > 0) {
      await app.db
        .insert(cardLabels)
        .values(labelIds.map((labelId) => ({ cardId: row.id, labelId, addedAt })));
    }

    const card = await broadcastCardUpdate(app, row, actorOf(user), ['labels']);
    return { card };
  });

  /* ------------------------- label definitions ------------------------- */

  app.post('/api/boards/:boardId/labels', async (req, reply) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    await requireBoardAccess(app.db, boardId, user, 'edit');
    const input = createLabelInputSchema.parse(req.body);

    const label: Label = {
      id: randomUUID(),
      boardId,
      name: input.name,
      color: input.color,
      createdAt: new Date().toISOString(),
    };
    await app.db.insert(labels).values(label);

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
    const [existing] = await app.db
      .select()
      .from(labels)
      .where(eq(labels.id, labelId))
      .limit(1);
    if (!existing) throw notFound('Label not found');
    await requireBoardAccess(app.db, existing.boardId, user, 'edit');

    const input = updateLabelInputSchema.parse(req.body);
    const [label] = await app.db
      .update(labels)
      .set({ name: input.name, color: input.color })
      .where(eq(labels.id, labelId))
      .returning();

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
    const [existing] = await app.db
      .select()
      .from(labels)
      .where(eq(labels.id, labelId))
      .limit(1);
    if (!existing) throw notFound('Label not found');
    await requireBoardAccess(app.db, existing.boardId, user, 'edit');

    await app.db.delete(labels).where(eq(labels.id, labelId));

    app.hub.broadcast(existing.boardId, {
      type: 'label.deleted',
      boardId: existing.boardId,
      labelId,
      actor: actorOf(user),
    });

    return { ok: true };
  });
}
