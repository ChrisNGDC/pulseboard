import type { User } from '@pulseboard/shared';
import type { DB } from './db/client';
import type { RealtimeHub } from './realtime/hub';

declare module 'fastify' {
  interface FastifyInstance {
    db: DB;
    hub: RealtimeHub;
    sessionSecret: string;
  }

  interface FastifyRequest {
    user: User | null;
  }
}

export {};
