# Pulseboard

A realtime collaborative kanban board that runs on one process and one Postgres
database. Create boards, drag cards between columns, edit in a drawer, comment, and watch
a second browser tab update instantly — self-hosted with no cloud services or API keys,
locally or on a free Render + Neon stack.

Phase 1 delivered the fullstack core: Fastify API, React + Vite frontend, shared zod
schemas, WebSocket presence, and versioned cards that reject stale writes. Phase 2 added
assignees, labels, accent colors, due dates, checklists, Markdown, ranked search/filters,
"is editing" presence and live cursors. Phase 3 made it multi-tenant with workspaces,
private boards, invites, public links, favorites and a global admin dashboard. **Phase 4
moves persistence to Postgres** and packages the whole app for a single free web service:
one process serves the SPA, API and `/ws`, migrations run under an advisory lock, and
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) covers Neon + Render step by step.

---

## Quick start

Requirements: **Node.js ≥ 22.12**, npm and **PostgreSQL 16+**. The default URL is
`postgres://postgres@127.0.0.1:55432/pulseboard_dev`; see
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for starting a portable Postgres inside the
project, or point `DATABASE_URL` at any server.

```bash
cd D:\Qoder\pulseboard
npm install
createdb -p 55432 -U postgres pulseboard_dev   # once, if missing
npm run db:migrate     # apply migrations to DATABASE_URL
npm run seed           # demo workspaces + 3 accounts (re-run safe)
npm run dev            # API on :3001, Vite on :5173
```

Open <http://localhost:5173> and sign in with:

| Username | Password      | Role          | Display name |
| -------- | ------------- | ------------- | ------------ |
| `admin`  | `password123` | global admin  | Avery Admin  |
| `ana`    | `password123` | user          | Ana Torres   |
| `ben`    | `password123` | user          | Ben Okafor   |

`ana` owns the **Acme Product** workspace, `ben` is an editor in it, and the seed
includes a private board, a pending email invite, a reusable invite link, a public board
link, and per-user favorites. Sign in as `admin` to see the admin dashboard.

To see realtime collaboration, sign in as `ana` in one browser window and `ben` in
another (or a private window), open **Pulseboard Demo** in both, and move a card. Header
avatars show who is viewing, and every mutation appears in the activity feed.

To try the Phase 3 features:

- **Workspaces & roles** — the sidebar lists personal and shared workspaces. Open
  **Acme Product → Members** to invite by email, copy an invite link, change roles,
  remove members, transfer ownership or leave. Try the seeded link
  `/invite/demo-invite-link` (14-day, 10-use editor invite) in a logged-out window.
- **Private boards** — *Hiring plan (private)* is only visible to Ana (creator) and
  workspace owners/admins; Ben cannot see it in lists or search even though he edits the
  team.
- **Public links** — open a board's share dialog to create or revoke an unlisted
  read-only URL. The seeded demo board is at `/share/demo-public-link` (no sign-in
  needed).
- **Favorites & moving boards** — star a board to pin it; drag a board onto another
  workspace in the sidebar to move it, or onto another board to reorder.
- **Global search** — the header search covers every board you can access and deep-links
  to the matching card. Private, archived and inaccessible boards stay out of results.
- **Profile & forced password change** — `/profile` edits display name, email and avatar
  colour, and requires your current password to change it. Admin-created accounts must
  change their temporary password before the rest of the app unlocks.
- **Admin dashboard** — `/admin` (global admins only) shows system stats, a searchable
  user directory, account creation with temp passwords, activation/deactivation, password
  reset, content transfer/deletion, and the signup policy (`open`, `invite_only`,
  `closed`).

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
NODE_ENV=production PORT=4000 \
  DATABASE_URL=postgres://postgres@127.0.0.1:55432/pulseboard_dev \
  SESSION_SECRET=<32+ characters> PUBLIC_ORIGIN=http://127.0.0.1:4000 \
  npm start            # SPA + API + /ws on one origin
```

`npm start` runs `apps/api/dist/index.js`; it serves `apps/web/dist` (override with
`SPA_DIR`) and applies pending migrations when `RUN_MIGRATIONS=1`. In production,
`SESSION_SECRET`, `DATABASE_URL` and an https `PUBLIC_ORIGIN` are mandatory (loopback
http is allowed for local production-mode checks). Bootstrap the first admin with
`BOOTSTRAP_ADMIN_USERNAME/EMAIL/PASSWORD`, then remove those variables.

After the build, `SMOKE_USERNAME=... SMOKE_PASSWORD=... npm run smoke:prod` exercises
health, SPA delivery, login, board/list/card creation, search, a public link and the
WebSocket handshake against `SMOKE_BASE_URL` (default `http://127.0.0.1:4000`).

### Tests

```bash
npm test               # shared build + 92 API tests + 2 web tests
npm run typecheck      # all three workspaces
```

API tests create and drop a throwaway database per test file. Point
`TEST_DATABASE_URL` (or a `DATABASE_URL` whose database name ends in `_test`) at a
Postgres role that may `CREATE DATABASE`; the default is the portable instance below.

