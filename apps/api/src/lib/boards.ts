import { asc, eq } from 'drizzle-orm';
import type {
  Board,
  BoardDetail,
  BoardList,
  BoardMember,
  Card,
  Comment,
  WorkspaceRole,
  WorkspaceSummary,
} from '@pulseboard/shared';
import type { DB } from '../db/client';
import {
  boardMembers,
  boards,
  cards,
  comments,
  lists,
  users,
  workspaceMembers,
} from '../db/schema';
import { getBoardLabels, serializeBoardCards } from './cards';
import {
  isFavorite,
  resolveBoardAccess,
  type AccessUser,
  type BoardAccess,
  type BoardRow,
  type WorkspaceRow,
} from './permissions';

export function workspaceSummary(workspace: WorkspaceRow): WorkspaceSummary {
  return {
    id: workspace.id,
    name: workspace.name,
    icon: workspace.icon,
    color: workspace.color,
  };
}

export async function enrichBoard(
  db: DB,
  board: BoardRow,
  workspace: WorkspaceRow,
  access: Pick<BoardAccess, 'role' | 'canManageBoard'> | null,
  userId: string,
): Promise<Board> {
  return {
    id: board.id,
    name: board.name,
    ownerId: board.ownerId,
    workspaceId: board.workspaceId,
    visibility: board.visibility === 'private' ? 'private' : 'workspace',
    rank: board.rank,
    archivedAt: board.archivedAt,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
    workspace: workspaceSummary(workspace),
    favorite: await isFavorite(db, board.id, userId),
    role: access?.role ?? null,
    canManage: access?.canManageBoard ?? false,
    scope: board.ownerId === userId ? 'own' : 'shared',
  };
}

/** Every board the caller can currently open, enriched for the home screen. */
export async function listAccessibleBoards(db: DB, user: AccessUser): Promise<Board[]> {
  const rows = await db.select().from(boards);
  const out: Board[] = [];
  for (const board of rows) {
    if (board.archivedAt) continue;
    const access = await resolveBoardAccess(db, board, user);
    if (!access) continue;
    if (access.workspace.archivedAt) continue;
    out.push(await enrichBoard(db, board, access.workspace, access, user.id));
  }
  return out.sort((a, b) => {
    if (Boolean(a.favorite) !== Boolean(b.favorite)) return a.favorite ? -1 : 1;
    const workspaceA = a.workspace?.name ?? '';
    const workspaceB = b.workspace?.name ?? '';
    if (workspaceA !== workspaceB) return workspaceA.localeCompare(workspaceB);
    return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
  });
}

export async function getBoardDetail(
  db: DB,
  boardId: string,
  access: BoardAccess,
  userId: string,
): Promise<BoardDetail> {
  const board = access.board;

  const listRows = await db
    .select()
    .from(lists)
    .where(eq(lists.boardId, boardId))
    .orderBy(asc(lists.rank));

  const cardRows = await db
    .select()
    .from(cards)
    .where(eq(cards.boardId, boardId))
    .orderBy(asc(cards.rank));

  const memberMap = new Map<string, BoardMember>();

  const workspaceMemberRows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      role: workspaceMembers.role,
      avatarColor: users.avatarColor,
    })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, board.workspaceId))
    .orderBy(asc(users.displayName));
  for (const row of workspaceMemberRows) {
    memberMap.set(row.id, { ...row, role: row.role as WorkspaceRole });
  }

  // Legacy direct grants remain visible so assignee pickers keep working.
  const directRows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatarColor: users.avatarColor,
    })
    .from(boardMembers)
    .innerJoin(users, eq(users.id, boardMembers.userId))
    .where(eq(boardMembers.boardId, boardId))
    .orderBy(asc(users.displayName));
  for (const row of directRows) {
    if (!memberMap.has(row.id)) memberMap.set(row.id, { ...row, role: null });
  }

  const byList = new Map<string, Card[]>();
  for (const card of await serializeBoardCards(db, boardId, cardRows)) {
    const arr = byList.get(card.listId) ?? [];
    arr.push(card);
    byList.set(card.listId, arr);
  }

  const boardLists: BoardList[] = listRows.map((list) => ({
    ...list,
    cards: byList.get(list.id) ?? [],
  }));

  return {
    board: await enrichBoard(db, board, access.workspace, access, userId),
    lists: boardLists,
    members: Array.from(memberMap.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName),
    ),
    labels: await getBoardLabels(db, boardId),
    workspace: workspaceSummary(access.workspace),
    role: access.role,
    canEdit: access.canEdit,
    canComment: access.canComment,
    canManage: access.canManageBoard,
    favorite: await isFavorite(db, boardId, userId),
  };
}

export async function getCardComments(db: DB, cardId: string): Promise<Comment[]> {
  return db
    .select({
      id: comments.id,
      cardId: comments.cardId,
      boardId: comments.boardId,
      authorId: comments.authorId,
      authorName: users.displayName,
      body: comments.body,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .innerJoin(users, eq(users.id, comments.authorId))
    .where(eq(comments.cardId, cardId))
    .orderBy(asc(comments.createdAt));
}

export async function findBoardRow(db: DB, boardId: string): Promise<BoardRow | undefined> {
  const [row] = await db.select().from(boards).where(eq(boards.id, boardId)).limit(1);
  return row;
}

