# Deploying Pulseboard (Phase 4)

Pulseboard is one Node process plus one Postgres database. The process serves the SPA,
the `/api` routes and the `/ws` WebSocket on a single origin. This guide covers the
supported free stack — **Render** (app) + **Neon** (Postgres) — plus a local portable
Postgres for development and a Docker path for other hosts.

Nothing here has been executed against your Neon/Render accounts; those steps are yours
to run. Everything below was verified locally in production mode on `127.0.0.1:4000`
with a local Postgres 17.6.

---

## 1. Environment variables

Copy [`.env.example`](../.env.example) for local runs. `.env` is git-ignored; never
commit real values.

### Required in production

| Variable | Example / how to get it | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables strict config checks, secure cookies, HSTS. |
| `DATABASE_URL` | `postgresql://USER:PASSWORD@ep-xxx.us-west-2.aws.neon.tech/neondb?sslmode=require` | **Use the direct (non-pooled) host** — see the advisory-lock note below. |
| `SESSION_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` | 32+ characters. Rotating it logs everyone out. |
| `PUBLIC_ORIGIN` | `https://pulseboard.onrender.com` | Must be https (http allowed only for localhost/127.0.0.1). Drives Origin checks and marks cookies `Secure`. |

### Recommended

| Variable | Value | Notes |
| --- | --- | --- |
| `TRUST_PROXY` | `1` | Render terminates TLS one hop in front of the app. |
| `RUN_MIGRATIONS` | `1` | Applies migrations at boot under a Postgres advisory lock (idempotent, safe on restarts). |
| `LOG_LEVEL` | `info` | `warn` quiets request logs. |
| `DB_POOL_MAX` | `5` | Small instance + Neon free tiers; raise only with evidence. |
| `PORT` | set by the platform | Render injects it; defaults to `3001` locally. |

### Optional

| Variable | Purpose |
| --- | --- |
| `DIRECT_DATABASE_URL` | Used only by `db:import`, `db:prune` and the backup workflow. Same direct URL as `DATABASE_URL` is fine. |
| `COOKIE_SECURE` | Defaults to `true` in production; set `false` only for loopback http smoke runs. |
| `HOST` | Defaults to `0.0.0.0` in production. |
| `SPA_DIR`, `MIGRATIONS_DIR` | Auto-resolved (`apps/web/dist`, `apps/api/drizzle`); the Dockerfile sets them explicitly. |
| `DB_CONNECT_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS` | `10000`, `15000`. |
| `RATE_LIMIT_MAX`, `RATE_LIMIT_WINDOW` | `300` per `1 minute` per IP globally; login/register/password routes have tighter per-route limits. |
| `RATE_LIMIT_ENABLED` | Defaults on. Tests set `0`. |
| `BOOTSTRAP_ADMIN_USERNAME`, `_EMAIL`, `_PASSWORD` | All three or none. Creates the first admin once; remove afterwards. |

> **Advisory-lock / connection pooling:** migrations take a *session-level*
> `pg_advisory_lock`. Neon's pooled (`-pooler`) endpoint uses PgBouncer transaction
> pooling, where a lock can be acquired on a server connection that is later handed to
> another client. Use Neon's **direct** host for `DATABASE_URL`. If you later need
> pooling, run migrations once with the direct URL (`DIRECT_DATABASE_URL=... npm run
> db:migrate`) and set `RUN_MIGRATIONS=0` before switching the app to the pooled URL.

---

## 2. Neon (database)

1. Sign in at <https://neon.tech> → **New Project**.
2. Name: `pulseboard`; Postgres version: **17**; region: **US West (Oregon)** to match the
   Render region. Create the project.
3. On **Connection Details**, choose the branch `main`, database `neondb`, role `neondb_owner`.
4. Copy **two** strings (toggle "Pooled connection" off/on):
   - **Direct**: `postgresql://neondb_owner:...@ep-xxxx.us-west-2.aws.neon.tech/neondb?sslmode=require`
   - **Pooled**: host contains `-pooler`.
5. Use the **direct** URL as `DATABASE_URL` (and `DIRECT_DATABASE_URL`).
6. Free-plan limits to expect: ~0.5 GB storage per branch (project-wide quota around
   1 GB), a few hours of restore history, and autosuspend when idle. Check the current
   plan page before relying on any number.

No manual schema step: the app creates tables and the `unaccent` extension during its
first boot when `RUN_MIGRATIONS=1`.

