import path from 'node:path';
import { buildApp } from './app';

const port = Number(process.env.API_PORT ?? 3001);
const host = process.env.API_HOST ?? '127.0.0.1';
const dbPath = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/pulseboard.db');

const app = await buildApp({ dbPath, logger: true });

try {
  await app.listen({ port, host });
  app.log.info(`Pulseboard API listening on http://${host}:${port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
