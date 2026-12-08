/**
 * One-shot importer: copies a legacy Pulseboard SQLite database into the
 * Postgres database in DATABASE_URL / DIRECT_DATABASE_URL.
 *
 *   npm run db:import -- --from apps/api/data/pulseboard.db --dry-run
 *   npm run db:import -- --from apps/api/data/pulseboard.db --truncate
 *
 * Sessions are intentionally skipped so every user has to sign in again.
 * Rows keep their original ids, so links, invites and public tokens survive.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

const TABLES = [
  'users',
  'workspaces',
  'workspace_members',
  'boards',
  'board_members',
  'lists',
  'cards',
  'labels',
  'card_labels',
  'card_assignees',
  'comments',
  'checklist_items',
  'activity',
  'invites',
  'board_shares',
  'favorites',
  'app_settings',
] as const;

/** SQLite stores booleans as 0/1; Postgres needs real booleans. */
const BOOLEAN_COLUMNS: Record<string, string[]> = {
  users: ['is_active', 'must_change_password'],
  workspaces: ['is_personal'],
  checklist_items: ['done'],
};

const BATCH_SIZE = 500;

interface Options {
  from: string;
  dryRun: boolean;
  truncate: boolean;
}

function parseArgs(argv: string[]): Options {
  const defaultCandidates = [
    path.resolve(process.cwd(), 'apps/api/data/pulseboard.db'),
    path.resolve(process.cwd(), 'data/pulseboard.db'),
  ];
  const options: Options = {
    from: defaultCandidates.find((candidate) => existsSync(candidate)) ?? defaultCandidates[0]!,
    dryRun: false,
    truncate: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--from') {
      const value = argv[++i];
      if (!value) throw new Error('--from requires a path');
      options.from = path.resolve(value);
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--truncate') {
      options.truncate = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: tsx src/db/import-sqlite.ts [--from <file>] [--dry-run] [--truncate]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function openTarget(): string {
  const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error('Set DATABASE_URL (or DIRECT_DATABASE_URL) to the Postgres database.');
  }
  return url;
}

function readSource(file: string): Map<string, Record<string, unknown>[]> {
  if (!existsSync(file)) throw new Error(`SQLite database not found: ${file}`);

  const db = new DatabaseSync(file, { readOnly: true });
  const data = new Map<string, Record<string, unknown>[]>();
  try {
    for (const table of TABLES) {
      const rows = db.prepare(`SELECT * FROM ${quoteIdent(table)}`).all() as Record<
        string,
        unknown
      >[];
      data.set(table, rows);
    }
  } finally {
    db.close();
  }
  return data;
}

async function targetColumns(client: pg.Client, table: string): Promise<Set<string>> {
  const result = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1`,
    [table],
  );
  return new Set(result.rows.map((row) => row.column_name));
}

function convertValue(table: string, column: string, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (BOOLEAN_COLUMNS[table]?.includes(column)) return Boolean(value);
  if (typeof value === 'bigint') return Number(value);
  return value;
}

async function insertTable(
  client: pg.Client,
  table: string,
  rows: Record<string, unknown>[],
  columns: string[],
): Promise<number> {
  let inserted = 0;
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);
    const values: unknown[] = [];
    const tuples = batch.map((row) => {
      const placeholders = columns.map((column) => {
        values.push(convertValue(table, column, row[column]));
        return `$${values.length}`;
      });
      return `(${placeholders.join(', ')})`;
    });

    await client.query(
      `INSERT INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(', ')})
       VALUES ${tuples.join(', ')}`,
      values,
    );
    inserted += batch.length;
  }
  return inserted;
}

const REBUILD_SEARCH_SQL = `
  UPDATE cards c
  SET search_vector =
    setweight(to_tsvector('simple', unaccent(coalesce(c.title, ''))), 'A') ||
    setweight(to_tsvector('simple', unaccent(coalesce(c.description, ''))), 'B') ||
    setweight(to_tsvector('simple', unaccent(coalesce((
      SELECT string_agg(com.body, ' ' ORDER BY com.created_at, com.id)
      FROM comments com WHERE com.card_id = c.id
    ), ''))), 'C') ||
    setweight(to_tsvector('simple', unaccent(coalesce((
      SELECT string_agg(ci.title, ' ' ORDER BY ci.rank, ci.id)
      FROM checklist_items ci WHERE ci.card_id = c.id
    ), ''))), 'C')
`;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const source = readSource(options.from);
  const url = openTarget();

  const client = new pg.Client({ connectionString: url, application_name: 'pulseboard-import' });
  await client.connect();

  try {
    if (options.dryRun) {
      const report: Array<{ table: string; source: number; target: number }> = [];
      for (const table of TABLES) {
        const result = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM ${quoteIdent(table)}`,
        );
        report.push({
          table,
          source: source.get(table)?.length ?? 0,
          target: Number(result.rows[0]!.count),
        });
      }
      console.table(report);
      console.log('Dry run: no rows written.');
      return;
    }

    await client.query('BEGIN');

    if (options.truncate) {
      const all = [...TABLES, 'sessions'].map(quoteIdent).join(', ');
      await client.query(`TRUNCATE TABLE ${all} RESTART IDENTITY CASCADE`);
      console.log(`Truncated ${TABLES.length + 1} tables.`);
    } else {
      for (const table of TABLES) {
        const result = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM ${quoteIdent(table)}`,
        );
        if (Number(result.rows[0]!.count) > 0) {
          throw new Error(
            `Target table "${table}" is not empty. Re-run with --truncate to replace its contents.`,
          );
        }
      }
    }

    const counts: Array<{ table: string; rows: number }> = [];
    for (const table of TABLES) {
      const rows = source.get(table) ?? [];
      if (rows.length === 0) {
        counts.push({ table, rows: 0 });
        continue;
      }
      const available = await targetColumns(client, table);
      const columns = Object.keys(rows[0]!).filter((column) => available.has(column));
      const missing = Object.keys(rows[0]!).filter((column) => !available.has(column));
      if (missing.length > 0) {
        console.warn(`[${table}] ignoring columns absent from Postgres: ${missing.join(', ')}`);
      }
      const inserted = await insertTable(client, table, rows, columns);
      const check = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${quoteIdent(table)}`,
      );
      const targeted = Number(check.rows[0]!.count);
      if (targeted !== rows.length) {
        throw new Error(
          `[${table}] expected ${rows.length} rows after import, found ${targeted}`,
        );
      }
      counts.push({ table, rows: inserted });
    }

    await client.query(REBUILD_SEARCH_SQL);
    await client.query(
      `SELECT setval(
         pg_get_serial_sequence('activity', 'id'),
         GREATEST((SELECT COALESCE(max(id), 0) FROM activity), 1),
         (SELECT COALESCE(max(id), 0) FROM activity) > 0
       )`,
    );

    await client.query('COMMIT');
    console.table(counts);
    console.log('Import complete. Search vectors rebuilt; sessions were not copied.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
