import path from 'node:path';
import { eq } from 'drizzle-orm';
import { createDb } from './db/client';
import {
  activity,
  boardMembers,
  boards,
  cardAssignees,
  cardLabels,
  cards,
  checklistItems,
  comments,
  labels,
  lists,
  users,
} from './db/schema';
import { hashPassword } from './lib/password';
import { rankForAppend } from './lib/rank';

/**
 * Idempotent demo seed.
 *
 * Fixed IDs mean re-running is safe: nothing is duplicated and an existing
 * demo board is left untouched. Pass `RESET=1` to wipe and rebuild it.
 */

const DB_PATH = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/pulseboard.db');
const PASSWORD = 'password123';

const ANA = { id: 'usr_ana', username: 'ana', displayName: 'Ana Torres' };
const BEN = { id: 'usr_ben', username: 'ben', displayName: 'Ben Okafor' };
const BOARD_ID = 'brd_demo';

type SeedCard = {
  id: string;
  title: string;
  description: string;
  list: string;
  createdBy: string;
  color?: string;
  dueInDays?: number;
  assignees?: string[];
  labels?: string[];
  checklist?: Array<{ title: string; done?: boolean }>;
};

type SeedList = { id: string; title: string };

const SEED_LABELS = [
  { id: 'lbl_design', name: 'Design', color: '#f472b6' },
  { id: 'lbl_backend', name: 'Backend', color: '#60a5fa' },
  { id: 'lbl_bug', name: 'Bug', color: '#fb7185' },
  { id: 'lbl_docs', name: 'Docs', color: '#34d399' },
];

const SEED_LISTS: SeedList[] = [
  { id: 'lst_backlog', title: 'Backlog' },
  { id: 'lst_progress', title: 'In progress' },
  { id: 'lst_review', title: 'Review' },
  { id: 'lst_done', title: 'Done' },
];

const SEED_CARDS: SeedCard[] = [
  {
    id: 'crd_copy_audit',
    list: 'lst_backlog',
    title: 'Audit onboarding copy',
    description:
      'Tighten the first-run flow: **one sentence per step**, no jargon.\n\n- Rewrite the empty state\n- Add a screenshot for each step\n- Link the [voice and tone guide](https://example.com/tone)\n\n> Ana flagged the empty-state text as too long.',
    createdBy: ANA.id,
    color: '#fbbf24',
    dueInDays: 2,
    assignees: [ANA.id],
    labels: ['lbl_design'],
    checklist: [
      { title: 'Rewrite the empty state', done: true },
      { title: 'Add step screenshots' },
      { title: 'Review with Ana' },
    ],
  },
  {
    id: 'crd_analytics',
    list: 'lst_backlog',
    title: 'Consolidate analytics events',
    description:
      'Card `created` / `moved` / `deleted` should share one envelope so dashboards are cheap to build later.\n\n```ts\ntype Envelope = { name: string; boardId: string; at: string }\n```',
    createdBy: BEN.id,
    dueInDays: 6,
    assignees: [BEN.id],
    labels: ['lbl_backend'],
    checklist: [{ title: 'Draft the envelope shape' }, { title: 'Instrument card moves' }],
  },
  {
    id: 'crd_offline',
    list: 'lst_backlog',
    title: 'Spike: offline queue',
    description:
      'Queue mutations in IndexedDB, replay on reconnect, surface a *pending* chip on cards. Out of scope for Phase 1.',
    createdBy: ANA.id,
    dueInDays: 21,
    labels: ['lbl_backend'],
  },
  {
    id: 'crd_presence',
    list: 'lst_progress',
    title: 'Realtime presence avatars',
    description:
      'Presence is deduped per user, so two tabs of the same account count once. Join/leave events update the header stack.\n\n_Phase 2 adds “editing this card” markers and live cursors._',
    createdBy: ANA.id,
    color: '#22d3ee',
    dueInDays: 0,
    assignees: [BEN.id],
    labels: ['lbl_backend', 'lbl_design'],
    checklist: [
      { title: 'Dedupe by user id', done: true },
      { title: 'Header avatar stack', done: true },
      { title: 'Broadcast editing state' },
    ],
  },
  {
    id: 'crd_drawer',
    list: 'lst_progress',
    title: 'Card drawer polish',
    description:
      'Inline title editing, description autosave with optimistic rollback, and a comment thread with relative timestamps.\n\nPhase 2: assignees, labels, **due dates** and a checklist.',
    createdBy: BEN.id,
    color: '#f472b6',
    dueInDays: -1,
    assignees: [ANA.id],
    labels: ['lbl_design'],
    checklist: [
      { title: 'Inline title edit', done: true },
      { title: 'Unsaved changes bar', done: true },
      { title: 'Markdown preview' },
    ],
  },
  {
    id: 'crd_versioning',
    list: 'lst_review',
    title: 'Versioned writes + 409 recovery',
    description:
      'Every card carries a server version. Stale updates get a `409` with the current card, and the client resyncs instead of clobbering.',
    createdBy: ANA.id,
    dueInDays: 3,
    assignees: [ANA.id, BEN.id],
    labels: ['lbl_backend', 'lbl_bug'],
    checklist: [
      { title: 'Reject stale PATCH', done: true },
      { title: 'Return the current card', done: true },
    ],
  },
  {
    id: 'crd_scaffold',
    list: 'lst_done',
    title: 'Workspace scaffolding',
    description: 'npm workspaces, shared zod schemas, Drizzle migrations, Vite + Fastify dev loop.',
    createdBy: BEN.id,
    labels: ['lbl_docs'],
  },
  {
    id: 'crd_sessions',
    list: 'lst_done',
    title: 'Signed session cookies',
    description:
      'httpOnly cookie with an HMAC signature; the DB stores only `sha256(token)`. Sessions expire after 30 days.',
    createdBy: ANA.id,
    dueInDays: -4,
    labels: ['lbl_backend'],
  },
];

