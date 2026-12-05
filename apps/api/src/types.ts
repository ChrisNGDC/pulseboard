import type { User } from '@pulseboard/shared';
import type { DB, SQLite } from './db/client';
import type { RealtimeHub } from './realtime/hub';

declare module 'fastify' {
  interface FastifyInstance {
    db: DB;
    sqlite: SQLite;
    hub: RealtimeHub;
    sessionSecret: string;
  }

  interface FastifyRequest {
    user: User | null;
  }
}

export {};
