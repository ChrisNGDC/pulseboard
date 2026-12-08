import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { updateProfileInputSchema } from '@pulseboard/shared';
import { users } from '../db/schema';
import { autoAcceptPendingInvites } from '../lib/accounts';
import { badRequest, unauthorized } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { toPublicUser } from './auth';

export function profileRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.get('/api/profile', async (req) => {
    return { user: req.user };
  });

  app.patch('/api/profile', async (req) => {
    const user = req.user!;
    const input = updateProfileInputSchema.parse(req.body);

    if (input.email) {
      const [taken] = await app.db
        .select()
        .from(users)
        .where(eq(users.email, input.email))
        .limit(1);
      if (taken && taken.id !== user.id) {
        throw badRequest('That email is already registered');
      }
    }

    const [updated] = await app.db
      .update(users)
      .set({
        displayName: input.displayName ?? user.displayName,
        email: input.email !== undefined ? input.email : user.email,
        avatarColor: input.avatarColor !== undefined ? input.avatarColor : user.avatarColor,
      })
      .where(eq(users.id, user.id))
      .returning();
    if (!updated) throw unauthorized();

    if (input.email) {
      await autoAcceptPendingInvites(app.db, { id: updated.id, email: updated.email });
    }

    return { user: toPublicUser(updated) };
  });
}
