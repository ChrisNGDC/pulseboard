# Phase 4 — Free-tier production deployment plan

| | |
| --- | --- |
| Status | Planning only — **no Phase 4 code, schema or migration changes have been made** |
| Date | 2026-12-08 |
| Code baseline | `7238ffa` (Phase 3) + `e63f0e1` (profile avatar colour fix) |
| Local baseline | 92 API integration tests + 2 web tests green, typecheck clean, production build clean |
| Target | One free web service (Render Free primary, Koyeb Free fallback) serving SPA + API + WebSocket on one origin, with Neon Free Postgres |
| Constraints | All work inside `D:\Qoder`; no global installs; no paid services; Docker not required for local development or tests |

---

## 0. Executive summary

Pulseboard currently runs as two processes (Vite dev server + Fastify) against a local SQLite file, with SQLite-specific search (FTS5) and synchronous Drizzle calls (`better-sqlite3`). Phase 4 collapses that into **one Node process on one origin**:

- Fastify serves `/api/*`, upgrades `/ws`, and serves the built React SPA from `apps/web/dist`.
- PostgreSQL on Neon Free replaces SQLite; Drizzle's `node-postgres` driver replaces `better-sqlite3`.
- Search moves from SQLite FTS5/`bm25` to Postgres `tsvector` + GIN, with title/description/comment/checklist weights, prefix matching and `unaccent`.
- Configuration is validated with zod at boot; migrations run behind a Postgres advisory lock; an optional env-driven admin bootstrap replaces the demo seed.
- Security hardening, health checks, structured logs, nightly logical backups and a smoke-test script complete the release.

The largest single risk is not Postgres itself but the **synchronous → asynchronous DB API conversion**: 187 source call sites use `.run()`, `.get()` or `.all()` and every one must be awaited and re-tested. Plan for this first, with TypeScript and the existing 92-test suite as the safety net.

Estimated engineering effort: **58–84 focused hours (~8–11 working days)**. Estimated user-only setup effort: **1.5–2 hours**.

---

## 1. Target architecture

```
                    HTTPS (one origin)
 Browser ─────────────────────────────────┐
   │  GET /            → SPA (apps/web/dist)│
   │  GET /api/...     → Fastify routes     │   Render Free (primary)
   │  WS  /ws          → Fastify WebSocket ─┘   or Koyeb Free (fallback)
   │                                             512 MB / 0.1 CPU
   │                                                  │
   │                                          Pooled TLS (pg, max 5)
   │                                                  │
   │                                          Neon Free Postgres
   │                                          1 GB, 100 CU-h/mo
   └──────────────────────────────────────────────────┘
```

| Path | Handler | Notes |
| --- | --- | --- |
| `/` and any non-API GET | Static SPA + `index.html` fallback | Deep links such as `/b/:id`, `/invite/:token`, `/share/:token` must return the SPA |
| `/api/*` | Fastify JSON routes | Unknown `/api/*` returns JSON 404, never `index.html` |
| `/ws` | `@fastify/websocket` upgrade | Cookie-authenticated; same origin as SPA |
| `/assets/*` | Hashed Vite assets | `Cache-Control: public, max-age=31536000, immutable` |
| `/api/health` | Liveness/readiness | `SELECT 1`; 503 when the database is unreachable |

**Why one origin:** the session cookie is host-only `SameSite=Lax`; serving SPA and API from the same host avoids CORS, keeps `Secure` cookies simple, and makes `wss://<host>/ws` work without extra configuration. It also matches the existing client, which derives the socket URL from `window.location.host`.

**Deployment shape:** a single instance. The realtime hub is an in-memory `Map<boardId, Set<WebSocket>>`, so horizontal scaling is explicitly out of scope (it would need shared pub/sub). Free tiers provide one instance anyway.

---

## 2. Baseline and key decisions

### 2.1 What exists today

- Monorepo: `packages/shared` (zod schemas, palette, API types), `apps/api` (Fastify 5, Drizzle + `better-sqlite3`, FTS5 triggers), `apps/web` (React 19, Vite 8, Tailwind 4, TanStack Query, dnd-kit).
- SQLite migrations `apps/api/drizzle/0000…0002` contain FTS5 virtual table `card_search` and seven triggers that re-index cards when cards, comments or checklist items change.
- `apps/api/src/db/client.ts` opens SQLite synchronously and auto-runs migrations; tests use `:memory:`.
- Search exists in two places: `apps/api/src/lib/search.ts` (board filters) and an inline FTS query in `apps/api/src/routes/search.ts` (global search).
- Static file serving does not exist; `apps/web/vite.config.ts` proxies `/api` and `/ws` to the API in development.
- Config today is six ad-hoc `process.env` reads (`DB_PATH`, `SESSION_SECRET`, `API_PORT`, `API_HOST`, `MIGRATIONS_DIR`, `API_URL`); the session secret has an insecure development fallback.
- Admin stats read SQLite page counts for “database size”, and two UI strings still say “SQLite”.

### 2.2 Decisions taken in this plan

| # | Decision | Rationale / trade-off |
| --- | --- | --- |
| D1 | Use `pg` (node-postgres) + `drizzle-orm/node-postgres` | Mature, works with Neon's pooled endpoint, no extra runtime abstraction. `postgres.js` is a viable alternative but adds no value here. |
| D2 | Keep all timestamps and date-only values as ISO-8601 **text** columns in Postgres | Preserves every existing query, seed value and JSON contract. All writes use `toISOString()`, so lexicographic comparison is correct. Trade-off: no native date arithmetic; acceptable, and can be normalized in a later phase. |
| D3 | Replace the SQLite migration history with a **fresh Postgres baseline** | There is no production data yet. The old migrations are SQLite-dialect and cannot be replayed. Move them to `apps/api/legacy/sqlite-drizzle/` for reference; new history starts at `0000`. |
| D4 | Search: `tsvector` column on `cards`, trigger-maintained, GIN-indexed; `simple` dictionary + `unaccent`; prefix `:*` queries; weights A (title), B (description), C (body/checklist) | Closest behavioural match to FTS5 + `bm25` with title weight 8. `pg_trgm` is **not** required for parity (FTS5 also does not match mid-word); it stays out of the MVP to avoid index bloat. |
| D5 | Serve the SPA from Fastify with an explicit non-API `GET /*` fallback | Avoids a second service and keeps the origin constraint. Static assets use long-lived hashes; `index.html` is `no-store`. |
| D6 | Validate config with zod; bootstrap the first admin from env | Fail fast instead of silently using a dev secret. No demo seed in production. |
| D7 | Tests run against a **real** Postgres: portable binaries under `D:\Qoder\tools\pgsql` locally; GitHub Actions service container in CI | FTS triggers, `unaccent`, booleans and locks cannot be faithfully tested with `pg-mem`. Docker is not required locally. |
| D8 | Sessions are not imported from SQLite | Forced re-login is safer and avoids carrying hashed tokens across a database boundary. Password hashes (scrypt) are compatible and are imported. |

