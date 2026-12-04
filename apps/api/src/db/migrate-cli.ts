import path from 'node:path';
import { createDb } from './client';

const dbPath = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/pulseboard.db');
const { db, sqlite } = createDb(dbPath);

// eslint-disable-next-line no-console
console.log(`Migrations applied to ${dbPath}`);
void db;
sqlite.close();