---

## Features

- **Auth** — register / login / logout / `GET /api/me`. Multiple local accounts.
  scrypt-hashed passwords, HMAC-signed **httpOnly** session cookie, sessions table
  (sha256 of the token, 30-day expiry). The first account on a fresh instance becomes
  the global admin.
- **Workspaces & roles** — personal workspace per account plus shared workspaces with
  `owner`, `admin`, `editor`, `commenter` and `viewer` roles. Every board belongs to a
  workspace; roles are enforced centrally on every endpoint.
- **Board visibility** — `workspace` boards are visible to all workspace members;
  `private` boards are visible only to the creator, the workspace owner and workspace
  admins, and are excluded from everyone else's home list and global search.
- **Invites** — invite existing accounts by email (instant join) or pending emails
  (auto-joined on registration). Reusable invite links carry a role, expiry (1–30 days)
  and max uses (1–100), with resend/revoke and a logged-out accept screen.
- **Public links** — per-board unlisted read-only token, optional expiry, revocable,
  works for private boards too, and is enforced server-side (no write endpoints).
- **Admin** — global admin dashboard with system stats, user directory (search, sort,
  active filter, pagination, last active, board counts), account lifecycle, temp-password
  reset, content transfer-or-delete, and signup modes.
- **Profiles** — display name, contact email, avatar colour (initials fall back to a
  deterministic gradient), password change requiring the current password, and
  `must_change_password` gating.
- **Favorites & archives** — per-user favorites sort first; archived boards and
  workspaces disappear from lists/search and reject writes until unarchived.
- **Boards** — create, list (access-scoped), rename, move/reorder across workspaces,
  delete. A board has members; deleting cascades lists, cards, comments and activity.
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
- **Search & filters** — server-side Postgres full-text search across titles,
  descriptions, comments and checklist items, combined with assignee/label/due filters
  and optional due-date sorting. The filter bar is debounced, shows match counts,
  removable chips and clears in one click.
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

- **Text search** is backed by a trigger-maintained `tsvector` column (`cards.search_vector`)
  and a GIN index kept in sync with cards, comments and checklist items. Titles weigh
  most (A), then descriptions (B), then checklist items and comments (C). The query is
  lowercased, `unaccent`ed, split on non-alphanumerics, and up to 8 tokens are AND-joined
  as prefix matches (`token:*`), so `onbo` finds "onboarding".
- **Ranking** — when `q` is present, matches are ordered by `ts_rank_cd` relevance; text
  and metadata filters intersect. Without `q`, cards keep their manual board order unless
  `sort=due`, which puts dated cards first (ascending) and undated cards last. Coverage
  density can order near-ties differently than the old FTS5 `bm25` scores.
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
│  ├─ api/                 Fastify 5 API, Postgres via Drizzle + node-postgres
│  │  ├─ drizzle/          generated SQL migrations (committed)
│  │  ├─ src/
│  │  │  ├─ db/            schema, pool/client, advisory-lock migrator, import + prune CLIs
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
- **Migrations at boot.** When `RUN_MIGRATIONS` is true (default in production) the API
  takes a Postgres advisory lock, applies Drizzle migrations and releases it. Multiple
  instances starting at once serialise instead of racing.
- **Search.** `cards.search_vector` is a trigger-maintained `tsvector` with weights A
  (title), B (description) and C (comments + checklist), queried with prefix `to_tsquery`
  and `unaccent`. `ts_rank_cd` ranks results (see the semantics section above).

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
| GET | `/api/workspaces` / POST | list my workspaces / create one |
| GET / PATCH | `/api/workspaces/:workspaceId` | workspace detail / edit or archive |
| GET | `/api/workspaces/:workspaceId/members` | member directory |
| PATCH / DELETE | `/api/workspaces/:workspaceId/members/:userId` | change role / remove member |
| POST | `/api/workspaces/:workspaceId/leave` / `.../transfer` | leave / transfer ownership |
| GET / POST | `/api/workspaces/:workspaceId/invites` | list / create invites |
| POST | `/api/invites/:inviteId/resend` · DELETE `/api/invites/:inviteId` | resend / revoke |
| GET | `/api/invites/:token/preview` | public invite preview (no auth) |
| POST | `/api/invites/:token/accept` | redeem an invite link |
| POST | `/api/boards/:boardId/move` | move to another workspace (`workspaceId`, neighbours) |
| PUT / DELETE | `/api/boards/:boardId/favorite` | pin / unpin |
| GET / POST / DELETE | `/api/boards/:boardId/share` | inspect / create / revoke a public link |
| GET | `/api/public/boards/:token` | public read-only board (no auth) |
| GET | `/api/search?q=&limit=` | global card search across accessible boards |
| PATCH | `/api/profile` | update display name, email, avatar colour |
| POST | `/api/auth/change-password` | change password (current required) |
| GET | `/api/admin/stats` / `/api/admin/users` | system stats / user directory |
| POST / PATCH / DELETE | `/api/admin/users[/:userId]` | create / edit / delete accounts |
| POST | `/api/admin/users/:userId/reset-password` | issue a temp password |
| GET / PATCH | `/api/admin/settings` | read / set signup mode |
| GET | `/api/health`, `/healthz` | liveness + database probe |