---

## 3. Work breakdown

Effort is engineering time, excluding waiting for deploys.

| Phase | Scope | Estimate |
| --- | --- | --- |
| A | Postgres foundation: driver, schema, migrations, async conversion, importer, tests | 20–28 h |
| B | Search rework: `tsvector`, GIN, triggers, query builder, parity tests | 6–10 h |
| C | Config, boot sequence, admin bootstrap, seed guards | 4–6 h |
| D | Same-origin packaging: static SPA, Dockerfile, `render.yaml`, start command | 6–8 h |
| E | Security hardening: cookies, proxy, headers, origin checks, rate limits, WS limits | 8–12 h |
| F | Observability: health, logs, uptime, admin stats | 3–4 h |
| G | Backups, prune, rollback drill | 3–4 h |
| H | Docs, smoke script, staging verification, cutover | 8–12 h |
| | **Total** | **58–84 h** |

Phases A → B → C → D can be sequential; E/F/G can partly overlap after C. H starts once D is deployed to a staging URL.

### Phase A — Postgres foundation

**Goal:** the API runs against Postgres with identical behaviour and the full test suite green.

**Deliverables**

1. Dependencies: remove `better-sqlite3` and `@types/better-sqlite3` from runtime; add `pg` + `@types/pg`. Keep `better-sqlite3` nowhere — the import script uses Node's built-in `node:sqlite` (`DatabaseSync`) so no native module is needed.
2. `apps/api/src/db/client.ts` rewritten:
   - `createPool()` returns `{ db, pool }`; `DB = NodePgDatabase<typeof schema>`.
   - Pool options: `max` from `DB_POOL_MAX` (default 5), `connectionTimeoutMillis` 10 000, `idleTimeoutMillis` 30 000, `application_name=pulseboard`, TLS via the connection string (`sslmode=require`).
   - `migrateDb(pool)` helper with advisory-lock semantics (Phase C wiring).
3. `apps/api/src/db/schema.ts` converted from `sqliteTable` to `pgTable`:
   - `integer({ mode: 'boolean' })` → `boolean`.
   - All ISO timestamp/text columns stay `text`.
   - `text().primaryKey()`, `references()`, `uniqueIndex()` semantics preserved.
   - Add `searchVector` to `cards` as `customType<{ data: string }>` or leave it migration-only (see B).
4. **Async conversion** of all DB access:
   - 187 source call sites (`grep -rn "\.run()\|\.get()\|\.all()" apps/api/src`).
   - `.get()` → `const [row] = await qb.limit(1); row ?? null`.
   - `.all()` → `await qb`.
   - `.run()` → `await qb`.
   - `db.all<T>(sql\`…\`)` → `const { rows } = await db.execute<T>(sql\`…\`)`.
   - `resolveSession()` becomes `async`; `authenticate` and the WebSocket upgrade handler await it.
   - `sql<number>count(*)` returns `string` in Postgres → wrap with `Number(...)` (most call sites already do).
   - `app.decorate('sqlite')` and the `SQLite` type disappear.
5. Seed (`src/seed.ts`) rewritten with sequential `await`s; `SEED_DEMO` guard (refuses when `NODE_ENV=production` unless `ALLOW_DEMO_SEED=1`).
6. `apps/api/src/db/import-sqlite.ts`:
   - `--from <file> --dry-run|--truncate`; reads via `node:sqlite`, writes via `pg`.
   - FK order: users → workspaces → workspace_members → boards → board_members → lists → cards → labels → card_labels → card_assignees → comments → checklist_items → activity → invites → board_shares → favorites → app_settings. **Skip sessions.**
   - Batched inserts (500 rows), one transaction, count verification per table.
   - Rebuild all `search_vector` values once at the end (set-based `UPDATE`, not per-card triggers).
7. Test harness:
   - `apps/api/tests/helpers.ts` creates one **schema per test file** (`CREATE SCHEMA test_<hash>`), applies migrations into it, sets `search_path` via the connection `options`, and drops it on close. `pool: 'forks'` keeps files isolated.
   - `TEST_DATABASE_URL` required; a clear error tells the developer how to start portable Postgres.
8. Portable Postgres (local, inside `D:\Qoder`):
   - Download the Windows x64 binaries ZIP into `D:\Qoder\tools\pgsql` (no installer, no service, no PATH change).
   - `initdb -D D:\Qoder\pulseboard\.pgdata -U postgres -A trust`
   - `pg_ctl -D .pgdata -o "-p 55432" start`
   - `createdb -p 55432 -U postgres pulseboard_dev` and `pulseboard_test`.
   - Add `.pgdata/` to `.gitignore`; document start/stop in `DEPLOYMENT.md`.

**Acceptance criteria**

- `DATABASE_URL=postgres://postgres@127.0.0.1:55432/pulseboard_test npm test` — all existing API tests pass; the 2 web tests pass.
- `npm run typecheck` and `npm run build` clean.
- Importing `apps/api/data/pulseboard.db` produces equal row counts for every non-session table (`--dry-run` prints the report); the app boots and all seeded boards/cards render.
- No `better-sqlite3` import remains in `apps/api/src` or `apps/api/tests`.
- Re-running migrations on an up-to-date database is a no-op.

**Rollback inside development:** the original SQLite database is never modified; keep it until Phase H.

### Phase B — Search rework

**Goal:** feature parity with FTS5 search, including ranking, prefixes and diacritics.

**Deliverables**

1. Baseline migration additions:
   ```sql
   CREATE EXTENSION IF NOT EXISTS unaccent;
   ALTER TABLE cards ADD COLUMN search_vector tsvector;
   CREATE INDEX cards_search_vector_idx ON cards USING gin (search_vector);
   ```
2. `refresh_card_search(card_id)` SQL function and triggers:
   - `cards` AFTER INSERT/UPDATE OF title, description.
   - `comments` AFTER INSERT/UPDATE OF body/DELETE.
   - `checklist_items` AFTER INSERT/UPDATE OF title/DELETE.
   - Each trigger recomputes one card:
     `setweight(to_tsvector('simple', unaccent(title)), 'A') || setweight(… description …, 'B') || setweight(… aggregated comments …, 'C') || setweight(… aggregated checklist titles …, 'C')`.
   - Triggers, not generated columns, because `unaccent` is `STABLE` and because the vector aggregates child tables.
3. Query builder in `apps/api/src/lib/search.ts`:
   - Reuse the existing tokenizer (lowercase, split on non-letter/number/underscore, max 8 tokens, escape quotes).
   - Emit `token:*` joined with `&`, then `to_tsquery('simple', unaccent($1))`.
   - Filters (assignee, label, due) stay as Drizzle predicates; intersect with ranked IDs.
   - Rank with `ts_rank_cd(search_vector, query)`; weights `{D,C,B,A} = {0.1,0.2,0.4,1.0}` so title dominates, matching FTS `bm25(..., 8.0, 1.5, 1.0, 1.2)`.
   - Empty/blank query → no ranking, existing manual order.
