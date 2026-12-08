import type { User } from '@pulseboard/shared';
import type { AppConfig } from './config';
import type { DB, Pool } from './db/client';
import type { RealtimeHub } from './realtime/hub';

declare module 'fastify' {
  interface FastifyInstance {
    db: DB;
    pgPool: Pool;
    hub: RealtimeHub;
    config: AppConfig;
    sessionSecret: string;
  }

  interface FastifyRequest {
    user: User | null;
  }
}

export {};
