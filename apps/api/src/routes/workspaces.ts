import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createWorkspaceInputSchema,
  inviteInputSchema,
  transferOwnershipInputSchema,
  updateMemberRoleInputSchema,
  updateWorkspaceInputSchema,
  type Invite,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceRole,
} from '@pulseboard/shared';
import {
  boardMembers,
  boards,
  invites,
  users,
  workspaceMembers,
  workspaces,
} from '../db/schema';
import {
  acceptInvite,
  ensureMembership,
  inviteState,
  requireInviteByToken,
} from '../lib/accounts';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import {
  isWorkspaceManager,
  workspaceMembershipRows,
} from '../lib/permissions';

type WorkspaceRow = typeof workspaces.$inferSelect;
type InviteRow = typeof invites.$inferSelect;

function loadWorkspace(app: FastifyInstance, workspaceId: string): WorkspaceRow {
  const row = app.db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).get();
  if (!row) throw notFound('Workspace not found');
  return row;
}

function roleOf(app: FastifyInstance, workspaceId: string, userId: string): WorkspaceRole | null {
  const row = app.db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .get();
  return (row?.role as WorkspaceRole | undefined) ?? null;
}

function requireWorkspaceMember(
  app: FastifyInstance,
  workspaceId: string,
  user: { id: string; role: 'admin' | 'user' },
) {
  const workspace = loadWorkspace(app, workspaceId);
  const role = roleOf(app, workspaceId, user.id);
  if (!role) throw forbidden('You are not a member of this workspace');
  return { workspace, role };
}

function requireWorkspaceManager(
  app: FastifyInstance,
  workspaceId: string,
  user: { id: string; role: 'admin' | 'user' },
) {
  const workspace = loadWorkspace(app, workspaceId);
  const role = roleOf(app, workspaceId, user.id);
  if (!isWorkspaceManager(workspace, role, user)) {
    throw forbidden('You do not have permission to manage this workspace');
  }
  return { workspace, role };
}

function serializeWorkspace(
  app: FastifyInstance,
  workspace: WorkspaceRow,
  role: WorkspaceRole | null,
): Workspace {
  const boardCount = app.db
    .select({ count: sql<number>`count(*)` })
    .from(boards)
    .where(and(eq(boards.workspaceId, workspace.id), isNull(boards.archivedAt)))
    .get();
  const memberCount = app.db
    .select({ count: sql<number>`count(*)` })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspace.id))
    .get();

  return {
    ...workspace,
    role: role ?? undefined,
    boardCount: Number(boardCount?.count ?? 0),
    memberCount: Number(memberCount?.count ?? 0),
  };
}

function serializeInvite(invite: InviteRow): Invite {
  const state = inviteState(invite);
  return {
    id: invite.id,
    workspaceId: invite.workspaceId,
    email: invite.email,
    role: invite.role as WorkspaceRole,
    token: invite.token,
    expiresAt: invite.expiresAt ?? '',
    maxUses: invite.maxUses,
    usedCount: invite.usedCount,
    status: invite.status as Invite['status'],
    createdBy: invite.createdBy,
    createdAt: invite.createdAt,
    expired: state.expired,
    exhausted: state.exhausted,
  };
}

function inviteLink(token: string): string {
  return `/invite/${token}`;
}

function makeToken(): string {
  return randomBytes(24).toString('base64url');
}


/** Public invite preview (no auth): safe subset for the accept screen. */
export function invitePreviewRoutes(app: FastifyInstance): void {
  app.get('/api/invites/:token/preview', async (req) => {
    const { token } = req.params as { token: string };
    const invite = requireInviteByToken(app.db, token);
    const workspace = app.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, invite.workspaceId))
      .get();
    const state = inviteState(invite);
    return {
      invite: {
        ...serializeInvite(invite),
        workspace: workspace
          ? { id: workspace.id, name: workspace.name, icon: workspace.icon, color: workspace.color }
          : undefined,
      },
      usable: state.usable,
      workspaceArchived: Boolean(workspace?.archivedAt),
    };
  });
}