4. Consolidate the duplicate global-search SQL in `apps/api/src/routes/search.ts` into the shared helper so board search and global search cannot diverge.
5. Index maintenance tests: edit title, add/edit/delete a comment, add/rename/delete a checklist item, move a card between boards → vector follows.

**Acceptance criteria**

- Golden corpus on seeded data:
  - `offl` → “Spike: offline queue” (prefix).
  - `envelope` → “Consolidate analytics events” (description/body).
  - `tone` → “Audit onboarding copy” (link text in description).
  - `presence` → “Realtime presence avatars” before lower-weight matches.
  - A synthetic title match ranks above the same word in a description.
  - A word only in a comment or checklist title is found.
  - `diseno` finds `Diseño` (unaccent, both in index and query).
  - Quotes, `&`, `|`, `!`, parentheses and 20+ word inputs do not error and are treated as literals.
  - Results never cross board boundaries; private boards stay invisible.
- `EXPLAIN (ANALYZE)` with `enable_seqscan=off` shows a Bitmap Index Scan on `cards_search_vector_idx`.
- No raw user string is interpolated into SQL; only parameterized `to_tsquery` input.

**Known parity limits (accepted):** FTS5 `bm25` and `ts_rank_cd` are different algorithms, so exact ordering of near-ties may change. Mid-word matching is absent in both. Trigram/typo tolerance is explicitly deferred.

### Phase C — Configuration, boot sequence, bootstrap

**Goal:** misconfiguration fails loudly; first deploy can create an admin without the demo seed.

**Deliverables**

1. `apps/api/src/config.ts` — zod schema, parsed once:
   - Production requirements: `DATABASE_URL`, `SESSION_SECRET` ≥ 32 chars, `PUBLIC_ORIGIN` (https).
   - Dev defaults: `DATABASE_URL` may be absent only when `NODE_ENV !== 'production'` **and** a fallback local URL is provided; otherwise exit 1 with a readable list of problems (never echo secret values).
   - Normalize `PORT ?? API_PORT ?? 3001`, `HOST ?? API_HOST ?? 127.0.0.1`.
   - Booleans from `'1'|'true'|'yes'`.
2. Boot sequence in `apps/api/src/index.ts`:
   1. Parse config.
   2. Create pool.
   3. If `RUN_MIGRATIONS` (default true in production), acquire `pg_advisory_lock(<constant>)` on a dedicated client with `SET lock_timeout = '60s'`, run Drizzle migrations, release and close that client. Waiters serialise; on timeout exit 1.
   4. Optional admin bootstrap (below).
   5. Build Fastify, register static/security, listen on `HOST:PORT`.
   6. Graceful shutdown: stop accepting, close WebSockets/hub, close pool, exit.
3. Admin bootstrap:
   - `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` (all three or none).
   - Only when **no user with role `admin`** exists. Creates one, `mustChangePassword=false`, logs one line without the password.
   - If the username exists but is not an admin, fail loudly instead of escalating.
   - Idempotent; remove the three env vars after the first successful login and redeploy.
4. Seed guard in `seed.ts`; `npm run seed` remains a developer command only.
5. `.env.example` documenting every variable; dev-only values, no real secrets.

**Acceptance criteria**

- `NODE_ENV=production` with missing `SESSION_SECRET` → process exits 1, message names the variable, no stack trace dump of secrets.
- Two API processes started simultaneously against an empty database both succeed; migrations run once; the second waits on the lock.
- First boot with bootstrap env creates exactly one admin; second boot adds nothing; bootstrap with a non-admin username conflict exits 1.
- `SEED_DEMO=1 NODE_ENV=production npm run seed` refuses to run.

### Phase D — Same-origin packaging

**Goal:** one process serves the built SPA, API and WebSocket; deployment is reproducible on Render and Koyeb.

**Deliverables**

1. Static serving in `apps/api/src/app.ts`:
   - Resolve the SPA directory in this order: `SPA_DIR`, `cwd/apps/web/dist`, `cwd/../web/dist`, `fileURLToPath(new URL('../../web/dist', import.meta.url))`. Fail at boot in production if `index.html` is missing.
   - Register `@fastify/static` with `root`, `prefix: '/'`, `wildcard: false`, `decorateReply: true`.
   - `GET /*` (registered after API/WS routes): reject `/api/*` and `/ws`; resolve the path inside the root only (no traversal); if the file exists, send it; otherwise send `index.html`. Assets get immutable caching; `index.html` gets `no-store`.
   - Keep the API's JSON 404 handler: `/api/*` unknown routes return `{ error: 'not_found' }`.
2. Root `start` script: `node apps/api/dist/index.js` (run from repo root). API `start` script remains for workspace-local runs.
3. `Dockerfile` (optional for Render, required for Koyeb):
   - `node:24-bookworm-slim`, `WORKDIR /app`, `ENV NODE_ENV=production`.
   - `COPY package*.json` + workspace manifests → `npm ci`; copy sources → `npm run build`; `npm prune --omit=dev`.
   - Copy/keep `apps/api/dist`, `apps/web/dist`, `packages/shared/dist`, `apps/api/drizzle`, `node_modules`.
   - `ENV MIGRATIONS_DIR=/app/apps/api/drizzle`, `ENV SPA_DIR=/app/apps/web/dist`.
   - `EXPOSE 10000`; `CMD ["node","apps/api/dist/index.js"]`.
   - Non-root `USER node`; `.dockerignore` excludes `.git`, `node_modules`, `data`, `.pgdata`, `*.db*`, logs.
   - Note: Docker is **not** required locally; Render can build the native Node project, Koyeb builds the image remotely.
4. `render.yaml` blueprint:
   - `type: web`, `runtime: node`, `plan: free`, `buildCommand: npm ci && npm run build`, `startCommand: npm start`, `healthCheckPath: /api/health`, `autoDeploy: true`.
   - `NODE_ENV=production`, `TRUST_PROXY=1`, `RUN_MIGRATIONS=1`; secrets marked `sync: false` (`DATABASE_URL`, `SESSION_SECRET`, `PUBLIC_ORIGIN`, bootstrap vars).
   - Region chosen next to Neon (e.g. Frankfurt or Oregon).
5. Update UI copy: `AdminPage.tsx` hint “SQLite file” → “Postgres database”; `LoginPage.tsx` “running entirely on your machine with SQLite” → deployment-neutral copy. Fix the existing mojibake `â€”` in that sentence while touching it (cosmetic, pre-existing).

**Acceptance criteria**

- From a clean checkout: `npm ci && npm run build`, then `NODE_ENV=production PORT=4000 DATABASE_URL=… SESSION_SECRET=… node apps/api/dist/index.js`:
  - `/` returns the SPA; `/b/anything` returns `index.html` with 200; `/assets/<hash>.js` returns hashed JS with immutable cache headers.
  - `/api/health` returns JSON; `/api/unknown` returns JSON 404 (not HTML).
  - `/ws` upgrades and authenticates with the session cookie.
