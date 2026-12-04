# Pulseboard

A realtime collaborative kanban board that runs entirely on your machine. Create boards,
drag cards between columns, edit in a drawer, comment, and watch a second browser tab
update instantly — no cloud services, no Docker, no API keys.

Phase 1 delivered the fullstack core: Fastify + SQLite API, React + Vite frontend, shared
zod schemas, WebSocket presence, and versioned cards that reject stale writes. Phase 2
adds the quality-of-life layer: assignees, labels, card accent colors, due dates,
checklists, Markdown, ranked search/filters, "is editing" presence, and optional live
cursors.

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

To try the Phase 2 features:

- **Search** — type in the filter bar (titles, descriptions, comments and checklist items
  are all searched, ranked by relevance). Combine it with the assignee, label and due
  selects, or sort by due date; active filters appear as removable chips.
- **Card metadata** — open a card and use *Details* to toggle assignees, labels, an
  accent color and a due date. Overdue/today/soon badges show on the card face.
- **Labels** — the tag button in the board header opens the label manager (create,
  recolor, rename, delete board-scoped labels).
- **Checklists & Markdown** — add subtasks with live progress; switch the description
  between Edit and Preview to render Markdown (comments are always rendered).
- **Presence** — with two accounts on the same board, opening a card shows "… is editing
  this card" in the other drawer plus a small marker on the card. The cursor button in
  the header toggles live cursors; each viewer gets a colored cursor with their name.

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
npm test               # builds shared, runs 62 vitest API/unit tests
npm run typecheck      # all three workspaces
```

---

## Features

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
  room, receive card/list/comment/activity/label events, and presence updates with
  display names. Presence is deduped per user (two tabs = one viewer).
- **Collaboration UI** — board picker, three-plus columns, unified drag-and-drop for
  cards and lists, card drawer (inline title, description with save/discard, comment
  thread, delete), presence avatar stack, live activity feed, connection status badge.
  Edits, moves, renames, reorders and deletes are optimistic with rollback; conflicts
  resync from the server's current card.
- **Assignees** — board members can be assigned from the drawer; avatar stacks show on
  cards; filter the board by assignee.
- **Labels** — board-scoped label definitions (`name` + palette color) managed from the
  board header. Cards can carry several; chips show on the card face; filter by label.
- **Card colors** — an optional accent from the same palette, shown as a left strip.
  Independent of labels (a card may have both).
- **Due dates** — optional date-only values with overdue / today / soon badges on cards
  and in the drawer, a board-wide due filter, and due-date sorting.
- **Checklists** — ordered subtasks per card: add, toggle, inline-rename, delete and
  drag-reorder. Each mutation broadcasts the updated card; cards show `done/total`.
- **Markdown** — descriptions and comments render bold, italic, inline code, code
  blocks, lists, blockquotes, headings and links. The description keeps a plain textarea
  for editing with an Edit/Preview toggle.
- **Search & filters** — server-side SQLite FTS5 search across titles, descriptions,
  comments and checklist items, combined with assignee/label/due filters and optional
  due-date sorting. The filter bar is debounced, shows match counts, removable chips and
  clears in one click.
- **Presence** — opening a card marks you as editing it; others see "Ana is editing this
  card" in the drawer and a small marker on the card. Optional live cursors show each
  viewer's pointer, colored and labeled, fading after a few idle seconds.
- **Seed** — fixed-ID demo workspace (`brd_demo`), 4 lists, 8 cards, comments, activity,
  plus labels, assignments, due dates, checklists and accents.

### Search and filter semantics

`GET /api/boards/:boardId/cards` accepts `q`, `assigneeId`, `labelId`, `due`
(`overdue` | `today` | `soon` | `none`), `sort` (`manual` | `due`) and `today`
(`YYYY-MM-DD`, the caller's calendar date). It returns `{ cardIds, total, today }` —
the client already holds full card bodies in the board response, so the filter endpoint
only returns an ordered id list.

- **Text search** is backed by an FTS5 virtual table (`card_search`) kept in sync with
  triggers on cards, comments and checklist items. Titles weigh most, then descriptions,
  checklist items and comments. The query is lowercased, split on non-alphanumerics, and
  up to 8 tokens are AND-joined as prefix matches (`"token"*`), so `onbo` finds
  "onboarding". Unicode61 tokenization ignores accents.
- **Ranking** — when `q` is present, matches are ordered by FTS `bm25` relevance; text
  and metadata filters intersect. Without `q`, cards keep their manual board order unless
  `sort=due`, which puts dated cards first (ascending) and undated cards last.
- **Due buckets** use the passed `today`: `overdue` < today, `today` = today, `soon` is
  the next 7 days (tomorrow through +7), `none` has no due date.
- The UI debounces typing by 250 ms, keeps the previous result while a new query is in
  flight, disables card dragging while filters are active, and shows per-column empty
  states.

### Markdown rendering and sanitization

Comments and previewed descriptions are parsed into a small AST by `packages/shared`
and rendered as React elements — **never** injected as HTML, so raw HTML in content is
displayed as text (or dropped) rather than executed. Supported blocks are paragraphs,
ordered/unordered lists, blockquotes, headings (levels 1–3) and fenced code; inline
supports bold, italic, inline code and links. Links are only emitted for absolute
`http`/`https` URLs, open in a new tab and carry `rel="noopener noreferrer"`;
relative, `javascript:` and other schemes render as plain text. Card tiles show a
stripped plain-text preview.

### Presence and live cursors

- Opening the drawer sends `presence.editing` with the card id; closing it (or
  disconnecting) clears it. The hub fans that out as `board.viewers` with an
  `editingCardId` per user, and cleans up on socket close.
- Live cursors are opt-in per tab (header cursor button). Pointer moves are normalized
  to 0–1 board coordinates, throttled to ~80 ms, and broadcast as `board.cursors`
  excluding the sender. The hub dedupes cursors per user, and the overlay fades a cursor
  after 4 seconds without movement. Cursors are not persisted.

### Realtime protocol (summary)

Client → server:

```jsonc
{ "type": "subscribe", "boardId": "..." }
{ "type": "unsubscribe" }
{ "type": "ping" }
{ "type": "presence.editing", "boardId": "...", "cardId": "..." | null }
{ "type": "presence.cursor", "boardId": "...", "x": 0.0, "y": 0.0 }
```

Server → client: `ready`, `board.viewers` (viewers include `editingCardId`, with optional
`joined`/`left`), `board.cursors`, `card.created`, `card.updated`, `card.moved`,
`card.deleted`, `list.created`, `list.updated`, `list.moved`, `list.deleted`,
`comment.created`, `activity.created`, `label.created`, `label.updated`,
`label.deleted`, `board.deleted`, `pong`, `error`. Sockets that fail
cookie auth are closed with code `4401`; malformed presence messages produce a
`bad_message` error without closing the socket.

---

## Repository layout

```
pulseboard/
├─ apps/
│  ├─ api/                 Fastify 5 API, SQLite via Drizzle + better-sqlite3
│  │  ├─ drizzle/          generated SQL migrations (committed)
│  │  ├─ src/
│  │  │  ├─ db/            schema, client (WAL + pragmas), migrate CLI
│  │  │  ├─ lib/           auth, sessions, ranks, presence, cards, search, activity, errors
│  │  │  ├─ realtime/      WebSocket route + in-memory hub/rooms (editing + cursors)
│  │  │  ├─ routes/        auth, boards, lists, cards, cardMeta, checklists
│  │  │  ├─ app.ts         buildApp(): plugins, errors, route scopes
│  │  │  ├─ index.ts       entrypoint (env-configured)
│  │  │  └─ seed.ts        idempotent demo seed
│  │  └─ tests/            vitest integration + unit tests
│  └─ web/                 Vite + React 19 + TS + Tailwind 4
│     └─ src/
│        ├─ components/    board, columns, card tile/meta, drawer, checklist, markdown,
│        │                 filters, label settings, live cursors, activity, avatars
│        ├─ context/       auth + toast providers
│        ├─ lib/           API client, cache helpers, formatting
│        ├─ pages/         login, boards, board
│        └─ realtime/      useBoardSocket (reconnect, ping, presence, cursors)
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
| GET | `/api/boards/:boardId/cards` | search + filter card ids (`q`, `assigneeId`, `labelId`, `due`, `sort`, `today`) |
| POST / DELETE | `/api/cards/:cardId/assignees`<br>`/api/cards/:cardId/assignees/:userId` | assign / unassign a member |
| PUT | `/api/cards/:cardId/labels` | replace a card's labels (`labelIds`) |
| POST | `/api/boards/:boardId/labels` | create a board label |
| PATCH / DELETE | `/api/labels/:labelId` | rename/recolor / delete a label |
| POST | `/api/cards/:cardId/checklist` | add a checklist item |
| PATCH / DELETE | `/api/cards/:cardId/checklist/:itemId` | toggle/rename / delete an item |
| POST | `/api/cards/:cardId/checklist/:itemId/move` | reorder an item (`prevItemId`, `nextItemId`) |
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
- **Search is prefix-based** — FTS5 matches whole-token prefixes only (no stemming, fuzzy
  matching or typo tolerance), and queries are capped at 8 tokens. Results are limited to
  the board being viewed.
- **Presence is ephemeral and per-process** — editing state and cursors live in memory
  and vanish when the API restarts; there is no "away" indicator. The drawer marks a
  card as being edited, not particular fields.
- **Attachments are not supported**; descriptions and comments are text + Markdown only.
- **Default dev session secret** and http (not https) cookies — fine for `localhost`,
  not for a public deployment.
- **UI verification** combines TypeScript, the production build, integration tests and
  manual headless-browser checks (search/filters, presence banner and card marker,
  cursor overlay, empty states). There is no committed end-to-end browser test suite, so
  drag-and-drop is exercised by the cache/rank tests and the running app rather than CI.

---

## Next ideas

- **Offline mutation queue** in IndexedDB with replay/merge on reconnect and pending
  badges on cards.
- **Analytics** — throughput per list, cycle time, activity heat map, WIP limits.
- Member invitations and owner-only destructive actions.
- Attachments, card templates, saved filter views.
- Postgres + Redis migration path for multi-instance deployments.
