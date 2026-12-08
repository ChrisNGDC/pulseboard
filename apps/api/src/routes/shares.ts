import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  shareBoardInputSchema,
  type BoardShare,
} from '@pulseboard/shared';
import { boardShares, boards, workspaces } from '../db/schema';
import { getBoardDetail } from '../lib/boards';
import { notFound } from '../lib/errors';
import { authenticate } from '../lib/guard';
import { requireBoardAccess, type BoardAccess } from '../lib/permissions';

type BoardShareRow = typeof boardShares.$inferSelect;

function serializeShare(row: BoardShareRow | undefined): BoardShare | null {
  if (!row) return null;
  const expired = Boolean(row.expiresAt && Date.parse(row.expiresAt) <= Date.now());
  return {
    boardId: row.boardId,
    token: row.token,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt,
    active: !row.revokedAt && !expired,
  };
}

function shareUrl(token: string): string {
  return `/share/${token}`;
}

export function boardShareRoutes(app: FastifyInstance): void {
  app.addHook('preHandler', authenticate);

  app.get('/api/boards/:boardId/share', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    await requireBoardAccess(app.db, boardId, user, 'manage', { allowArchivedBoard: true });
    const [row] = await app.db
      .select()
      .from(boardShares)
      .where(eq(boardShares.boardId, boardId))
      .limit(1);
    const share = serializeShare(row);
    return { share: share ? { ...share, url: shareUrl(share.token) } : null };
  });

  app.post('/api/boards/:boardId/share', async (req, reply) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    await requireBoardAccess(app.db, boardId, user, 'manage', { allowArchivedBoard: true });
    const input = shareBoardInputSchema.parse(req.body ?? {});
    const now = new Date();
    const expiresAt =
      input.expiresInDays == null
        ? null
        : new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString();
    const token = randomBytes(24).toString('base64url');

    const [row] = await app.db
      .insert(boardShares)
      .values({
        boardId,
        token,
        expiresAt,
        revokedAt: null,
        createdBy: user.id,
        createdAt: now.toISOString(),
      })
      .onConflictDoUpdate({
        target: boardShares.boardId,
        set: {
          token,
          expiresAt,
          revokedAt: null,
          createdBy: user.id,
          createdAt: now.toISOString(),
        },
      })
      .returning();

    const share = serializeShare(row)!;
    return reply.code(201).send({ share: { ...share, url: shareUrl(share.token) } });
  });

  app.delete('/api/boards/:boardId/share', async (req) => {
    const user = req.user!;
    const { boardId } = req.params as { boardId: string };
    await requireBoardAccess(app.db, boardId, user, 'manage', { allowArchivedBoard: true });
    await app.db
      .update(boardShares)
      .set({ revokedAt: new Date().toISOString() })
      .where(eq(boardShares.boardId, boardId));
    return { ok: true };
  });
}

export function publicBoardRoutes(app: FastifyInstance): void {
  app.get(
    '/api/public/boards/:token',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => {
    const { token } = req.params as { token: string };
    const [share] = await app.db
      .select()
      .from(boardShares)
      .where(eq(boardShares.token, token))
      .limit(1);
    if (!share) throw notFound('This link is not valid');
    if (share.revokedAt) throw notFound('This link has been revoked');
    if (share.expiresAt && Date.parse(share.expiresAt) <= Date.now()) {
      throw notFound('This link has expired');
    }

    const [board] = await app.db
      .select()
      .from(boards)
      .where(eq(boards.id, share.boardId))
      .limit(1);
    if (!board || board.archivedAt) throw notFound('This board is no longer available');
    const [workspace] = await app.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, board.workspaceId))
      .limit(1);
    if (!workspace || workspace.archivedAt) throw notFound('This board is no longer available');

    const access: BoardAccess = {
      board,
      workspace,
      role: null,
      directMember: false,
      canView: true,
      canEdit: false,
      canComment: false,
      canManageBoard: false,
      canManageWorkspace: false,
      canShare: false,
    };
    const detail = await getBoardDetail(app.db, board.id, access, 'public');
    return { ...detail, share: serializeShare(share) };
  });
}