- `docker build` (when Docker is available) produces an image that boots with the same env; not a release blocker if Docker is absent.
- `render.yaml` validates as a Blueprint and deploy logs show migrations acquiring the lock.

### Phase E — Security hardening

**Goal:** production-appropriate defaults without changing product behaviour.

**Deliverables**

1. Cookies:
   - `secure: COOKIE_SECURE ?? (NODE_ENV === 'production')`, `httpOnly: true`, `sameSite: 'lax'`, `path: '/'`, no `domain`.
   - `clearCookie` uses identical attributes.
   - Fastify `trustProxy: true` (or numeric hop count) behind Render/Koyeb so `req.protocol`, `req.ip` and secure cookies work.
2. Origin checks:
   - For mutating methods (`POST/PATCH/PUT/DELETE`) on `/api/*`, if `Origin` is present it must equal `PUBLIC_ORIGIN`; otherwise 403 `bad_origin`. Requests without `Origin` (curl, smoke unless it sets one) are allowed because SameSite=Lax + JSON content type already block classic CSRF.
   - WebSocket upgrade: validate `Origin` against `PUBLIC_ORIGIN` before accepting; reject with HTTP 403. Keep the existing 4401 for unauthenticated sockets.
3. Headers via `@fastify/helmet`:
   - CSP: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`.
     `style-src 'unsafe-inline'` is required because React sets inline `style` attributes (avatar colours, accents). Vite emits external CSS.
   - HSTS (production only), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, COOP/CORP same-origin.
4. Rate limits via `@fastify/rate-limit`:
   - Global: 300 requests/minute/IP (`RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW`).
   - Login: 10 per 10 minutes per IP; register: 5 per hour per IP; change-password: 5 per 15 minutes per user; invite preview and public board: 60/minute per IP.
   - Return `429` with `Retry-After`; log the event without credentials.
5. WebSocket limits:
   - `maxPayload` 16 KiB on the websocket plugin.
   - Per-socket token bucket (e.g. 40 messages / 10 s); excess closes with 4429 or is dropped with one error message.
   - Keep heartbeat pings; verify close/error cleanup clears timers (already present).
6. Input hygiene: keep zod validation; ensure WS message fields are bounded (cursor is 0–1, cardId ≤ 100 chars — already enforced); add a boardId length cap.
7. Secrets: never log `cookie`, `authorization`, `SESSION_SECRET`, `DATABASE_URL`; pino `redact` list; error handler already avoids internals.

**Acceptance criteria**

- Production-mode cookie header: `pb_session=…; Path=/; HttpOnly; Secure; SameSite=Lax`; logout clears it with the same flags.
- `curl -X POST` with `Origin: https://evil.example` → 403; with the real origin → succeeds.
- WS handshake with a bad `Origin` is rejected; same-origin succeeds; unauthenticated close code is 4401.
- 11 failed logins → 429 with `Retry-After`; a valid login still works after the window.
- Response headers include CSP, HSTS (prod), nosniff, frame deny, referrer policy; no `Server`/`X-Powered-By` leakage.
- Mobile Safari and Chrome load the SPA with no CSP violations in the console (manual check).

### Phase F — Observability

**Goal:** know whether the service and database are healthy on free infrastructure.

**Deliverables**

1. `/api/health`:
   - `SELECT 1` through the pool with a 2 s `statement_timeout`; return `{ ok, version, uptimeSeconds, db: 'up' }`, or 503 `{ ok: false, db: 'down' }`.
   - Keep it unauthenticated and cheap; Render health check path points here.
2. Logging:
   - Pino JSON to stdout (Render collects it); `LOG_LEVEL` default `info`.
   - Request IDs enabled (`genReqId`); log request id, method, path, status, duration, user id when present (never the cookie).
   - Startup lines: config summary with secrets redacted, migration result, listen address, SPA directory found.
   - Auth events at `warn`: failed login, rate limit hit, forbidden origin, WS auth failure.
3. Admin stats:
   - Replace SQLite page counts with `SELECT pg_database_size(current_database())` (wrap in try/catch → 0 on permission error).
   - Keep user/workspace/board/card counts; update the UI hint.
4. Uptime:
   - Free external monitor (e.g. UptimeRobot) on `https://<host>/api/health` with keyword `"ok":true`, alert to the owner's email.
   - **Budget caution:** a 5-minute monitor keeps the Render free instance awake almost all month (750 instance-hours vs ~744 hours in a month). Recommended: 15–30 minute checks and accept cold starts, or a monitor that runs only during expected usage hours. Do not add aggressive keep-alive pings without accepting the 750-hour budget.
5. Optional: log slow queries (>250 ms) at `warn` with the route only, no parameters.

**Acceptance criteria**

- Health returns 200 with `db: 'up'`; pointing `DATABASE_URL` at a stopped database returns 503 within ~2 s and the process stays up.
- Logs are valid JSON lines, include request ids, and contain no cookie or secret values (grep the output).
- Admin dashboard shows a plausible Postgres size and all existing counts.
- The monitor alerts on a forced 503 and recovers.

### Phase G — Backups, retention, rollback drill

**Goal:** recover from bad data or a bad migration on free tiers.

**Deliverables**

1. Neon branch before each production deploy:
   - Create a branch (console or `neonctl`) named `pre-<date>-<sha>`.
   - Free limits: 10 branches per project; keep 2–3 and delete older ones. Branch writes count toward the 1 GB project storage.
2. Nightly logical backup:
   - GitHub Actions workflow (free minutes) with `postgresql-client`: `pg_dump --format=custom --no-owner --no-privileges "$DIRECT_DATABASE_URL"`.
   - Upload as an artifact with 7–14 day retention; never commit dumps. A SQLite file or dump is not stored in the repo.
   - Add a documented restore command into a scratch Neon branch/database.
3. Retention/prune:
   - Expired sessions are cleaned opportunistically on login today; add a startup prune and/or a `db:prune` script (expired sessions, activity older than 90 days) runnable from the backup workflow.
   - Monitor database size against the 1 GB cap in the admin dashboard.
4. Restore drill (must be executed once before launch):
   - Restore the latest dump into a scratch database; boot the app against it; run smoke; confirm login, boards, search, WS.
   - PITR: verify the Neon 6-hour history window by creating a test row, restoring a branch to an earlier timestamp, and confirming the row disappears.
5. Rollback procedures documented in `DEPLOYMENT.md` (see §8).

**Acceptance criteria**

- A dump is produced and restored successfully into a scratch database; the app boots and smoke passes against it.
- A pre-deploy branch can be restored and reconnected in under 15 minutes.
- Prune reduces expired sessions to zero; database size is visible in admin.
- The backup workflow fails loudly (non-zero exit, alert) when the database is unreachable.

### Phase H — Docs, smoke script, staging verification, cutover

**Deliverables**

1. `DEPLOYMENT.md`:
   - Architecture, env table, Render/Koyeb steps, Neon setup, migrations, bootstrap, backups, rollback, troubleshooting (cold starts, 503s, cookie loops, WS disconnects).