---

## 3. Render (application)

### Option A — Blueprint (uses `render.yaml`)

1. Sign in at <https://render.com> → **New** → **Blueprint**.
2. Connect the repo/branch that contains `render.yaml`; keep the service name
   `pulseboard` (the URL becomes `https://pulseboard.onrender.com` unless the name is
   taken).
3. Render reads the file and prompts for the `sync: false` values:
   - `DATABASE_URL` → Neon **direct** URL (with `?sslmode=require`)
   - `SESSION_SECRET` → the 64-hex string you generated
   - `PUBLIC_ORIGIN` → `https://<your-service>.onrender.com`
   - `BOOTSTRAP_ADMIN_USERNAME` / `_EMAIL` / `_PASSWORD` → your first admin
4. Apply. The build runs `npm ci --include=dev && npm run build` (dev dependencies are
   needed for tsup/vite even though `NODE_ENV=production`); the start command is
   `npm start`; health check is `/api/health`.
5. Watch the first deploy log for:
   - `Pulseboard configuration loaded` (database URL redacted)
   - `Bootstrapped administrator "..."` — appears once
   - `Pulseboard listening on http://0.0.0.0:<port>`
6. Open the URL, sign in, then **delete the three `BOOTSTRAP_ADMIN_*` variables** in
   Render → Environment. They are only read when no admin exists.

### Option B — Manual web service

1. **New** → **Web Service** → connect the repo.
2. Runtime Node, region Oregon, plan Free.
3. Build: `npm ci --include=dev && npm run build`; Start: `npm start`.
4. Add the same environment variables as above; set `TRUST_PROXY=1`,
   `RUN_MIGRATIONS=1`, `NODE_ENV=production`, `LOG_LEVEL=info`.
5. Health check path `/api/health`.

### First boot and cold starts

- First request after a deploy runs migrations (seconds on an empty DB).
- Render's free instance sleeps after ~15 minutes of inactivity; the next request pays a
  ~30–60 s cold start. Neon may also autosuspend. Uptime pings are optional; they keep
  the free quota busy, so decide deliberately.
- One process means one in-memory room hub and one in-memory rate limiter. Do not scale
  the service to multiple instances without Redis pub/sub (documented limitation).

---

## 4. Local development database (portable Postgres)

No global install. Binaries live at `D:\Qoder\_tools\pgsql\bin` (PostgreSQL 17.6), data
in `D:\Qoder\pulseboard\.pgdata`, port **55432**, trust auth (local only).

```bash
# one-time init
"/d/Qoder/_tools/pgsql/bin/initdb" -D "D:/Qoder/pulseboard/.pgdata" -U postgres -A trust -E UTF8

# start / stop
"/d/Qoder/_tools/pgsql/bin/pg_ctl" -D "D:/Qoder/pulseboard/.pgdata" \
  -l "D:/Qoder/pulseboard/.pgdata/server.log" -o "-p 55432" start
"/d/Qoder/_tools/pgsql/bin/pg_ctl" -D "D:/Qoder/pulseboard/.pgdata" stop

# databases
"/d/Qoder/_tools/pgsql/bin/createdb" -p 55432 -U postgres pulseboard_dev
"/d/Qoder/_tools/pgsql/bin/createdb" -p 55432 -U postgres pulseboard_test
```

`npm run db:migrate`, `npm run seed`, `npm run dev` and `npm test` use the dev/test
databases by default (`postgres://postgres@127.0.0.1:55432/...`). API tests create and
drop a throwaway `pb_test_<hex>` database per test file, so the role needs
`CREATE DATABASE`.

### Migrating a SQLite database

```bash
npm run db:migrate
npm run db:import -- --from apps/api/data/pulseboard.db --dry-run   # counts only
npm run db:import -- --from apps/api/data/pulseboard.db --truncate  # wipe + import
```

Ids (including share/invite tokens) are preserved, sessions are skipped, and search
vectors are rebuilt. `--truncate` is required when the target already has rows.

---

## 5. Production-mode verification (local)

```bash
npm ci
npm run build
NODE_ENV=production PORT=4000 HOST=127.0.0.1 \
  DATABASE_URL=postgres://postgres@127.0.0.1:55432/pulseboard_prodtest \
  SESSION_SECRET=local-prod-smoke-secret-0123456789abcdef \
  PUBLIC_ORIGIN=http://127.0.0.1:4000 \
  COOKIE_SECURE=false RUN_MIGRATIONS=1 \
  npm start
```

