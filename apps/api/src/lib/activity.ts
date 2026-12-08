import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ActivityEvent, ActivityType, Actor } from '@pulseboard/shared';
import type { DB } from '../db/client';
import { activity, users } from '../db/schema';

export interface LogActivityInput {
  boardId: string;
  actor: Actor;
  type: ActivityType;
  data?: Record<string, unknown>;
  createdAt?: string;
}

export async function logActivity(db: DB, input: LogActivityInput): Promise<ActivityEvent> {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const data = input.data ?? {};
  const [row] = await db
    .insert(activity)
    .values({
      boardId: input.boardId,
      actorId: input.actor.id,
      type: input.type,
      data: JSON.stringify(data),
      createdAt,
    })
    .returning({ id: activity.id });

  return {
    id: row!.id,
    boardId: input.boardId,
    type: input.type,
    actorId: input.actor.id,
    actorName: input.actor.displayName,
    data,
    createdAt,
  };
}

/** Persist an activity row and push it to everyone currently viewing the board. */
export async function logAndBroadcast(
  app: FastifyInstance,
  input: LogActivityInput,
): Promise<ActivityEvent> {
  const event = await logActivity(app.db, input);
  app.hub.broadcast(input.boardId, {
    type: 'activity.created',
    boardId: input.boardId,
    activity: event,
  });
  return event;
}

export async function getActivity(
  db: DB,
  boardId: string,
  limit = 50,
): Promise<ActivityEvent[]> {
  const rows = await db
    .select({
      id: activity.id,
      boardId: activity.boardId,
      type: activity.type,
      actorId: activity.actorId,
      actorName: users.displayName,
      data: activity.data,
      createdAt: activity.createdAt,
    })
    .from(activity)
    .innerJoin(users, eq(users.id, activity.actorId))
    .where(eq(activity.boardId, boardId))
    .orderBy(desc(activity.id))
    .limit(limit);

  return rows.map((row) => {
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(row.data) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    return { ...row, type: row.type as ActivityType, data: parsed };
  });
}