2. `README.md` updated: Postgres prerequisites, local portable-Postgres setup, commands, no more “SQLite/FTS5” claims, env table.
3. `scripts/smoke.mjs` (Node 22+, only `ws` as a dependency):
   - `--base`, `--user`, `--password`, `--timeout`; refuses non-HTTPS unless `--allow-http`.
   - Checks: health → login cookie flags → `/api/me` → create board → create list → create card → move card → rename card → search finds it → comment → WS connect/subscribe/ping → presence viewers includes self → public share create → unauthenticated public read → revoke share → delete board. Cleans up its own board; exits non-zero on any failure with a compact pass/fail table.
   - No demo account assumptions; a dedicated smoke user is recommended.
4. Staging pass on the deployed URL: full smoke + manual login as admin, board drag, filters, invite, public share, profile, admin dashboard.
5. Cutover checklist executed and signed off.

**Acceptance criteria**

- `node scripts/smoke.mjs --base https://<staging>` exits 0 and leaves no smoke board behind.
- Manual staging pass matches the Phase 3 regression table (see §7.3) with only expected infrastructure differences (cold start latency).
- All docs commands work from a clean environment inside `D:\Qoder`.

---

## 4. Environment variables

`PORT`/`HOST` are the preferred production names; the old `API_PORT`/`API_HOST` remain as aliases during the transition. Only variables marked “required” must fail boot.

| Variable | Required | Example | Purpose / notes |
| --- | --- | --- | --- |
| `NODE_ENV` | prod | `production` | Enables secure cookies, HSTS, strict config, seed refusal. |
| `PORT` | platform | `10000` | Render/Koyeb inject it. Fallback `API_PORT`, then `3001`. |
| `HOST` | prod | `0.0.0.0` | Must bind all interfaces on Render/Koyeb. Dev default `127.0.0.1`. |
| `DATABASE_URL` | prod | `postgresql://user:pass@ep-xxx-pooler.eu-central-1.aws.neon.tech/pulseboard?sslmode=require` | **Pooled** Neon endpoint for the app. |
| `DIRECT_DATABASE_URL` | recommended | same host without `-pooler` | Migrations/advisory lock and `pg_dump`. Falls back to `DATABASE_URL`. |
| `SESSION_SECRET` | prod | 32+ random chars | HMAC key for session cookies. Changing it logs everyone out. Generate locally: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`. |
| `PUBLIC_ORIGIN` | prod | `https://pulseboard-demo.onrender.com` | Exact scheme+host (no trailing slash). Used for Origin checks and WebSocket validation. |
| `COOKIE_SECURE` | no | `true` | Defaults to `NODE_ENV === 'production'`. Set `false` only for local production-mode tests over HTTP. |
| `TRUST_PROXY` | prod | `1` | Fastify `trustProxy`; required for correct `req.ip`/protocol behind the platform proxy. |
| `RUN_MIGRATIONS` | no | `1` | Default true in production; set `0` to run migrations out-of-band. |
| `DB_POOL_MAX` | no | `5` | Keep small on free compute. Neon's pooler multiplexes. |
| `DB_CONNECT_TIMEOUT_MS` | no | `10000` | Fail fast on cold/unreachable database. |
| `DB_STATEMENT_TIMEOUT_MS` | no | `15000` | Applied per connection; health uses a shorter local timeout. |
| `LOG_LEVEL` | no | `info` | `debug` only temporarily; free logs are limited. |
| `SPA_DIR` | no | `/app/apps/web/dist` | Overrides static directory resolution. |
| `MIGRATIONS_DIR` | no | `/app/apps/api/drizzle` | Needed in the Docker image. |
| `BOOTSTRAP_ADMIN_USERNAME` | first boot | `owner` | All three bootstrap vars or none. Remove after first login. |
| `BOOTSTRAP_ADMIN_EMAIL` | first boot | `owner@example.com` | Stored as the admin email. |
| `BOOTSTRAP_ADMIN_PASSWORD` | first boot | long random value | Never logged; force a change after login is recommended. |
| `RATE_LIMIT_MAX` | no | `300` | Global requests per window per IP. |
| `RATE_LIMIT_WINDOW` | no | `1 minute` | Global window. |
| `TEST_DATABASE_URL` | tests | `postgres://postgres@127.0.0.1:55432/pulseboard_test` | Test harness only; never set in production. |
| `SEED_DEMO` / `ALLOW_DEMO_SEED` | dev only | `1` | Local demo data; refused in production unless explicitly allowed. |
| `API_URL` | dev only | `http://127.0.0.1:3001` | Vite proxy target; not read by the API. |

Removed after the switch: `DB_PATH` as a runtime database selector. The importer takes `--from <sqlite file>` explicitly.

---

## 5. File-by-file change map

### 5.1 Root and deployment

| Path | Action | Change |
| --- | --- | --- |
| `package.json` | modify | Add root `start`; update test/build scripts; add `smoke`; keep `engines.node >=22.12`. |
| `package-lock.json` | regenerate | New packages: `pg`, `@types/pg`, `@fastify/static`, `@fastify/helmet`, `@fastify/rate-limit`. Removed: `better-sqlite3`, `@types/better-sqlite3`. |
| `.env.example` | new | Every variable from §4 with safe placeholders. |
| `.gitignore` | modify | `.pgdata/`, `*.db-wal`, `*.db-shm`, `backups/`, `.env`. |
| `Dockerfile` | new | Multi-stage production image; non-root; migrations and SPA paths baked in. |
| `.dockerignore` | new | Exclude VCS, data, databases, logs, `.pgdata`. |
| `render.yaml` | new | Free web service blueprint, health check, secrets `sync: false`. |
| `scripts/smoke.mjs` | new | End-to-end smoke against a deployed origin. |
| `.github/workflows/backup.yml` | new (optional) | Nightly `pg_dump` artifact. |
| `.github/workflows/ci.yml` | new (optional) | Postgres service container, `npm ci`, typecheck, test, build. |
| `DEPLOYMENT.md` | new | Operator runbook. |
| `README.md` | modify | Remove SQLite/FTS5 instructions; add Postgres local setup and env table. |
| `docs/PHASE4_DEPLOYMENT_PLAN.md` | this file | Plan. |

### 5.2 API

