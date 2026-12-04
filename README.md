# Pulseboard

A realtime collaborative kanban board that runs entirely on your machine. Create boards,
drag cards between columns, edit in a drawer, comment, and watch a second browser tab
update instantly — no cloud services, no Docker, no API keys.

Phase 1 is a complete single-user/local fullstack app: Fastify + SQLite API, React + Vite
frontend, shared zod schemas, WebSocket presence, and versioned cards that reject stale
writes.

---

## Quick start

Requirements: **Node.js ≥ 22.12** and npm. (Built and verified on Node 26.10 / npm 12.)

```bash
cd D:\Qoder\pulseboard
npm install
npm run db:migrate     # create apps/api/data/pulseboard.db
npm run seed           # demo workspace + 2 accounts (re-run safe)
npm run dev            # API on :3001, Vite on :5173
```

Open <http://localhost:5173> and sign in with:

| Username | Password      | Display name |
| -------- | ------------- | ------------ |
| `ana`    | `password123` | Ana Torres   |
| `ben`    | `password123` | Ben Okafor   |

To see realtime collaboration, sign in as `ana` in one browser window and `ben` in
another (or a private window), open **Pulseboard Demo** in both, and move a card. Header
avatars show who is viewing, and every mutation appears in the activity feed.

> `npm run seed` is idempotent — an existing demo board is left untouched.
> Use `RESET=1 npm run seed` (Git Bash) to wipe and rebuild the demo workspace.

### Production-style run

```bash
npm run build          # shared → api (tsup bundle) → web (vite build)
npm run start -w @pulseboard/api   # API on :3001
npm run preview -w @pulseboard/web # static build on :4173, proxying /api and /ws
```

### Tests

```bash
npm test               # builds shared, runs 31 vitest API/unit tests
npm run typecheck      # all three workspaces
```

---

## What's in Phase 1

- **Auth** — register / login / logout / `GET /api/me`. Multiple local accounts.
  scrypt-hashed passwords, HMAC-signed **httpOnly** session cookie, sessions table
  (sha256 of the token, 30-day expiry).
- **Boards** — create, list (membership-scoped), rename, delete. A board has members;
  deleting cascades lists, cards, comments and activity.
- **Lists** — create, rename, delete, reorder. Ordered with fractional base-62 string
  ranks, so inserting never rewrites siblings.
- **Cards** — create, edit (title/description), delete, move/reorder between lists.
  Every card carries a monotonic `version`; writes send `baseVersion`, and stale writes
  receive **409** with the current card for resync.
- **Realtime** — one cookie-authenticated WebSocket (`/ws`) per tab. Subscribe to a board
  room, receive card/list/comment/activity events, and presence updates with display
  names. Presence is deduped per user (two tabs = one viewer).
- **Collaboration UI** — board picker, three-plus columns, unified drag-and-drop for
  cards and lists, card drawer (inline title, description with save/discard, comment
  thread, delete), presence avatar stack, live activity feed, connection status badge.
  Edits, moves, renames, reorders and deletes are optimistic with rollback; conflicts
  resync from the server's current card.
- **Seed** — fixed-ID demo workspace (`brd_demo`), 4 lists, 8 cards, comments, activity.

### Realtime protocol (summary)

Client → server:

```jsonc
{ "type": "subscribe", "boardId": "..." }
{ "type": "unsubscribe" }
{ "type": "ping" }
```

Server → client: `ready`, `board.viewers` (with optional `joined`/`left`), `card.created`,
`card.updated`, `card.moved`, `card.deleted`, `list.created`, `list.updated`,
`list.moved`, `list.deleted`, `comment.created`, `activity.created`, `board.deleted`,
`pong`, `error`. Sockets that fail cookie auth are closed with code `4401`.

---

## Repository layout

```
pulseboard/
├─ apps/
│  ├─ api/                 Fastify 5 API, SQLite via Drizzle + better-sqlite3
│  │  ├─ drizzle/          generated SQL migrations (committed)
│  │  ├─ src/
│  │  │  ├─ db/            schema, client (WAL + pragmas), migrate CLI
│  │  │  ├─ lib/           auth, sessions, ranks, presence, boards, activity, errors
│  │  │  ├─ realtime/      WebSocket route + in-memory hub/rooms
│  │  │  ├─ routes/        auth, boards, lists, cards
│  │  │  ├─ app.ts         buildApp(): plugins, errors, route scopes
│  │  │  ├─ index.ts       entrypoint (env-configured)
│  │  │  └─ seed.ts        idempotent demo seed
│  │  └─ tests/            vitest integration + unit tests
│  └─ web/                 Vite + React 19 + TS + Tailwind 4
│     └─ src/
│        ├─ components/    board column, card tile, drawer, activity, avatars, modals
│        ├─ context/       auth + toast providers
│        ├─ lib/           API client, cache helpers, formatting
│        ├─ pages/         login, boards, board
│        └─ realtime/      useBoardSocket (reconnect, ping, presence)
├─ packages/shared/        zod schemas + shared TS types
└─ package.json            npm workspaces + root scripts
```