All board routes resolve access through one permission function: unknown boards → 404,
private boards the caller cannot see → 404 (no existence leak), workspace boards the
caller cannot see → 403, archived boards/workspaces → 404. Content edits require
`editor`+; comments require `commenter`+; board/workspace management requires the board
owner, workspace `admin`/`owner`, or a global admin.

### Roles at a glance

| Capability | viewer | commenter | editor | admin | owner |
| --- | --- | --- | --- | --- | --- |
| View workspace boards | ✓ | ✓ | ✓ | ✓ | ✓ |
| View private boards (as creator/owner/admin) | — | — | — | ✓ | ✓ |
| Comment / edit cards, lists, labels, checklists | — | comment | ✓ | ✓ | ✓ |
| Create boards in the workspace | — | — | ✓ | ✓ | ✓ |
| Manage board settings, move/delete, public links | — | — | — | ✓ | ✓ |
| Invite/remove members, change roles, archive workspace | — | — | — | ✓ | ✓ |
| Transfer ownership / delete workspace | — | — | — | — | ✓ |

Legacy Phase 1/2 `board_members` grants still work for workspace-visible boards (treated
as editor access) so migrated data keeps working; they never unlock a private board.

---

## Configuration

Every variable is documented in [`.env.example`](.env.example). Highlights:

| Variable | Default | Used by |
| --- | --- | --- |
| `PORT` / `API_PORT` | `3001` | API + SPA listen port |
| `HOST` / `API_HOST` | `127.0.0.1` (production: `0.0.0.0`) | bind address |
| `DATABASE_URL` | portable local `pulseboard_dev` | Postgres connection |
| `SESSION_SECRET` | dev fallback | cookie HMAC key — required (32+ chars) in production |
| `PUBLIC_ORIGIN` | unset | required in production; https origin used for origin checks |
| `RUN_MIGRATIONS` | `true` in production | apply migrations at boot |
| `TRUST_PROXY` | `false` | reverse-proxy hop count / boolean |
| `SPA_DIR` / `MIGRATIONS_DIR` | auto-resolved | override static root / migrations folder |
| `BOOTSTRAP_ADMIN_*` | unset | first-boot admin (all three or none) |

Advanced: `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`,
`LOG_LEVEL`, `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW`, `RATE_LIMIT_ENABLED`, `COOKIE_SECURE`,
`DIRECT_DATABASE_URL` (import/backup scripts). No `.env` file is required for development.

---

## Migrating a SQLite deployment (Phase 4)

Postgres supersedes SQLite. The baseline migration `0000_pg_baseline` creates every
table, foreign key, index and the `tsvector` search machinery. To move an existing
database:

```bash
npm run db:migrate                                  # target Postgres schema
npm run db:import -- --from apps/api/data/pulseboard.db --dry-run
npm run db:import -- --from apps/api/data/pulseboard.db --truncate
```

The importer keeps ids (so links and public tokens survive), converts booleans, skips
sessions (everyone signs in again) and rebuilds search vectors in one pass.
`npm run db:prune [-- --days 30]` removes expired sessions and old activity rows. Phase 3
data needs no special handling — its migration is folded into the Postgres baseline.

## Known limitations (Phase 4)

- **Single API process.** Rooms and presence live in memory; a second instance would not
  share broadcasts. Horizontal scaling needs Redis (or similar) pub/sub.
- **Invites are in-app only.** The API records invite links and pending email invites,
  but no email is sent; copy the link and share it yourself.
- **One public link per board.** Recreating a link rotates the token, invalidating the
  previous one. Links expose the whole readable board, including descriptions, comments
  and checklists, to anyone holding the URL.
- **No SSO, email verification or password recovery email.** Password resets are issued
  by an admin as a temporary password.
- **Free-tier trade-offs.** Rate limiting is in-memory per instance; Render free sleeps
  after ~15 idle minutes and Neon free storage is 1 GB. See `docs/DEPLOYMENT.md` for the
  backup/restore and cold-start notes.
- **No offline queue.** A dropped socket reconnects and refetches, but mutations made
  while offline are not queued.
- **Activity is capped** at 100 entries per request and not paginated beyond that.
- **Search is prefix-based** — Postgres full-text search matches whole-token prefixes
  only (no stemming, fuzzy matching or typo tolerance), and queries are capped at 8
  tokens. Board-level search stays within the board; global search uses the same index
  but filters by access, privacy, board archive and workspace archive.
- **Presence is ephemeral and per-process** — editing state and cursors live in memory
  and vanish when the API restarts; there is no "away" indicator. The drawer marks a
  card as being edited, not particular fields. Rate limiting is likewise in-memory.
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
- Email delivery for invites and password resets.
- Attachments, card templates, saved filter views.
- Redis pub/sub for multi-instance rooms, presence and rate limits.
