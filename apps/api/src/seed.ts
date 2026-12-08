import { eq } from 'drizzle-orm';
import { closeDb, createDb } from './db/client';
import {
  activity,
  boardMembers,
  boardShares,
  boards,
  cardAssignees,
  cardLabels,
  cards,
  checklistItems,
  comments,
  favorites,
  invites,
  labels,
  lists,
  users,
  workspaceMembers,
  workspaces,
} from './db/schema';
import { createPersonalWorkspace } from './lib/accounts';
import { hashPassword } from './lib/password';
import { rankForAppend } from './lib/rank';
import { setSignupMode } from './lib/settings';

/**
 * Idempotent demo seed for the multi-tenant app.
 *
 * Accounts (password `password123`):
 *   - admin / Avery Admin  (global admin)
 *   - ana   / Ana Torres   (owner of the Acme Product workspace)
 *   - ben   / Ben Okafor   (editor in Acme Product)
 *
 * Demonstrates personal + shared workspaces, a private board, an invite link,
 * a pending email invite, a public board link and favourites.
 * Re-running is safe; pass RESET=1 to wipe and rebuild the demo data.
 */

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:55432/pulseboard_dev';
const PASSWORD = 'password123';

const ADMIN = {
  id: 'usr_admin',
  username: 'admin',
  displayName: 'Avery Admin',
  email: 'admin@pulseboard.local',
  avatarColor: '#818cf8',
  role: 'admin',
};
const ANA = {
  id: 'usr_ana',
  username: 'ana',
  displayName: 'Ana Torres',
  email: 'ana@pulseboard.local',
  avatarColor: '#22d3ee',
  role: 'user',
};
const BEN = {
  id: 'usr_ben',
  username: 'ben',
  displayName: 'Ben Okafor',
  email: 'ben@pulseboard.local',
  avatarColor: '#34d399',
  role: 'user',
};
const PEOPLE = [ADMIN, ANA, BEN];

const BOARD_ID = 'brd_demo';
const PRIVATE_BOARD_ID = 'brd_private';
const BEN_BOARD_ID = 'brd_ben_ideas';
const TEAM_WORKSPACE_ID = 'wsp_team';

