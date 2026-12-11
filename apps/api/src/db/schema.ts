import {
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Timestamps and date-only values are stored as ISO-8601 text on purpose.
// Every write uses `new Date().toISOString()` (UTC), so lexicographic
// comparison matches chronological order and the JSON contract is unchanged.

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  /** Optional contact address, used for workspace invites. */
  email: text('email').unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('user'),
  isActive: boolean('is_active').notNull().default(true),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  /** Hex from the shared palette; null falls back to the generated gradient. */
  avatarColor: text('avatar_color'),
  lastSeenAt: text('last_seen_at'),
  createdAt: text('created_at').notNull(),
});

export const workspaces = pgTable(
  'workspaces',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    icon: text('icon'),
    color: text('color').notNull().default('#6366f1'),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    description: text('description').notNull().default(''),
    isPersonal: boolean('is_personal').notNull().default(false),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('workspaces_owner_idx').on(t.ownerId)],
);

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    joinedAt: text('joined_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index('workspace_members_user_idx').on(t.userId),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the raw session token (raw token never touches the DB). */
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const boards = pgTable(
  'boards',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    visibility: text('visibility').notNull().default('workspace'),
    /** Fractional rank for ordering boards inside a workspace. */
    rank: text('rank').notNull().default('V'),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('boards_workspace_idx').on(t.workspaceId, t.rank),
    index('boards_owner_idx').on(t.ownerId),
  ],
);

export const boardMembers = pgTable(
  'board_members',
  {
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    addedAt: text('added_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.boardId, t.userId] }),
    index('board_members_user_idx').on(t.userId),
  ],
);

export const lists = pgTable(
  'lists',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    rank: text('rank').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('lists_board_idx').on(t.boardId, t.rank)],
);

export const cards = pgTable(
  'cards',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    listId: text('list_id')
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /** Optional accent color (hex from the shared palette). */
    color: text('color'),
    /** Optional due date, date-only (YYYY-MM-DD). */
    dueDate: text('due_date'),
    rank: text('rank').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    /**
     * When the card entered its current list. Unlike the other timestamps this
     * is a real timestamptz so `DEFAULT now()` can backfill safely and moves
     * can be compared/ordered by the database clock.
     */
    listEnteredAt: timestamp('list_entered_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [
    index('cards_list_idx').on(t.listId, t.rank),
    index('cards_board_idx').on(t.boardId),
  ],
);

/**
 * Append-only card movement history. The creation entry has a null
 * `from_list_id`; every move (drag, move-to, bulk, undo) adds a row. Titles are
 * snapshotted so the timeline survives a list rename or deletion.
 */
export const cardMoves = pgTable(
  'card_moves',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    fromListId: text('from_list_id').references(() => lists.id, { onDelete: 'set null' }),
    fromListTitle: text('from_list_title'),
    toListId: text('to_list_id').references(() => lists.id, { onDelete: 'set null' }),
    toListTitle: text('to_list_title').notNull(),
    /** The card's list_entered_at before this move, restored by undo. */
    prevListEnteredAt: timestamp('prev_list_entered_at', { withTimezone: true, mode: 'string' }),
    movedAt: timestamp('moved_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    movedBy: text('moved_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [
    index('card_moves_card_idx').on(t.cardId, t.movedAt),
    index('card_moves_board_idx').on(t.boardId, t.movedAt),
  ],
);

export const comments = pgTable(
  'comments',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('comments_card_idx').on(t.cardId, t.createdAt),
    index('comments_board_idx').on(t.boardId),
  ],
);

export const activity = pgTable(
  'activity',
  {
    // `generatedByDefaultAsIdentity` lets the SQLite importer keep row ids,
    // while normal inserts still get a sequence value.
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    /** JSON payload with event-specific data (card title, list name, ...). */
    data: text('data').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('activity_board_idx').on(t.boardId, t.id)],
);

export const labels = pgTable(
  'labels',
  {
    id: text('id').primaryKey(),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('labels_board_idx').on(t.boardId)],
);

export const cardLabels = pgTable(
  'card_labels',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    labelId: text('label_id')
      .notNull()
      .references(() => labels.id, { onDelete: 'cascade' }),
    addedAt: text('added_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cardId, t.labelId] }),
    index('card_labels_label_idx').on(t.labelId),
  ],
);

export const cardAssignees = pgTable(
  'card_assignees',
  {
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    addedAt: text('added_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cardId, t.userId] }),
    index('card_assignees_user_idx').on(t.userId),
  ],
);

export const checklistItems = pgTable(
  'checklist_items',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    done: boolean('done').notNull().default(false),
    rank: text('rank').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('checklist_card_idx').on(t.cardId, t.rank)],
);

export const invites = pgTable(
  'invites',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    /** Null for reusable link invites. */
    email: text('email'),
    role: text('role').notNull(),
    token: text('token').notNull().unique(),
    /** Null means no expiry. */
    expiresAt: text('expires_at'),
    maxUses: integer('max_uses').notNull().default(1),
    usedCount: integer('used_count').notNull().default(0),
    status: text('status').notNull().default('active'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('invites_workspace_idx').on(t.workspaceId),
    index('invites_email_idx').on(t.email),
  ],
);

export const boardShares = pgTable(
  'board_shares',
  {
    boardId: text('board_id')
      .primaryKey()
      .references(() => boards.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: text('expires_at'),
    revokedAt: text('revoked_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('board_shares_token_idx').on(t.token)],
);

export const favorites = pgTable(
  'favorites',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    boardId: text('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.boardId] }),
    index('favorites_user_idx').on(t.userId),
  ],
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});