const SEED_COMMENTS = [
  {
    id: 'cmt_presence_1',
    cardId: 'crd_presence',
    authorId: BEN.id,
    body: 'Presence dedupes by user — I opened a second tab and the counters stayed at 2.',
  },
  {
    id: 'cmt_presence_2',
    cardId: 'crd_presence',
    authorId: ANA.id,
    body: 'Nice. Avatars now live in the board header with a “N viewing” label.',
  },
  {
    id: 'cmt_versioning_1',
    cardId: 'crd_versioning',
    authorId: ANA.id,
    body: 'Conflicts return the current card, so the drawer can resync without a reload.',
  },
];

async function main() {
  const { db, sqlite } = createDb(DB_PATH);

  if (process.env.RESET === '1') {
    db.delete(boards).where(eq(boards.id, BOARD_ID)).run();
    db.delete(users).where(eq(users.id, ANA.id)).run();
    db.delete(users).where(eq(users.id, BEN.id)).run();
    console.log('Removed existing demo data (RESET=1).');
  }

  const passwordHash = hashPassword(PASSWORD);
  const now = new Date();
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const dateIn = (days: number) =>
    new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

  for (const person of [ANA, BEN]) {
    db.insert(users)
      .values({
        id: person.id,
        username: person.username,
        displayName: person.displayName,
        passwordHash,
        createdAt: at(60 * 24 * 30),
      })
      .onConflictDoNothing()
      .run();
  }

  const existingBoard = db.select().from(boards).where(eq(boards.id, BOARD_ID)).get();
  if (existingBoard) {
    console.log(`Demo board already exists (${BOARD_ID}) — nothing to do.`);
    console.log(`Sign in as ${ANA.username} or ${BEN.username} with password "${PASSWORD}".`);
    sqlite.close();
    return;
  }

  db.insert(boards)
    .values({
      id: BOARD_ID,
      name: 'Pulseboard Demo',
      ownerId: ANA.id,
      createdAt: at(60 * 24 * 6),
      updatedAt: at(12),
    })
    .run();

  for (const person of [ANA, BEN]) {
    db.insert(boardMembers)
      .values({ boardId: BOARD_ID, userId: person.id, addedAt: at(60 * 24 * 6) })
      .onConflictDoNothing()
      .run();
  }

  const listRanks = new Map<string, string>();
  let lastListRank: string | null = null;
  for (const list of SEED_LISTS) {
    const rank = rankForAppend(lastListRank);
    lastListRank = rank;
    listRanks.set(list.id, rank);
    db.insert(lists)
      .values({
        id: list.id,
        boardId: BOARD_ID,
        title: list.title,
        rank,
        createdAt: at(60 * 24 * 6),
        updatedAt: at(60 * 24 * 6),
      })
      .run();
  }

  const cardRanks = new Map<string, string | null>();
  for (const seed of SEED_CARDS) {
    const last = cardRanks.get(seed.list) ?? null;
    const rank = rankForAppend(last);
    cardRanks.set(seed.list, rank);
    db.insert(cards)
      .values({
        id: seed.id,
        boardId: BOARD_ID,
        listId: seed.list,
        title: seed.title,
        description: seed.description,
        color: seed.color ?? null,
        dueDate: seed.dueInDays !== undefined ? dateIn(seed.dueInDays) : null,
        rank,
        version: 1,
        createdAt: at(60 * 24 * 5),
        updatedAt: at(90),
        createdBy: seed.createdBy,
      })
      .run();
  }

  for (const label of SEED_LABELS) {
    db.insert(labels)
      .values({
        id: label.id,
        boardId: BOARD_ID,
        name: label.name,
        color: label.color,
        createdAt: at(60 * 24 * 5),
      })
      .run();
  }

  for (const seed of SEED_CARDS) {
    for (const userId of seed.assignees ?? []) {
      db.insert(cardAssignees)
        .values({ cardId: seed.id, userId, addedAt: at(60 * 24 * 4) })
        .run();
    }
    for (const labelId of seed.labels ?? []) {
      db.insert(cardLabels)
        .values({ cardId: seed.id, labelId, addedAt: at(60 * 24 * 4) })
        .run();
    }

    let lastChecklistRank: string | null = null;
    for (const [index, item] of (seed.checklist ?? []).entries()) {
      const rank = rankForAppend(lastChecklistRank);
      lastChecklistRank = rank;
      db.insert(checklistItems)
        .values({
          id: `${seed.id}_chk_${index + 1}`,
          cardId: seed.id,
          title: item.title,
          done: item.done ?? false,
          rank,
          createdAt: at(60 * 24 * 4),
          updatedAt: at(60 * 24 * 4),
        })
        .run();
    }
  }

  for (const seed of SEED_COMMENTS) {
    db.insert(comments)
      .values({
        id: seed.id,
        cardId: seed.cardId,
        boardId: BOARD_ID,
        authorId: seed.authorId,
        body: seed.body,
        createdAt: at(45),
      })
      .run();
  }

  type SeedActivity = {
    actorId: string;
    type: string;
    data: Record<string, unknown>;
    minutesAgo: number;
  };

  const listTitle = (id: string) => SEED_LISTS.find((l) => l.id === id)?.title ?? '';
  const cardTitle = (id: string) => SEED_CARDS.find((c) => c.id === id)?.title ?? '';

  const events: SeedActivity[] = [
    {
      actorId: ANA.id,
      type: 'board.created',
      data: { name: 'Pulseboard Demo' },
      minutesAgo: 60 * 24 * 6,
    },
    ...SEED_LISTS.map((list, index) => ({
      actorId: index % 2 === 0 ? ANA.id : BEN.id,
      type: 'list.created',
      data: { listId: list.id, title: list.title },
      minutesAgo: 60 * 24 * 5,
    })),
    ...SEED_CARDS.slice(0, 6).map((card, index) => ({
      actorId: card.createdBy,
      type: 'card.created',
      data: {
        cardId: card.id,
        title: card.title,
        listId: card.list,
        listTitle: listTitle(card.list),
      },
      minutesAgo: 60 * 24 * 4 - index * 20,
    })),
    {
      actorId: BEN.id,
      type: 'card.moved',
      data: {
        cardId: 'crd_presence',
        title: cardTitle('crd_presence'),
        fromListId: 'lst_backlog',
        fromListTitle: listTitle('lst_backlog'),
        toListId: 'lst_progress',
        toListTitle: listTitle('lst_progress'),
      },
      minutesAgo: 180,
    },
    {
      actorId: BEN.id,
      type: 'comment.created',
      data: {
        cardId: 'crd_presence',
        cardTitle: cardTitle('crd_presence'),
        commentId: 'cmt_presence_1',
      },
      minutesAgo: 60,
    },
    {
      actorId: ANA.id,
      type: 'card.updated',
      data: { cardId: 'crd_drawer', title: cardTitle('crd_drawer'), fields: ['description'] },
      minutesAgo: 25,
    },
  ];

  for (const event of events) {
    db.insert(activity)
      .values({
        boardId: BOARD_ID,
        actorId: event.actorId,
        type: event.type,
        data: JSON.stringify(event.data),
        createdAt: at(event.minutesAgo),
      })
      .run();
  }

  sqlite.close();

  console.log('Seeded the Pulseboard demo workspace:');
  console.log(`  users:  ${ANA.username} / ${BEN.username}  (password "${PASSWORD}")`);
  console.log(`  board:  ${BOARD_ID} “Pulseboard Demo” with ${SEED_LISTS.length} lists, ${SEED_CARDS.length} cards`);
  console.log(`  extras: ${SEED_LABELS.length} labels, assignees, due dates and checklists`);
  console.log(`  db:     ${DB_PATH}`);
  console.log('Re-running is safe; set RESET=1 to rebuild the demo board.');
}

main().catch((error) => {
  console.error('Seed failed:', error);
  process.exitCode = 1;
});