| Path | Action | Change |
| --- | --- | --- |
| `apps/api/package.json` | modify | Swap DB dependencies; add static/helmet/rate-limit; scripts `db:migrate`, `db:import-sqlite`, `db:prune`. |
| `apps/api/drizzle.config.ts` | modify | `dialect: 'postgresql'`, PG credentials from `DIRECT_DATABASE_URL`, out `./drizzle`. |
| `apps/api/drizzle/` | replace | New Postgres baseline `0000_*` (tables, indexes, FTS function/triggers, GIN). |
| `apps/api/legacy/sqlite-drizzle/` | move | Old `0000…0002` SQLite migrations, kept for reference only. |
| `apps/api/src/config.ts` | new | zod env parsing, defaults, production checks, redacted summary. |
| `apps/api/src/db/client.ts` | rewrite | `pg.Pool`, Drizzle node-postgres, `createPool`, `closePool`, migration helper; no SQLite. |
| `apps/api/src/db/schema.ts` | rewrite | `pgTable`, boolean columns, unchanged text IDs/timestamps, indexes. |
| `apps/api/src/db/migrate-cli.ts` | rewrite | PG migrations with advisory lock; readable errors. |
| `apps/api/src/db/import-sqlite.ts` | new | One-way SQLite→Postgres import with counts and search rebuild. |
| `apps/api/src/db/prune.ts` | new (optional) | Expired sessions and old activity cleanup. |
| `apps/api/src/app.ts` | modify | Accept config/pool; static SPA; helmet; rate limit; origin hook; PG health; JSON 404; remove `sqlite` decoration. |
| `apps/api/src/index.ts` | modify | Config → pool → locked migrations → bootstrap admin → listen; graceful shutdown of hub + pool. |
| `apps/api/src/types.ts` | modify | Remove `sqlite` from Fastify decorations; add config if needed. |
| `apps/api/src/seed.ts` | rewrite | Async PG inserts; production guard; reset only with explicit path. |
| `apps/api/src/lib/search.ts` | rewrite | Postgres tokenizer→`tsquery`, rank, filters; shared helper for both search routes. |
| `apps/api/src/lib/session.ts` | modify | `async` DB calls; cookie signing unchanged. |
| `apps/api/src/lib/guard.ts` | modify | `await resolveSession`; `await` last-seen update. |
| `apps/api/src/lib/accounts.ts` | modify | Async upserts/queries; keep `excluded.role` (valid in PG). |
| `apps/api/src/lib/boards.ts`, `cards.ts`, `activity.ts`, `permissions.ts`, `settings.ts` | modify | Async conversion; boolean predicates; `Number()` around counts where returned to clients. |
| `apps/api/src/routes/*.ts` (auth, admin, boards, cards, cardMeta, checklists, lists, profile, search, shares, workspaces) | modify | Await every query; admin stats use `pg_database_size`; search uses shared helper. |
| `apps/api/src/realtime/ws.ts` | modify | Async session resolution; Origin validation; payload/rate limits; boardId length cap. |
| `apps/api/src/realtime/hub.ts` | modify (small) | Any async touchpoints; keep in-memory single-instance semantics documented. |
| `apps/api/tests/helpers.ts` | rewrite | Per-file schema, migrations, `search_path`, cleanup. |
| `apps/api/tests/*.test.ts` | modify | Async-compatible; remove SQLite assumptions. |
| `apps/api/tests/search-pg.test.ts` | new | Golden corpus, weighting, unaccent, triggers, index plan. |
| `apps/api/tests/config.test.ts` | new | Missing/invalid env, production defaults. |
| `apps/api/tests/security.test.ts` | new | Cookie flags, origin rejection, headers, rate limit, WS origin. |
| `apps/api/tests/import.test.ts` | new (optional) | Fixture SQLite → PG count parity. |
| `apps/api/vitest.config.ts` | modify | Sequential DB setup per file; longer hook timeout for schema creation. |

### 5.3 Web

| Path | Action | Change |
| --- | --- | --- |
| `apps/web/src/pages/AdminPage.tsx` | modify | “SQLite file” → “Postgres database”. |
| `apps/web/src/pages/LoginPage.tsx` | modify | Deployment-neutral sentence; fix pre-existing `â€”` mojibake. |
| `apps/web/vite.config.ts` | unchanged | Dev proxy remains; production uses same-origin relative URLs. |
| `apps/web/src/**` | unchanged | No API contract changes; `useBoardSocket` already reconnects with backoff and resyncs on reconnect. |

### 5.4 Removals

- `better-sqlite3` runtime usage in `client.ts`, `seed.ts`, tests.
- SQLite FTS5 migration SQL and the inline FTS query in `routes/search.ts`.
- `sqlite` Fastify decoration and `SQLite` type export.
- SQLite page-count logic in admin stats.
- SQLite wording in `README.md`, login page, admin dashboard.

---

## 6. Risk register

| # | Risk | Likelihood / impact | Mitigation | Detection |
| --- | --- | --- | --- | --- |
| R1 | Sync→async conversion misses a call site or changes semantics | High / High | TypeScript errors guide every `.get/.all/.run`; convert library-first, then routes; run the full suite after each group; no unrelated refactors in the same commit | `tsc`, 92 tests, staging smoke |
| R2 | FTS ranking/prefix parity differs from FTS5 | Medium / Medium | Golden corpus; compare old SQLite results on the seed data before deleting it; accept only near-tie ordering changes; document | Search tests |
| R3 | Neon pooled connection + advisory locks/prepared statements | Medium / High | Migrations on `DIRECT_DATABASE_URL`; `pg_advisory_lock` on a dedicated client; pool max 5; no named prepared statements; `lock_timeout` | Two-process boot test; deploy logs |
| R4 | Neon cold resume exceeds connect timeout | Medium / Medium | `connectionTimeoutMillis` 10 s; health retries once on transient connect errors; keep-alive policy decision (see F) | Health 503 during cold start |
| R5 | Render free 750 h / spin-down budget | Medium / Medium | No aggressive pings by default; 15–30 min monitors; document cold-start UX | Render usage dashboard |
| R6 | Secure cookie loop behind proxy | Low / High | `TRUST_PROXY=1`, secure cookie, same-origin; test on staging with HTTPS; never set `COOKIE_SECURE=false` in prod | Login redirect loop; cookie flags |
| R7 | Static fallback shadows `/api` or `/ws` | Medium / High | Register `GET /*` last; explicit `/api`, `/ws` guards; JSON 404 preserved; deep-link tests | Route tests; curl checks |
| R8 | CSP breaks the SPA (inline styles, WS) | Medium / Medium | `style-src 'unsafe-inline'`, `connect-src ws: wss:`; manual console check on deploy | Browser console, smoke |
| R9 | Boolean/`count()` type differences (SQLite 0/1, PG strings) | High / Low | Convert schema to boolean; wrap counts in `Number()`; contract tests for API payloads | Existing tests + typecheck |
| R10 | Trigger-maintained search drifts or deadlocks | Low / Medium | Single-statement recompute per card; triggers only on relevant columns; test update/delete paths; rebuild script | Search tests; periodic rebuild |
| R11 | 1 GB database cap / activity growth | Low / Medium | Admin size stat; prune sessions/activity; backup monitoring; document upgrade | Neon console + admin |
| R12 | Free single instance drops WebSockets on deploy/spin-down | Certain / Low | Client already reconnects and resyncs; show connection badge; document | Manual observation |
| R13 | Migration failure during deploy leaves app down | Low / High | Advisory lock, `lock_timeout`, no destructive changes in the same release, pre-deploy Neon branch | Boot fails fast; Render health |
| R14 | Import corrupts relationships | Low / Medium | FK-ordered transaction, count parity, dry run, original SQLite untouched | Import report + app checks |
| R15 | Secrets leaked in logs | Low / High | Pino redaction, no env dumping, error handler sanitisation | Log grep in staging |
| R16 | Session cookie name change/logout of all users | Expected | Sessions not imported; communicate a one-time re-login | Not a defect |

