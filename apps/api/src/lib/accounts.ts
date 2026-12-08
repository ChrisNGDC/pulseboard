import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { WorkspaceRole } from '@pulseboard/shared';
import type { DB } from '../db/client';
import { invites, users, workspaceMembers, workspaces } from '../db/schema';
import { badRequest, forbidden, notFound } from './errors';

export interface AccountSeed {
  id: string;
  displayName: string;
  createdAt: string;
}

/** Deterministic personal workspace for a user (matches the data migration). */
export function personalWorkspaceId(userId: string): string {
  return `wsp_${userId}`;
}

export async function createPersonalWorkspace(db: DB, user: AccountSeed) {
  const id = personalWorkspaceId(user.id);
  const [existing] = await db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
  if (existing) return existing;

  const now = new Date().toISOString();
  const row = {
    id,
    name: `${user.displayName}'s workspace`,
    icon: null,
    color: '#6366f1',
    ownerId: user.id,
    description: '',
    isPersonal: true,
    archivedAt: null,
    createdAt: user.createdAt || now,
    updatedAt: now,
  };
  await db.insert(workspaces).values(row);
  await db
    .insert(workspaceMembers)
    .values({ workspaceId: id, userId: user.id, role: 'owner', joinedAt: row.createdAt })
    .onConflictDoNothing();
  return row;
}

export async function ensureMembership(
  db: DB,
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<void> {
  const now = new Date().toISOString();
  await db.insert(workspaceMembers)
    .values({ workspaceId, userId, role, joinedAt: now })
    .onConflictDoUpdate({
      target: [workspaceMembers.workspaceId, workspaceMembers.userId],
      // A newer invite must not demote an existing, stronger membership.
      set: { role: sql`CASE WHEN workspace_members.role = 'owner' THEN 'owner' ELSE excluded.role END` },
    });
}

export function inviteIsUsable(row: typeof invites.$inferSelect): boolean {
  if (row.status !== 'active') return false;
  if (row.usedCount >= row.maxUses) return false;
  if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return false;
  return true;
}

export function inviteState(row: typeof invites.$inferSelect) {
  const expired = Boolean(row.expiresAt && Date.parse(row.expiresAt) <= Date.now());
  const exhausted = row.usedCount >= row.maxUses;
  return {
    expired,
    exhausted,
    usable: row.status === 'active' && !expired && !exhausted,
  };
}

async function consumeInvite(db: DB, invite: typeof invites.$inferSelect): Promise<void> {
  const used = invite.usedCount + 1;
  await db.update(invites)
    .set({
      usedCount: used,
      status: used >= invite.maxUses ? 'accepted' : 'active',
    })
    .where(eq(invites.id, invite.id));
}

/**
 * Apply a single invite to an account. Throws when the invite is not usable
 * or is bound to a different email address.
 */
export async function acceptInvite(
  db: DB,
  invite: typeof invites.$inferSelect,
  user: { id: string; email: string | null },
): Promise<{ workspaceId: string; role: WorkspaceRole; alreadyMember: boolean }> {
  if (!inviteIsUsable(invite)) throw badRequest('This invite is no longer valid');
  if (invite.email && invite.email.toLowerCase() !== (user.email ?? '').toLowerCase()) {
    throw forbidden('This invite was issued to a different email address');
  }

  const [existing] = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, invite.workspaceId),
        eq(workspaceMembers.userId, user.id),
      ),
    )
    .limit(1);
  if (existing) {
    return { workspaceId: invite.workspaceId, role: invite.role as WorkspaceRole, alreadyMember: true };
  }

  const role = invite.role as WorkspaceRole;
  await ensureMembership(db, invite.workspaceId, user.id, role);
  await consumeInvite(db, invite);
  return { workspaceId: invite.workspaceId, role, alreadyMember: false };
}

export async function findInviteByToken(db: DB, token: string) {
  const [row] = await db.select().from(invites).where(eq(invites.token, token)).limit(1);
  return row ?? null;
}

export async function requireInviteByToken(db: DB, token: string) {
  const invite = await findInviteByToken(db, token);
  if (!invite) throw notFound('Invite not found');
  return invite;
}

/** Invites addressed to this email that can still be used (registration auto-accept). */
export async function pendingInvitesForEmail(db: DB, email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return [];
  const now = Date.now();
  return db
    .select()
    .from(invites)
    .where(
      and(
        eq(invites.status, 'active'),
        eq(sql`lower(${invites.email})`, normalized),
        sql`${invites.usedCount} < ${invites.maxUses}`,
        or(isNull(invites.expiresAt), sql`${invites.expiresAt} > ${new Date(now).toISOString()}`),
      ),
    );
}

export async function autoAcceptPendingInvites(
  db: DB,
  user: { id: string; email: string | null },
): Promise<number> {
  if (!user.email) return 0;
  const pending = await pendingInvitesForEmail(db, user.email);
  let accepted = 0;
  for (const invite of pending) {
    const [existing] = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, invite.workspaceId),
          eq(workspaceMembers.userId, user.id),
        ),
      )
      .limit(1);
    if (existing) continue;
    await ensureMembership(db, invite.workspaceId, user.id, invite.role as WorkspaceRole);
    await consumeInvite(db, invite);
    accepted += 1;
  }
  return accepted;
}

/** First registration on a fresh instance becomes the global administrator. */
export async function countUsers(db: DB): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)` }).from(users).limit(1);
  return Number(row?.count ?? 0);
}

const TEMP_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateTempPassword(length = 12): string {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (byte) => TEMP_ALPHABET[byte % TEMP_ALPHABET.length]).join('');
}

/** Used by admin deletion: make sure a target account can receive content. */
export async function activeUserOrThrow(db: DB, userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw badRequest('Target user does not exist');
  return user;
}