export function workspaceRoutes(app: FastifyInstance): void {
  /* ----------------------------- authenticated ----------------------------- */

  app.addHook('preHandler', authenticate);

  app.get('/api/workspaces', async (req) => {
    const user = req.user!;
    const rows = app.db
      .select({ workspace: workspaces, role: workspaceMembers.role })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, user.id))
      .orderBy(desc(workspaces.isPersonal), asc(workspaces.createdAt))
      .all();

    return {
      workspaces: rows.map(({ workspace, role }) =>
        serializeWorkspace(app, workspace, role as WorkspaceRole),
      ),
    };
  });

  app.post('/api/workspaces', async (req, reply) => {
    const user = req.user!;
    const input = createWorkspaceInputSchema.parse(req.body);
    const now = new Date().toISOString();
    const row: WorkspaceRow = {
      id: randomUUID(),
      name: input.name,
      icon: input.icon ?? null,
      color: input.color ?? '#6366f1',
      ownerId: user.id,
      description: input.description ?? '',
      isPersonal: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    app.db.insert(workspaces).values(row).run();
    app.db
      .insert(workspaceMembers)
      .values({ workspaceId: row.id, userId: user.id, role: 'owner', joinedAt: now })
      .run();

    return reply.code(201).send({ workspace: serializeWorkspace(app, row, 'owner') });
  });

  app.get('/api/workspaces/:workspaceId', async (req) => {
    const user = req.user!;
    const { workspaceId } = req.params as { workspaceId: string };
    const { workspace, role } = requireWorkspaceMember(app, workspaceId, user);
    return { workspace: serializeWorkspace(app, workspace, role) };
  });

  app.patch('/api/workspaces/:workspaceId', async (req) => {
    const user = req.user!;
    const { workspaceId } = req.params as { workspaceId: string };
    const { workspace, role } = requireWorkspaceManager(app, workspaceId, user);
    const input = updateWorkspaceInputSchema.parse(req.body);

    const updated = app.db
      .update(workspaces)
      .set({
        name: input.name ?? workspace.name,
        icon: input.icon !== undefined ? input.icon : workspace.icon,
        color: input.color ?? workspace.color,
        description: input.description ?? workspace.description,
        archivedAt:
          input.archived === undefined
            ? workspace.archivedAt
            : input.archived
              ? (workspace.archivedAt ?? new Date().toISOString())
              : null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(workspaces.id, workspaceId))
      .returning()
      .get();

    return { workspace: serializeWorkspace(app, updated, role) };
  });

  /* ------------------------------- members ------------------------------- */

  app.get('/api/workspaces/:workspaceId/members', async (req) => {
    const user = req.user!;
    const { workspaceId } = req.params as { workspaceId: string };
    requireWorkspaceMember(app, workspaceId, user);

    const members: WorkspaceMember[] = workspaceMembershipRows(app.db, workspaceId).map((row) => ({
      ...row,
      role: row.role as WorkspaceRole,
    }));
    return { members };
  });

  app.patch('/api/workspaces/:workspaceId/members/:userId', async (req) => {
    const user = req.user!;
    const { workspaceId, userId } = req.params as { workspaceId: string; userId: string };
    const { workspace, role: actorRole } = requireWorkspaceManager(app, workspaceId, user);
    const input = updateMemberRoleInputSchema.parse(req.body);

    const target = app.db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .get();
    if (!target) throw notFound('Member not found');
    if (target.role === 'owner') {
      throw badRequest('Transfer workspace ownership before changing the owner role');
    }
    if (userId === user.id) {
      throw badRequest('You cannot change your own role');
    }
    if (actorRole === 'admin' && target.role === 'admin') {
      throw forbidden('Only the workspace owner can change another admin');
    }

    const updated = app.db
      .update(workspaceMembers)
      .set({ role: input.role })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .returning()
      .get();

    return { member: { userId, role: updated.role } };
  });

  app.delete('/api/workspaces/:workspaceId/members/:userId', async (req) => {
    const user = req.user!;
    const { workspaceId, userId } = req.params as { workspaceId: string; userId: string };
    const { workspace } = requireWorkspaceManager(app, workspaceId, user);

    const target = app.db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .get();
    if (!target) throw notFound('Member not found');
    if (target.role === 'owner' || workspace.ownerId === userId) {
      throw badRequest('Transfer workspace ownership before removing the owner');
    }

    app.db
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .run();

    // Remove legacy direct grants for boards in this workspace so access is
    // genuinely revoked along with the membership.
    const boardIds = app.db
      .select({ id: boards.id })
      .from(boards)
      .where(eq(boards.workspaceId, workspaceId))
      .all()
      .map((row) => row.id);
    if (boardIds.length > 0) {
      app.db
        .delete(boardMembers)
        .where(and(inArray(boardMembers.boardId, boardIds), eq(boardMembers.userId, userId)))
        .run();
    }

    return { ok: true };
  });

  app.post('/api/workspaces/:workspaceId/leave', async (req) => {
    const user = req.user!;
    const { workspaceId } = req.params as { workspaceId: string };
    const { workspace, role } = requireWorkspaceMember(app, workspaceId, user);
    if (role === 'owner' || workspace.ownerId === user.id) {
      throw badRequest('Transfer workspace ownership before leaving');
    }
    app.db
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, user.id),
        ),
      )
      .run();
    return { ok: true };
  });

  app.post('/api/workspaces/:workspaceId/transfer', async (req) => {
    const user = req.user!;
    const { workspaceId } = req.params as { workspaceId: string };
    const workspace = loadWorkspace(app, workspaceId);
    const actorRole = roleOf(app, workspaceId, user.id);
    if (workspace.ownerId !== user.id && actorRole !== 'owner') {
      throw forbidden('Only the workspace owner can transfer ownership');
    }
    const input = transferOwnershipInputSchema.parse(req.body);
    if (input.userId === user.id) throw badRequest('You already own this workspace');

    const target = app.db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, input.userId),
        ),
      )
      .get();
    if (!target) throw badRequest('Choose an existing workspace member');

    const now = new Date().toISOString();
    app.db
      .update(workspaces)
      .set({ ownerId: input.userId, updatedAt: now })
      .where(eq(workspaces.id, workspaceId))
      .run();
    app.db
      .update(workspaceMembers)
      .set({ role: 'owner' })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, input.userId),
        ),
      )
      .run();
    app.db
      .update(workspaceMembers)
      .set({ role: 'admin' })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, user.id),
        ),
      )
      .run();

    return { ok: true };
  });

  /* ------------------------------- invites ------------------------------- */

  app.get('/api/workspaces/:workspaceId/invites', async (req) => {
    const user = req.user!;
    const { workspaceId } = req.params as { workspaceId: string };
    const { workspace } = requireWorkspaceManager(app, workspaceId, user);

    const rows = app.db
      .select()
      .from(invites)
      .where(eq(invites.workspaceId, workspaceId))
      .orderBy(sql`${invites.createdAt} DESC`)
      .all();

    return {
      invites: rows.map((row) => ({
        ...serializeInvite(row),
        link: inviteLink(row.token),
        workspace: {
          id: workspace.id,
          name: workspace.name,
          icon: workspace.icon,
          color: workspace.color,
        },
      })),
    };
  });

  app.post('/api/workspaces/:workspaceId/invites', async (req, reply) => {
    const user = req.user!;
    const { workspaceId } = req.params as { workspaceId: string };
    requireWorkspaceManager(app, workspaceId, user);
    const input = inviteInputSchema.parse(req.body ?? {});
    const email = input.email ? input.email.toLowerCase() : null;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString();

    // Existing accounts join immediately; the invite row is kept as an audit
    // trail (status accepted) rather than a redeemable token.
    if (email) {
      const existing = app.db.select().from(users).where(eq(users.email, email)).get();
      if (existing) {
        ensureMembership(app.db, workspaceId, existing.id, input.role);
        const invite: InviteRow = {
          id: randomUUID(),
          workspaceId,
          email,
          role: input.role,
          token: makeToken(),
          expiresAt,
          maxUses: 1,
          usedCount: 1,
          status: 'accepted',
          createdBy: user.id,
          createdAt: now.toISOString(),
        };
        app.db.insert(invites).values(invite).run();
        return reply.code(201).send({ invite: serializeInvite(invite), addedExisting: true });
      }
    }

    const invite: InviteRow = {
      id: randomUUID(),
      workspaceId,
      email,
      role: input.role,
      token: makeToken(),
      expiresAt,
      maxUses: input.maxUses ?? (email ? 1 : 10),
      usedCount: 0,
      status: 'active',
      createdBy: user.id,
      createdAt: now.toISOString(),
    };
    app.db.insert(invites).values(invite).run();

    return reply
      .code(201)
      .send({ invite: { ...serializeInvite(invite), link: inviteLink(invite.token) }, addedExisting: false });
  });

  app.delete('/api/invites/:inviteId', async (req) => {
    const user = req.user!;
    const { inviteId } = req.params as { inviteId: string };
    const invite = app.db.select().from(invites).where(eq(invites.id, inviteId)).get();
    if (!invite) throw notFound('Invite not found');
    requireWorkspaceManager(app, invite.workspaceId, user);

    app.db.update(invites).set({ status: 'revoked' }).where(eq(invites.id, inviteId)).run();
    return { ok: true };
  });

  app.post('/api/invites/:inviteId/resend', async (req) => {
    const user = req.user!;
    const { inviteId } = req.params as { inviteId: string };
    const invite = app.db.select().from(invites).where(eq(invites.id, inviteId)).get();
    if (!invite) throw notFound('Invite not found');
    requireWorkspaceManager(app, invite.workspaceId, user);

    const updated = app.db
      .update(invites)
      .set({
        status: 'active',
        usedCount: 0,
        expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        maxUses: Math.max(invite.maxUses, 1),
      })
      .where(eq(invites.id, inviteId))
      .returning()
      .get();

    return { invite: { ...serializeInvite(updated), link: inviteLink(updated.token) } };
  });

  app.post('/api/invites/:token/accept', async (req) => {
    const user = req.user!;
    const { token } = req.params as { token: string };
    const invite = requireInviteByToken(app.db, token);
    const result = acceptInvite(app.db, invite, { id: user.id, email: user.email });
    return { workspaceId: result.workspaceId, role: result.role, alreadyMember: result.alreadyMember };
  });
}
