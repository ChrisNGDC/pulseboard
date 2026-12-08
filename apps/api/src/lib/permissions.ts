import { and, eq } from 'drizzle-orm';
import type {
  GlobalRole,
  WorkspaceRole,
} from '@pulseboard/shared';
import type { DB } from '../db/client';
import {
  boardMembers,
  boards,
  favorites,
  users,
  workspaceMembers,
  workspaces,
} from '../db/schema';
import { forbidden, notFound } from './errors';

export type BoardRow = typeof boards.$inferSelect;
export type WorkspaceRow = typeof workspaces.$inferSelect;

/** The parts of the authenticated user the permission layer needs. */
export interface AccessUser {
  id: string;
  role: GlobalRole;
}

export interface BoardAccess {
  board: BoardRow;
  workspace: WorkspaceRow;
  /** Membership role in the board's workspace, when the user is a member. */
  role: WorkspaceRole | null;
  /** Legacy `board_members` grant (Phase 1/2). */
  directMember: boolean;
  canView: boolean;
  canEdit: boolean;
  canComment: boolean;
  canManageBoard: boolean;
  canManageWorkspace: boolean;
  canShare: boolean;
}

export type AccessLevel = 'view' | 'comment' | 'edit' | 'manage';

export interface AccessOptions {
  /** Resolve archived boards too (needed to unarchive). */
  allowArchivedBoard?: boolean;
  /** Resolve boards inside archived workspaces (needed to unarchive the workspace). */
  allowArchivedWorkspace?: boolean;
}

const EDIT_ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'editor'];
const COMMENT_ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'editor', 'commenter'];

export async function getWorkspaceRole(
  db: DB,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceRole | null> {
  const [row] = await db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
    )
    .limit(1);
  return (row?.role as WorkspaceRole | undefined) ?? null;
}

export function isWorkspaceManager(
  workspace: WorkspaceRow,
  role: WorkspaceRole | null,
  user: AccessUser,
): boolean {
  if (role === 'owner' || role === 'admin') return true;
  if (workspace.ownerId === user.id) return true;
  return user.role === 'admin';
}

export function isBoardManager(
  board: BoardRow,
  workspaceRole: WorkspaceRole | null,
  user: AccessUser,
): boolean {
  if (board.ownerId === user.id) return true;
  return workspaceRole === 'owner' || workspaceRole === 'admin';
}

async function isDirectBoardMember(db: DB, boardId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: boardMembers.userId })
    .from(boardMembers)
    .where(and(eq(boardMembers.boardId, boardId), eq(boardMembers.userId, userId)))
    .limit(1);
  return Boolean(row);
}

/** Effective role for content permissions (legacy direct grants act as editor). */
function effectiveRole(
  board: BoardRow,
  workspaceRole: WorkspaceRole | null,
  directMember: boolean,
): WorkspaceRole | null {
  if (board.visibility === 'private' && directMember) {
    // Private boards ignore legacy grants for everyone except the people the
    // visibility rule names explicitly; the caller handles that check first.
  }
  if (directMember && (!workspaceRole || workspaceRole === 'viewer' || workspaceRole === 'commenter')) {
    return 'editor';
  }
  return workspaceRole;
}

/**
 * Pure access resolution for a loaded board. Returns `null` when the board is
 * invisible for privacy reasons (callers turn that into a 404).
 */