---

## 7. Test strategy

### 7.1 Levels and commands

| Level | Tool | Command | Scope |
| --- | --- | --- | --- |
| Type/contract | TypeScript + shared zod | `npm run typecheck` | Async conversion, schemas, env |
| Integration | Vitest + real Postgres | `TEST_DATABASE_URL=… npm test` | All existing API tests + new search/config/security/import tests; 2 web tests |
| Build | tsc + tsup + Vite | `npm run build` | Production bundles, static assets |
| Production-mode local | Node + built assets + PG | `NODE_ENV=production PORT=4000 … node apps/api/dist/index.js` | Same-origin SPA, cookies, headers, WS |
| Deployed smoke | `scripts/smoke.mjs` | `node scripts/smoke.mjs --base https://…` | Real origin, TLS, proxy, pooled DB, cold start |
| Manual UI | Browser | Staging pass | Drag/move, filters, drawer, invites, public share, profile, admin |

### 7.2 New test focus

- Search golden corpus (§B acceptance) run against seeded data, including a synthetic card with `Diseño` and a comment-only term.
- Trigger maintenance: title edit, comment add/edit/delete, checklist add/rename/delete, card move between boards.
- Index usage with `enable_seqscan=off`.
- Config: production missing secrets, invalid URL, secret length, alias precedence (`PORT` vs `API_PORT`).
- Security: cookie flags, origin rejection, headers, rate-limit 429, WS origin, payload cap.
- Admin stats: counts and database size are numbers.
- Import: fixture SQLite → PG, per-table counts, relationships spot-checked.
- Static: deep link returns HTML, unknown API returns JSON, `/ws` still upgrades.

### 7.3 Regression table to reproduce on staging

Carry over the Phase 3 pass/fail table and re-run it against staging:

| Area | Checks |
| --- | --- |
| Auth | Login admin/ana/ben, logout, forced password change, change password, invalid creds |
| Boards | Home lists/favorites, create board, open board, rename, delete |
| Cards | Create, open drawer, edit title/description, move within/between lists, version conflict |
| Metadata | Labels create/attach, assignees, due date, accent colour, checklist add/toggle/delete |
| Search/filters | Board search, assignee/label/due filters, global search, private-board isolation |
| Presence | Multiple viewers, cursor/editing events, reconnect after restart |
| Invites | Email invite accept, link invite register/single-use, already-member message |
| Sharing | Public share create/read/revoke, share page read-only |
| Admin | Stats, user create/deactivate/reset, signup policy |
| Profile | 8 palette colours, save persists, duplicate email rejection, display name, password |
| Realtime | WS ping/pong, close code 4401 for unauthenticated, reconnect after spin-down |

---

## 8. Rollback plan

### 8.1 Application

- Render keeps deploy history: **Rollback** to the previous deploy. Koyeb: redeploy the previous image tag.
- Rollback is safe only while the schema is backward compatible (expand/contract rule below).
- Sessions survive an app rollback because the secret and session table are unchanged.

### 8.2 Database

- **Migration policy:** expand/contract. Each release adds nullable columns/tables and backfills; a later release removes old columns. Never drop or rename in the same release that stops writing the old shape.
- **Before each deploy:** create a Neon branch (`pre-<date>-<sha>`). Branch restore is the fastest rollback (seconds to minutes).
- **PITR:** Neon Free exposes a 6-hour history window. Restore the root branch to a timestamp before the bad write.
- **Bad data, schema compatible:** restore branch, keep the current app deploy, re-run smoke.
- **Bad schema:** restore branch **and** roll back the app to the matching deploy.
- **Total loss / region issue:** restore the latest `pg_dump` into a new Neon project, update `DATABASE_URL`, restart the service, smoke.
- After restoring, delete stale pre-deploy branches to stay within the 10-branch limit.

### 8.3 Import and seed

- Production starts empty; the SQLite importer is a development/migration aid. Keep the source SQLite file untouched until the deployment is verified.
- Demo seed is refused in production; rollback never needs seed data.

### 8.4 Communication

- Expected one-time effects: all users re-login (sessions not imported); WebSockets reconnect during deploys.
- Document an incident template: time, deploy id, symptom, health status, action (rollback app / restore branch), verification.

---

## 9. Manual user-only actions

These require accounts, ownership or secrets that cannot be created inside the repo.

| # | Action | Exact steps (summary) | Effort |
| --- | --- | --- | --- |
| 1 | Push the repository to GitHub | Create/push the repo if not already hosted; Render/Koyeb deploy from it. All local work stays in `D:\Qoder`. | 10 min |
| 2 | Create Neon project | Sign up at neon.com (no card). Create project `pulseboard`, region closest to the app host. Copy the **pooled** and **direct** connection strings; store them safely. | 10 min |
| 3 | Create Render service | Sign up with GitHub. New → Blueprint (uses `render.yaml`) or Web Service. Select repo, Free plan, health path `/api/health`. | 15 min |
| 4 | Set environment variables | Paste `DATABASE_URL` (pooled), `DIRECT_DATABASE_URL`, `SESSION_SECRET` (generate locally), `PUBLIC_ORIGIN` (the assigned `https://…onrender.com` URL), `TRUST_PROXY=1`, `RUN_MIGRATIONS=1`. | 10 min |
| 5 | First boot admin | Add `BOOTSTRAP_ADMIN_*`, deploy, log in as the admin, change the password, remove the three vars, redeploy. | 10 min |
| 6 | Verify | Open the site (accept cold start), run `scripts/smoke.mjs` with a smoke user, check `/api/health`, cookie flags in devtools, WS stays connected. | 10 min |
| 7 | Optional domain | Add a custom domain in Render (free TLS) and update `PUBLIC_ORIGIN`; redeploy. | 10 min |
| 8 | Koyeb fallback | Create account (a payment method may be required depending on current terms), deploy the Docker image, same env, region Frankfurt or Washington. Verify smoke. | 20 min |
| 9 | Uptime monitor | Create a free HTTP monitor on `/api/health` with keyword `"ok":true`; choose 15–30 min intervals to respect the 750-hour budget. | 5 min |
| 10 | Backups | Add `DIRECT_DATABASE_URL` as a GitHub Actions secret; enable the nightly dump workflow; run one restore drill. | 15 min |
| 11 | Decisions | Confirm admin username/email, Neon region, cold-start vs keep-alive policy, custom domain, whether staging is a separate Render service (free second instance shares the 750 h budget). | 10 min |
| | **Total** | | **~1.5–2 h** |

---

## 10. Free-tier limits, degradation and paid deltas

### 10.1 Free-tier limits (verify at signup; terms change)