const PUBLIC_TOKEN = 'demo-public-link';
const INVITE_LINK_TOKEN = 'demo-invite-link';
const PENDING_INVITE_TOKEN = 'demo-pending-invite';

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
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    console.error(
      'Refusing to seed a production database. Set ALLOW_DEMO_SEED=true if you really want demo data.',
    );
    process.exitCode = 1;
    return;
  }

  const handle = createDb(DATABASE_URL, { applicationName: 'pulseboard-seed' });
  const { db } = handle;

  if (process.env.RESET === '1') {
    for (const id of [BOARD_ID, PRIVATE_BOARD_ID, BEN_BOARD_ID]) {
      await db.delete(boards).where(eq(boards.id, id));
    }
    await db.delete(workspaces).where(eq(workspaces.id, TEAM_WORKSPACE_ID));
    for (const person of PEOPLE) {
      await db.delete(users).where(eq(users.id, person.id));
    }
    console.log('Removed existing demo data (RESET=1).');
  }

  const passwordHash = hashPassword(PASSWORD);
  const now = new Date();
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const dateIn = (days: number) =>
    new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

  for (const person of PEOPLE) {
    const createdAt = at(60 * 24 * 30);
    await db.insert(users)
      .values({
        id: person.id,
        username: person.username,
        displayName: person.displayName,
        email: person.email,
        passwordHash,
        role: person.role,
        isActive: true,
        mustChangePassword: false,
        avatarColor: person.avatarColor,
        lastSeenAt: at(5),
        createdAt,
      })
      .onConflictDoUpdate({
        target: users.id,
        set: {
          username: person.username,
          displayName: person.displayName,
          email: person.email,
          passwordHash,
          role: person.role,
          isActive: true,
          mustChangePassword: false,
          avatarColor: person.avatarColor,
        },
      })
      ;
    await createPersonalWorkspace(db, {
      id: person.id,
      displayName: person.displayName,
      createdAt,
    });
  }

  await setSignupMode(db, 'open');

  const [existing] = await db
    .select()
    .from(boards)
    .where(eq(boards.id, BOARD_ID))
    .limit(1);
  if (existing) {
    console.log(`Demo board already exists (${BOARD_ID}) — nothing to do.`);
    console.log(`Sign in as admin, ana or ben with password "${PASSWORD}".`);
    await closeDb(handle);
    return;
  }

  /* ------------------------------ team workspace ----------------------------- */

  await db.insert(workspaces)
    .values({
      id: TEAM_WORKSPACE_ID,
      name: 'Acme Product',
      icon: '🚀',
      color: '#6366f1',
      ownerId: ANA.id,
      description: 'Shared product team workspace — Ana owns it, Ben edits.',
      isPersonal: false,
      archivedAt: null,
      createdAt: at(60 * 24 * 20),
      updatedAt: at(30),
    })
    .onConflictDoNothing()
    ;

  for (const membership of [
    { userId: ANA.id, role: 'owner' },
    { userId: BEN.id, role: 'editor' },
  ]) {
    await db.insert(workspaceMembers)
      .values({
        workspaceId: TEAM_WORKSPACE_ID,
        userId: membership.userId,
        role: membership.role,
        joinedAt: at(60 * 24 * 20),
      })
      .onConflictDoNothing()
      ;
  }

  /* --------------------------------- boards --------------------------------- */

  await db.insert(boards)
    .values({
      id: BOARD_ID,
      name: 'Pulseboard Demo',
      ownerId: ANA.id,
      workspaceId: TEAM_WORKSPACE_ID,
      visibility: 'workspace',
      rank: '00000001',
      archivedAt: null,
      createdAt: at(60 * 24 * 6),
      updatedAt: at(12),
    })
    ;

  await db.insert(boards)
    .values({
      id: PRIVATE_BOARD_ID,
      name: 'Hiring plan (private)',
      ownerId: ANA.id,
      workspaceId: TEAM_WORKSPACE_ID,
      visibility: 'private',
      rank: '00000002',
      archivedAt: null,
      createdAt: at(60 * 24 * 4),
      updatedAt: at(60),
    })
    ;

  await db.insert(boards)
    .values({
      id: BEN_BOARD_ID,
      name: 'Ben’s ideas',
      ownerId: BEN.id,
      workspaceId: `wsp_${BEN.id}`,
      visibility: 'workspace',
      rank: '00000001',
      archivedAt: null,
      createdAt: at(60 * 24 * 3),
      updatedAt: at(120),
    })
    ;

  for (const [boardId, userIds] of [
    [BOARD_ID, [ANA.id, BEN.id]],
    [PRIVATE_BOARD_ID, [ANA.id]],
    [BEN_BOARD_ID, [BEN.id]],
  ] as const) {
    for (const userId of userIds) {
      await db.insert(boardMembers)
        .values({ boardId, userId, addedAt: at(60 * 24 * 6) })
        .onConflictDoNothing()
        ;
    }
  }

  /* ------------------------------ demo board content ------------------------------ */

  const listRanks = new Map<string, string>();
  let lastListRank: string | null = null;
  for (const list of SEED_LISTS) {
    const rank = rankForAppend(lastListRank);
    lastListRank = rank;
    listRanks.set(list.id, rank);
    await db.insert(lists)
      .values({
        id: list.id,
        boardId: BOARD_ID,
        title: list.title,
        rank,
        createdAt: at(60 * 24 * 6),
        updatedAt: at(60 * 24 * 6),
      })
      ;
  }

  const cardRanks = new Map<string, string | null>();
  for (const seed of SEED_CARDS) {
    const last = cardRanks.get(seed.list) ?? null;
    const rank = rankForAppend(last);
    cardRanks.set(seed.list, rank);
    await db.insert(cards)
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
      ;
  }

  for (const label of SEED_LABELS) {
    await db.insert(labels)
      .values({
        id: label.id,
        boardId: BOARD_ID,
        name: label.name,
        color: label.color,
        createdAt: at(60 * 24 * 5),
      })
      ;
  }

  for (const seed of SEED_CARDS) {
    for (const userId of seed.assignees ?? []) {
      await db.insert(cardAssignees)
        .values({ cardId: seed.id, userId, addedAt: at(60 * 24 * 4) })
        ;
    }
    for (const labelId of seed.labels ?? []) {
      await db.insert(cardLabels)
        .values({ cardId: seed.id, labelId, addedAt: at(60 * 24 * 4) })
        ;
    }

    let lastChecklistRank: string | null = null;
    for (const [index, item] of (seed.checklist ?? []).entries()) {
      const rank = rankForAppend(lastChecklistRank);
      lastChecklistRank = rank;
      await db.insert(checklistItems)
        .values({
          id: `${seed.id}_chk_${index + 1}`,
          cardId: seed.id,
          title: item.title,
          done: item.done ?? false,
          rank,
          createdAt: at(60 * 24 * 4),
          updatedAt: at(60 * 24 * 4),
        })
        ;
    }
  }

  for (const seed of SEED_COMMENTS) {
    await db.insert(comments)
      .values({
        id: seed.id,
        cardId: seed.cardId,
        boardId: BOARD_ID,
        authorId: seed.authorId,
        body: seed.body,
        createdAt: at(45),
      })
      ;
  }

  /* ----------------------------- private + personal ----------------------------- */

  await db.insert(lists)
    .values({
      id: 'lst_hiring',
      boardId: PRIVATE_BOARD_ID,
      title: 'Candidates',
      rank: rankForAppend(null),
      createdAt: at(60 * 24 * 4),
      updatedAt: at(60 * 24 * 4),
    })
    ;
  await db.insert(cards)
    .values({
      id: 'crd_private_note',
      boardId: PRIVATE_BOARD_ID,
      listId: 'lst_hiring',
      title: 'Offer package draft',
      description: 'Confidential — only Ana, the workspace owner, and workspace admins can see this.',
      color: null,
      dueDate: null,
      rank: rankForAppend(null),
      version: 1,
      createdAt: at(60 * 24 * 4),
      updatedAt: at(60),
      createdBy: ANA.id,
    })
    ;

  await db.insert(lists)
    .values({
      id: 'lst_ben_ideas',
      boardId: BEN_BOARD_ID,
      title: 'Ideas',
      rank: rankForAppend(null),
      createdAt: at(60 * 24 * 3),
      updatedAt: at(60 * 24 * 3),
    })
    ;
  await db.insert(cards)
    .values({
      id: 'crd_ben_idea',
      boardId: BEN_BOARD_ID,
      listId: 'lst_ben_ideas',
      title: 'Keyboard shortcuts cheatsheet',
      description: 'A personal board living in Ben’s personal workspace.',
      color: null,
      dueDate: null,
      rank: rankForAppend(null),
      version: 1,
      createdAt: at(60 * 24 * 3),
      updatedAt: at(120),
      createdBy: BEN.id,
    })
    ;

  /* -------------------------------- favourites -------------------------------- */

  for (const [userId, boardId] of [
    [ANA.id, BOARD_ID],
    [ANA.id, PRIVATE_BOARD_ID],
    [BEN.id, BOARD_ID],
  ] as const) {
    await db.insert(favorites)
      .values({ userId, boardId, createdAt: at(60) })
      .onConflictDoNothing()
      ;
  }

  /* ------------------------------ invites + share ------------------------------ */

  await db.insert(invites)
    .values({
      id: 'inv_link_demo',
      workspaceId: TEAM_WORKSPACE_ID,
      email: null,
      role: 'editor',
      token: INVITE_LINK_TOKEN,
      expiresAt: new Date(now.getTime() + 14 * 86_400_000).toISOString(),
      maxUses: 10,
      usedCount: 0,
      status: 'active',
      createdBy: ANA.id,
      createdAt: at(60 * 24),
    })
    .onConflictDoNothing()
    ;

  await db.insert(invites)
    .values({
      id: 'inv_email_demo',
      workspaceId: TEAM_WORKSPACE_ID,
      email: 'newhire@example.com',
      role: 'commenter',
      token: PENDING_INVITE_TOKEN,
      expiresAt: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
      maxUses: 1,
      usedCount: 0,
      status: 'active',
      createdBy: ANA.id,
      createdAt: at(60 * 12),
    })
    .onConflictDoNothing()
    ;

  await db.insert(boardShares)
    .values({
      boardId: BOARD_ID,
      token: PUBLIC_TOKEN,
      expiresAt: null,
      revokedAt: null,
      createdBy: ANA.id,
      createdAt: at(60 * 2),
    })
    .onConflictDoNothing()
    ;

  /* --------------------------------- activity --------------------------------- */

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
    await db.insert(activity)
      .values({
        boardId: BOARD_ID,
        actorId: event.actorId,
        type: event.type,
        data: JSON.stringify(event.data),
        createdAt: at(event.minutesAgo),
      })
      ;
  }

  await closeDb(handle);

  console.log('Seeded the Pulseboard multi-tenant demo:');
  console.log(`  accounts: admin (global admin), ana (workspace owner), ben (editor) — password "${PASSWORD}"`);
  console.log(`  workspaces: 3 personal + “Acme Product” (${TEAM_WORKSPACE_ID})`);
  console.log(`  boards: “Pulseboard Demo”, “Hiring plan (private)”, “Ben’s ideas”`);
  console.log(`  invite link:  /invite/${INVITE_LINK_TOKEN}  (editor, 14 days, 10 uses)`);
  console.log(`  pending invite: newhire@example.com (commenter)`);
  console.log(`  public link:  /share/${PUBLIC_TOKEN}  → Pulseboard Demo`);
  console.log(`  favorites: ana → demo + private, ben → demo`);
  console.log(`  db: ${DATABASE_URL}`);
  console.log('Re-running is safe; set RESET=1 to rebuild the demo data.');
}

main().catch((error) => {
  console.error('Seed failed:', error);
  process.exitCode = 1;
});