export async function resolveBoardAccess(
  db: DB,
  board: BoardRow,
  user: AccessUser,
): Promise<BoardAccess | null> {
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, board.workspaceId))
    .limit(1);
  if (!workspace) return null;

  const role = await getWorkspaceRole(db, board.workspaceId, user.id);
  const directMember = await isDirectBoardMember(db, board.id, user.id);
  const workspaceManager = isWorkspaceManager(workspace, role, user);

  let canView: boolean;
  let contentRole: WorkspaceRole | null;

  if (board.visibility === 'private') {
    const privileged =
      board.ownerId === user.id || workspace.ownerId === user.id || role === 'owner' || role === 'admin';
    if (!privileged) return null;
    canView = true;
    // Private boards only have the privileged roles above; owners/admins edit,
    // the creator edits too even if their membership role is lower.
    contentRole =
      board.ownerId === user.id || role === 'owner' || role === 'admin'
        ? (role ?? (board.ownerId === user.id ? 'editor' : null))
        : role;
    if (board.ownerId === user.id && !contentRole) contentRole = 'editor';
  } else {
    canView = Boolean(role || directMember);
    contentRole = effectiveRole(board, role, directMember);
  }

  if (!canView) return null;

  const canEdit = contentRole !== null && EDIT_ROLES.includes(contentRole);
  const canComment = contentRole !== null && COMMENT_ROLES.includes(contentRole);
  const canManageBoard = isBoardManager(board, role, user) || board.ownerId === user.id;
  const canManageWorkspace = workspaceManager;

  return {
    board,
    workspace,
    role,
    directMember,
    canView,
    canEdit,
    canComment,
    canManageBoard,
    canManageWorkspace,
    canShare: canManageBoard,
  };
}

export async function loadBoard(db: DB, boardId: string): Promise<BoardRow | undefined> {
  const [row] = await db.select().from(boards).where(eq(boards.id, boardId)).limit(1);
  return row;
}

/**
 * Fetch a board and enforce a minimum access level.
 *
 * - unknown board → 404
 * - private board without privileged membership → 404 (do not leak existence)
 * - workspace board the caller cannot see → 403 (the board is known to exist)
 * - archived board/workspace → 404 unless explicitly allowed
 */
export async function requireBoardAccess(
  db: DB,
  boardId: string,
  user: AccessUser,
  level: AccessLevel = 'view',
  options: AccessOptions = {},
): Promise<BoardAccess> {
  const board = await loadBoard(db, boardId);
  if (!board) throw notFound('Board not found');

  const access = await resolveBoardAccess(db, board, user);

  if (!access) {
    if (board.visibility === 'private') throw notFound('Board not found');
    throw forbidden();
  }

  if (board.archivedAt && !options.allowArchivedBoard) {
    throw notFound('Board not found');
  }
  if (access.workspace.archivedAt && !options.allowArchivedWorkspace) {
    throw notFound('Board not found');
  }

  if (level === 'comment' && !access.canComment) {
    throw forbidden('You do not have permission to comment on this board');
  }
  if (level === 'edit' && !access.canEdit) {
    throw forbidden('You do not have permission to edit this board');
  }
  if (level === 'manage' && !access.canManageBoard) {
    throw forbidden('You do not have permission to manage this board');
  }

  return access;
}

/** Board visibility check used by the realtime gateway and listings. */
export async function getBoardForUser(db: DB, boardId: string, user: AccessUser) {
  const board = await loadBoard(db, boardId);
  if (!board) return null;
  if (board.archivedAt) return null;
  const access = await resolveBoardAccess(db, board, user);
  if (!access) return null;
  if (access.workspace.archivedAt) return null;
  return board;
}

export async function isFavorite(db: DB, boardId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ boardId: favorites.boardId })
    .from(favorites)
    .where(and(eq(favorites.boardId, boardId), eq(favorites.userId, userId)))
    .limit(1);
  return Boolean(row);
}

/** Site administrators: guarded server-side, independent of workspace roles. */
export function requireGlobalAdmin(user: AccessUser): void {
  if (user.role !== 'admin') {
    throw forbidden('Administrator access required');
  }
}

export async function userDisplayName(db: DB, userId: string): Promise<string> {
  const [row] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.displayName ?? 'Unknown';
}

export function workspaceMembershipRows(db: DB, workspaceId: string) {
  return db
    .select({
      userId: users.id,
      username: users.username,
      displayName: users.displayName,
      email: users.email,
      role: workspaceMembers.role,
      avatarColor: users.avatarColor,
      isActive: users.isActive,
      joinedAt: workspaceMembers.joinedAt,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(users.displayName);
}
