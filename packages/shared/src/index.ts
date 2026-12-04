import { z } from 'zod';

/* ------------------------------------------------------------------ *
 * Entities
 * ------------------------------------------------------------------ */

export interface User {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export interface Board {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface BoardMember {
  id: string;
  username: string;
  displayName: string;
}

export interface KanbanList {
  id: string;
  boardId: string;
  title: string;
  rank: string;
  createdAt: string;
  updatedAt: string;
}

export interface Card {
  id: string;
  boardId: string;
  listId: string;
  title: string;
  description: string;
  rank: string;
  /** Monotonically increasing server-side version for optimistic concurrency. */
  version: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface BoardList extends KanbanList {
  cards: Card[];
}

export interface BoardDetail {
  board: Board;
  lists: BoardList[];
  members: BoardMember[];
}

export interface Comment {
  id: string;
  cardId: string;
  boardId: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface CardDetail {
  card: Card;
  list: KanbanList;
  comments: Comment[];
}

export type ActivityType =
  | 'board.created'
  | 'board.renamed'
  | 'board.deleted'
  | 'list.created'
  | 'list.renamed'
  | 'list.deleted'
  | 'list.reordered'
  | 'card.created'
  | 'card.updated'
  | 'card.moved'
  | 'card.deleted'
  | 'comment.created';

export interface ActivityEvent {
  id: number;
  boardId: string;
  type: ActivityType;
  actorId: string;
  actorName: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface Viewer {
  userId: string;
  displayName: string;
}

export interface Actor {
  id: string;
  displayName: string;
}

/* ------------------------------------------------------------------ *
 * Validation schemas (used by the API; kept in shared for symmetry)
 * ------------------------------------------------------------------ */

const id = z.string().min(1).max(100);

export const registerInputSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/, 'Use letters, numbers and underscores only'),
  displayName: z.string().trim().min(1).max(60),
  password: z.string().min(8).max(200),
});

export const loginInputSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(200),
});

export const createBoardInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

export const updateBoardInputSchema = createBoardInputSchema;

export const createListInputSchema = z.object({
  title: z.string().trim().min(1).max(80),
});

export const updateListInputSchema = createListInputSchema;

export const moveListInputSchema = z.object({
  prevListId: id.nullish(),
  nextListId: id.nullish(),
});

export const createCardInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10_000).optional(),
});

export const updateCardInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(10_000).optional(),
    baseVersion: z.number().int().min(1),
  })
  .refine((v) => v.title !== undefined || v.description !== undefined, {
    message: 'Provide a title or description to update',
  });

export const moveCardInputSchema = z.object({
  toListId: id,
  prevCardId: id.nullish(),
  nextCardId: id.nullish(),
  baseVersion: z.number().int().min(1),
});

export const createCommentInputSchema = z.object({
  body: z.string().trim().min(1).max(5_000),
});

export type RegisterInput = z.infer<typeof registerInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type CreateBoardInput = z.infer<typeof createBoardInputSchema>;
export type UpdateBoardInput = z.infer<typeof updateBoardInputSchema>;
export type CreateListInput = z.infer<typeof createListInputSchema>;
export type UpdateListInput = z.infer<typeof updateListInputSchema>;
export type MoveListInput = z.infer<typeof moveListInputSchema>;
export type CreateCardInput = z.infer<typeof createCardInputSchema>;
export type UpdateCardInput = z.infer<typeof updateCardInputSchema>;
export type MoveCardInput = z.infer<typeof moveCardInputSchema>;
export type CreateCommentInput = z.infer<typeof createCommentInputSchema>;

/* ------------------------------------------------------------------ *
 * Realtime protocol
 * ------------------------------------------------------------------ */

export type ClientMessage =
  | { type: 'subscribe'; boardId: string }
  | { type: 'unsubscribe' }
  | { type: 'ping' };

export type ServerMessage =
  | { type: 'ready'; boardId: string; viewers: Viewer[] }
  | {
      type: 'board.viewers';
      boardId: string;
      viewers: Viewer[];
      joined?: Viewer;
      left?: Viewer;
    }
  | { type: 'board.deleted'; boardId: string }
  | { type: 'card.created'; boardId: string; card: Card; actor: Actor }
  | { type: 'card.updated'; boardId: string; card: Card; actor: Actor }
  | {
      type: 'card.moved';
      boardId: string;
      card: Card;
      fromListId: string;
      toListId: string;
      actor: Actor;
    }
  | {
      type: 'card.deleted';
      boardId: string;
      cardId: string;
      listId: string;
      title: string;
      actor: Actor;
    }
  | { type: 'list.created'; boardId: string; list: KanbanList; actor: Actor }
  | { type: 'list.updated'; boardId: string; list: KanbanList; actor: Actor }
  | { type: 'list.deleted'; boardId: string; listId: string; actor: Actor }
  | { type: 'list.moved'; boardId: string; list: KanbanList; actor: Actor }
  | { type: 'comment.created'; boardId: string; comment: Comment; actor: Actor }
  | { type: 'activity.created'; boardId: string; activity: ActivityEvent }
  | { type: 'pong' }
  | { type: 'error'; message: string; code?: string };

/** Server returns this body (with status 409) when a write is based on a stale version. */
export interface ConflictPayload {
  error: 'conflict';
  message: string;
  current: Card;
}

export interface ApiErrorPayload {
  error: string;
  message: string;
  issues?: unknown;
}