| Provider | Limits relevant to Pulseboard |
| --- | --- |
| **Neon Free** | 100 projects per account, 10 branches per project, **1 GB storage per project**, 100 CU-hours compute per project/month, 5 GB egress/month, 6-hour instant restore (PITR), scale-to-zero after idle (roughly 5 minutes; resume adds latency). No credit card. |
| **Render Free** | 512 MB RAM, 0.1 CPU, **750 instance-hours per workspace/month** (one service can run ~all month), spin-down after 15 minutes without traffic, cold start ~30–60 s, free TLS and custom domains, WebSockets supported but closed on spin-down/restart. |
| **Koyeb Free** | One free service per organisation, 512 MB RAM / 0.1 vCPU, 2 GB disk, Frankfurt or Washington only, scale-to-zero after ~1 hour idle, cold start a few seconds; a payment method may be required depending on current terms. |

### 10.2 Behaviour under free-tier degradation

- **Cold start:** first request after idle takes 30–60 s (Render) or a few seconds (Koyeb). The browser shows the SPA only after the service wakes; API calls and WS retry. Health checks may briefly fail.
- **Database resume:** Neon suspends idle compute; the first query may take a few hundred ms to a few seconds. The app's 10 s connect timeout absorbs normal resumes; a 503 with retry is acceptable during provider incidents.
- **WebSocket disconnects:** spin-down, deploy or network blips close sockets. The client reconnects with backoff and refetches board state; presence is rebuilt from the server.
- **Storage cap:** 1 GB database. Activity, comments and sessions are the growth drivers; prune sessions and 90-day-old activity, and monitor size.
- **Compute cap:** 100 CU-hours at 0.25 CU ≈ 400 active hours/month; autosuspend keeps typical usage far below. Heavy always-on traffic plus keep-alive pings can exhaust it.
- **Single instance:** no HA, no zero-downtime deploys, no horizontal WebSocket scaling. A deploy is a short disconnect.
- **No background workers/cron:** backups run in GitHub Actions; pruning runs at startup or from an external job.
- **Egress:** 5 GB/month from Neon and the platform's bandwidth cap; hashed asset caching keeps repeat visits cheap.
- **Backup window:** 6 hours only on Neon Free; nightly dumps cover older recovery.

### 10.3 What a paid upgrade changes

| Upgrade | Effect |
| --- | --- |
| Render Starter (~$7/month) | Always-on instance (no spin-down/cold starts), slightly more CPU/RAM, smoother deploys. |
| Neon Launch (usage-based, ~$0.106/CU-hour + storage) | More compute, larger storage, longer history/PITR, no 1 GB project cap; better for real tenants. |
| Multiple instances (paid, either platform) | Requires a shared realtime bus (e.g. Redis pub/sub) and sticky/session-free design; **not** a configuration-only change. |
| Object storage (not needed now) | Only if attachments/avatars are added; current avatars are colours. |

A paid plan does **not** remove the need for the origin/cookie/security work, or for the single-instance realtime design without a pub/sub layer.

---

## 11. Cutover checklist

1. [ ] Freeze feature work; branch `phase4-deploy` off the regression baseline.
2. [ ] Portable Postgres running locally; migrations + importer verified; all tests green.
3. [ ] Production build and local production-mode run verified (SPA deep links, API 404, WS, cookies, headers).
4. [ ] Neon project created; pooled/direct strings stored; region documented.
5. [ ] Render blueprint deployed with secrets; health check green.
6. [ ] Migrations acquired the advisory lock exactly once; logs show the migration result.
7. [ ] Bootstrap admin created; password changed; bootstrap env removed; redeploy.
8. [ ] Cookie flags verified in the browser (`HttpOnly`, `Secure`, `SameSite=Lax`).
9. [ ] Origin rejection, rate limit and WS origin checked with curl/browser.
10. [ ] SPA smoke: login, board, drag, drawer, search, filters, presence, invite, public share, profile, admin.
11. [ ] `scripts/smoke.mjs` passes against the deployed URL and cleans up.
12. [ ] Pre-deploy Neon branch created; nightly backup workflow ran once; restore drill completed.
13. [ ] Uptime monitor configured; alert email confirmed.
14. [ ] `DEPLOYMENT.md` and `README.md` published; rollback steps reviewed.
15. [ ] Koyeb fallback image built and smoke-tested (or explicitly deferred).

---

## 12. Effort and sequencing summary

```
A Postgres foundation ──► B Search ──► C Config/bootstrap ──► D Packaging/static
                                                             │
                                              E Security ────┤
                                              F Observability┤
                                              G Backups ─────┤
                                                             ▼
                                              H Docs + smoke + staging + cutover
```

- A is the critical path; do not start E–G against SQLite because they touch the same boot/route code.
- B depends on A's schema and migration tooling.
- C must land before the first Render deploy (secure cookie and required secrets).
- E and F can be developed in parallel after C, but both need a staging deploy to verify proxy/TLS behaviour.
- G's restore drill needs the first deployed database; schedule it before opening the app to users.
- H is a gate, not a cleanup phase: no production cutover without the smoke script and the manual staging table.

**Definition of done for Phase 4**

- One free service serves SPA + API + WS on one HTTPS origin, backed by Neon Free.
- All tests, typecheck and build pass; production-mode local run verified.
- Search parity confirmed on the golden corpus; no cross-board leakage.
- Security acceptance items verified on staging.
- Health, logs, uptime and backups are operational; a restore drill has succeeded.
- `DEPLOYMENT.md`, `README.md`, env table and rollback plan are current.
- Known free-tier behaviour (cold starts, WS reconnects, 1 GB cap) is documented for users.

---

## 13. Open decisions (needed before implementation starts)

1. GitHub hosting/ownership for Render/Koyeb auto-deploy.
2. Neon region (match the app region to minimise latency).
3. Cold-start policy: accept spin-down or run a light monitor (affects the 750-hour budget).
4. Admin bootstrap identity (username/email) and whether to force a password change on first login.
5. Custom domain now or later (affects `PUBLIC_ORIGIN` and cookie/origin tests).
6. Whether a second free Render service is used for staging (shares the 750-hour budget) or staging is skipped after local production-mode verification.
7. Target RPO/RTO expectations given the 6-hour Neon PITR window and nightly dumps.

---

## References

- Neon Free plan limits and quotas: <https://neon.com/faqs/free-plan-limits-and-quotas>
- Neon pricing (free plan details): <https://neon.com/pricing>
- Neon history window / instant restore: <https://neon.com/docs/postgres/backup-restore/history-window>
- Neon point-in-time recovery FAQ: <https://neon.com/faqs/managed-postgres-providers-point-in-time-recovery>
- Render pricing (free instance limits): <https://render.com/pricing>
- Render free-tier limits overview: <https://devhunt.org/free-tier/render>
- Koyeb free tier overview: <https://www.srvrlss.io/provider/koyeb/>
- Koyeb scale-to-zero documentation: <https://www.koyeb.com/docs/run-and-scale/scale-to-zero>