### Design notes

- **Ranks.** Display order is lexicographic order of a base-62 rank string. The client
  sends neighbour IDs (`prevCardId`/`nextCardId`), and the server computes the rank — so
  clients never invent ordering state.
- **Versions.** Card mutations are compare-and-set on `version`. A 409 body is
  `{ error: "conflict", message, current }`. The board cache ignores events older than
  the card it already holds.
- **Realtime hub.** In-memory rooms keyed by board ID, presence deduped by user ID with
  connection sets. Single process only (see limitations).
- **Optimistic UI.** TanStack Query cache is the source of truth. `lib/boardCache.ts`
  holds pure helpers for upsert/move/remove/patch; mutations snapshot and roll back on
  error, while WebSocket events apply idempotently.
- **Cookie strategy.** `pb_session` is httpOnly, SameSite=Lax, path `/`. The database
  stores only `sha256(token)`; the cookie is `<token>.<hmac>`.
- **Migrations at boot.** The API applies pending migrations on start (`runMigrations`).
  The CLI uses the same resolver, so `npm run db:migrate` and `npm run dev` agree.

---

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register` | create account + session cookie |
| POST | `/api/auth/login` | sign in |
| POST | `/api/auth/logout` | clear cookie, delete session |
| GET | `/api/me` | current user |
| GET / POST | `/api/boards` | list my boards / create board |
| GET / PATCH / DELETE | `/api/boards/:boardId` | board detail / rename / delete |
| GET | `/api/boards/:boardId/activity` | newest-first feed (`limit` 1–100) |
| POST | `/api/boards/:boardId/lists` | create list |
| PATCH / DELETE | `/api/lists/:listId` | rename / delete list |
| POST | `/api/lists/:listId/reorder` | move list (`prevListId`, `nextListId`) |
| POST | `/api/lists/:listId/cards` | create card |
| GET / PATCH / DELETE | `/api/cards/:cardId` | card detail / update / delete |
| POST | `/api/cards/:cardId/move` | move (`toListId`, neighbours, `baseVersion`) |
| GET / POST | `/api/cards/:cardId/comments` | list / add comments |
| GET | `/api/health` | liveness |

All board routes require membership (404 for unknown boards, 403 for non-members).

---

## Configuration

| Variable | Default | Used by |
| --- | --- | --- |
| `API_PORT` | `3001` | API listen port |
| `API_HOST` | `127.0.0.1` | API bind address |
| `DB_PATH` | `<api cwd>/data/pulseboard.db` | SQLite file |
| `SESSION_SECRET` | insecure dev fallback | cookie HMAC key — **set this for anything beyond local dev** |
| `MIGRATIONS_DIR` | auto-resolved | override migrations folder |
| `API_URL` | `http://127.0.0.1:3001` | Vite dev/preview proxy target |

No `.env` file is required; the defaults are intentionally local-only.

---

## Known limitations (Phase 1)

- **Single API process.** Rooms and presence live in memory; a second instance would not
  share broadcasts. Horizontal scaling needs Redis (or similar) pub/sub.
- **No member management UI.** Members are created by the seed or directly in
  `board_members`; there is no invite/leave flow yet. Board rename/delete are open to all
  members (no owner-only enforcement).
- **No offline queue.** A dropped socket reconnects and refetches, but mutations made
  while offline are not queued.
- **Activity is capped** at 100 entries per request and not paginated beyond that.
- **Plain-text descriptions/comments** (no Markdown rendering, attachments, labels, due
  dates, assignees, or search).
- **Default dev session secret** and http (not https) cookies — fine for `localhost`,
  not for a public deployment.
- **UI verification** was structural in this environment: TypeScript, production build,
  API smoke tests through the Vite proxy, and a live WebSocket round-trip were verified;
  drag-and-drop is exercised by the cache/rank tests and the running dev app, not by an
  automated browser test suite.

---

## Phase 2 ideas

- Live presence **cursors** (pointer position per viewer, throttled over the socket) and
  an "editing now" indicator on the card being typed in.
- **Offline mutation queue** in IndexedDB with replay/merge on reconnect and pending
  badges on cards.
- **Analytics** — throughput per list, cycle time, activity heat map, WIP limits.
- Member invitations and owner-only destructive actions.
- Markdown descriptions, labels, assignees, due dates, filters/search.
- Postgres + Redis migration path for multi-instance deployments.