In another shell:

```bash
SMOKE_BASE_URL=http://127.0.0.1:4000 \
  SMOKE_USERNAME=admin SMOKE_PASSWORD='<the password>' \
  npm run smoke:prod
```

The smoke script checks `/healthz`, SPA HTML, login cookie, `/api/me`, board/list/card
creation, FTS search, a public share read and the WebSocket subscribe handshake, then
deletes what it created. It exits non-zero on failure.

Against the deployed service, run the same command with
`SMOKE_BASE_URL=https://<your-service>.onrender.com` and the admin credentials. Note that
`PUBLIC_ORIGIN` must match that host exactly or Origin checks reject writes.

---

## 6. Backups and restore

### Automated nightly dump

[`.github/workflows/backup.yml`](../.github/workflows/backup.yml) runs daily at 03:17 UTC
(and on demand) and uploads a custom-format dump as a 14-day artifact.

1. In GitHub → **Settings → Secrets and variables → Actions**, add
   `DIRECT_DATABASE_URL` = the Neon **direct** URL.
2. Run the workflow once manually (**Actions → database-backup → Run workflow**) and
   download the artifact to confirm it works.
3. Neon's own restore window (hours on free, days on paid) complements this; artifacts
   are your portable copy.

### Restore drill (verified locally)

```bash
"/d/Qoder/_tools/pgsql/bin/pg_dump" -Fc --no-owner --no-privileges \
  -d postgres://postgres@127.0.0.1:55432/pulseboard_prodtest -f backup.dump
"/d/Qoder/_tools/pgsql/bin/createdb" -p 55432 -U postgres pulseboard_restore
"/d/Qoder/_tools/pgsql/bin/pg_restore" --no-owner --no-privileges \
  -d postgres://postgres@127.0.0.1:55432/pulseboard_restore backup.dump
psql postgres://postgres@127.0.0.1:55432/pulseboard_restore -c "select count(*) from cards;"
```

For Neon, `pg_restore` into a fresh branch/database, point a staging copy of the app at
it, and run the smoke script. Do not restore over the live database.

### Point-in-time recovery

Neon keeps a history window per plan (free: hours). The console's **Restore** action
creates a new branch at a timestamp; treat it as a fork you inspect, then either move
traffic to it or dump/restore from it. This was **not** executed here — no external
account was used — so validate it on a throwaway branch before an incident.

### Housekeeping

`npm run db:prune` deletes expired sessions and (with `--days N`) activity older than N
days. The app already prunes expired sessions at boot.

---

## 7. Rollback

1. **Code:** Render → service → **Deploys** → pick the previous commit → **Redeploy**.
   Migrations are additive; older code keeps working on the newer schema.
2. **Config:** revert the changed environment variable and redeploy. Removing
   `BOOTSTRAP_ADMIN_*` is always safe.
3. **Data:** restore the last good dump into a new database, then switch `DATABASE_URL`
   and redeploy. Sessions are not in dumps; users sign in again.

---

## 8. Docker (alternative host)

`Dockerfile` builds a slim runtime image (SPA + API + migrations, non-root user,
port 10000):

```bash
docker build -t pulseboard .
docker run --rm -p 4000:10000 \
  -e NODE_ENV=production -e PORT=10000 \
  -e DATABASE_URL='postgresql://.../db?sslmode=require' \
  -e SESSION_SECRET='<32+ chars>' -e PUBLIC_ORIGIN='https://your-host' \
  -e RUN_MIGRATIONS=1 -e TRUST_PROXY=1 \
  pulseboard
```

Render does not need this file (it builds Node natively); it is for Koyeb, Fly.io,
Railway containers or a VPS.

---

## 9. Operations checklist

- [ ] Neon project created; **direct** URL copied; SSL required.
- [ ] Render service deployed with `NODE_ENV=production`, `TRUST_PROXY=1`,
      `RUN_MIGRATIONS=1`, matching `PUBLIC_ORIGIN`.
- [ ] First admin bootstrapped, then the three `BOOTSTRAP_ADMIN_*` vars removed.
- [ ] `npm run smoke:prod` green against the deployed URL.
- [ ] GitHub `DIRECT_DATABASE_URL` secret set; backup workflow run once.
- [ ] Restore drill performed on a throwaway branch/database.
- [ ] Cold-start behavior and free-tier quotas understood.
