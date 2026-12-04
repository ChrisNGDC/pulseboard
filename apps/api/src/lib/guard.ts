import type { FastifyRequest } from 'fastify';
import { resolveSession, SESSION_COOKIE } from './session';
import { unauthorized } from './errors';

export async function authenticate(req: FastifyRequest): Promise<void> {
  const user = resolveSession(
    req.server.db,
    req.cookies[SESSION_COOKIE],
    req.server.sessionSecret,
  );
  if (!user) throw unauthorized();
  req.user = user;
}
