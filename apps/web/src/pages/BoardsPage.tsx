import { useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Board,
  BoardShare,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
} from '@pulseboard/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { AppHeader } from '../components/AppHeader';
import { Avatar } from '../components/Avatar';
import { Modal, ConfirmDialog } from '../components/Modal';
import {
  ArchiveIcon,
  BoardIcon,
  ChevronLeftIcon,
  LinkIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  SettingsIcon,
  SparkIcon,
  StarIcon,
  TrashIcon,
  UsersIcon,
} from '../components/icons';
import { relativeTime, shortDate } from '../lib/format';

const WORKSPACE_COLORS = ['#6366f1', '#22d3ee', '#34d399', '#f59e0b', '#f472b6', '#60a5fa', '#a78bfa'];

const MANAGER_ROLES: WorkspaceRole[] = ['owner', 'admin'];
const EDITOR_ROLES: WorkspaceRole[] = ['owner', 'admin', 'editor'];
const ASSIGNABLE_ROLES: Exclude<WorkspaceRole, 'owner'>[] = [
  'admin',
  'editor',
  'commenter',
  'viewer',
];

function roleLabel(role: WorkspaceRole): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function canManageWorkspace(
  workspace: Workspace,
  user: { id: string; role: 'admin' | 'user' } | null,
): boolean {
  if (!user) return false;
  return (
    workspace.ownerId === user.id ||
    user.role === 'admin' ||
    (workspace.role ? MANAGER_ROLES.includes(workspace.role) : false)
  );
}

function canCreateBoards(workspace: Workspace, user: { id: string } | null): boolean {
  if (!user) return false;
  return (
    workspace.ownerId === user.id ||
    (workspace.role ? EDITOR_ROLES.includes(workspace.role) : false)
  );
}

function WorkspaceBadge({ workspace, size = 'sm' }: { workspace?: Workspace | Board['workspace']; size?: 'sm' | 'md' }) {
  const dimension = size === 'md' ? 'h-9 w-9 text-sm' : 'h-7 w-7 text-[12px]';
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-lg font-semibold text-white ${dimension}`}
      style={{ backgroundColor: workspace?.color ?? '#6366f1' }}
      title={workspace?.name}
    >
      {workspace?.icon || (workspace?.name?.[0] ?? 'W').toUpperCase()}
    </span>
  );
}

type BoardDialog = { mode: 'create' } | { mode: 'edit'; board: Board };
type WorkspaceDialog = { mode: 'create' } | { mode: 'edit'; workspace: Workspace };

export default function BoardsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { push } = useToast();

  const boardsQuery = useQuery({ queryKey: ['boards'], queryFn: api.listBoards });
  const workspacesQuery = useQuery({ queryKey: ['workspaces'], queryFn: api.listWorkspaces });

  const boards = boardsQuery.data ?? [];
  const workspaces = workspacesQuery.data ?? [];
  const activeWorkspaces = useMemo(
    () => workspaces.filter((workspace) => !workspace.archivedAt),
    [workspaces],
  );
  const archivedWorkspaces = useMemo(
    () => workspaces.filter((workspace) => workspace.archivedAt),
    [workspaces],
  );

  const [tab, setTab] = useState<'own' | 'shared'>('own');
  const [scope, setScope] = useState<string | 'all'>('all');
  const [boardDialog, setBoardDialog] = useState<BoardDialog | null>(null);
  const [workspaceDialog, setWorkspaceDialog] = useState<WorkspaceDialog | null>(null);
  const [membersWorkspace, setMembersWorkspace] = useState<Workspace | null>(null);
  const [shareBoard, setShareBoard] = useState<Board | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Board | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [boardName, setBoardName] = useState('');
  const [boardWorkspaceId, setBoardWorkspaceId] = useState('');
  const [boardVisibility, setBoardVisibility] = useState<'workspace' | 'private'>('workspace');
  const [boardBusy, setBoardBusy] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);

  const [wsName, setWsName] = useState('');
  const [wsIcon, setWsIcon] = useState('');
  const [wsColor, setWsColor] = useState(WORKSPACE_COLORS[0]!);
  const [wsDescription, setWsDescription] = useState('');
  const [wsBusy, setWsBusy] = useState(false);
  const [wsError, setWsError] = useState<string | null>(null);

  const [dragging, setDragging] = useState<Board | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const creatableWorkspaces = activeWorkspaces.filter((workspace) => canCreateBoards(workspace, user));

  const errorMessage = (error: unknown) =>
    error instanceof ApiError ? error.message : 'Something went wrong';

  const refreshBoards = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['boards'] }),
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
    ]);
  };

  /* ------------------------------ dialogs ------------------------------ */

  const openCreateBoard = () => {
    const preferred =
      scope !== 'all'
        ? creatableWorkspaces.find((workspace) => workspace.id === scope)
        : undefined;
    const personal = creatableWorkspaces.find((workspace) => workspace.isPersonal);
    setBoardName('');
    setBoardWorkspaceId(preferred?.id ?? personal?.id ?? creatableWorkspaces[0]?.id ?? '');
    setBoardVisibility('workspace');
    setBoardError(null);
    setBoardDialog({ mode: 'create' });
  };

  const openEditBoard = (board: Board) => {
    setBoardName(board.name);
    setBoardWorkspaceId(board.workspaceId);
    setBoardVisibility(board.visibility);
    setBoardError(null);
    setBoardDialog({ mode: 'edit', board });
  };

  const openCreateWorkspace = () => {
    setWsName('');
    setWsIcon('');
    setWsColor(WORKSPACE_COLORS[Math.floor(Math.random() * WORKSPACE_COLORS.length)]!);
    setWsDescription('');
    setWsError(null);
    setWorkspaceDialog({ mode: 'create' });
  };

  const openEditWorkspace = (workspace: Workspace) => {
    setWsName(workspace.name);
    setWsIcon(workspace.icon ?? '');
    setWsColor(workspace.color);
    setWsDescription(workspace.description);
    setWsError(null);
    setWorkspaceDialog({ mode: 'edit', workspace });
  };

  const submitBoard = async (event: FormEvent) => {
    event.preventDefault();
    if (!boardDialog) return;
    const trimmed = boardName.trim();
    if (!trimmed) return;
    if (!boardWorkspaceId) {
      setBoardError('Choose a workspace first.');
      return;
    }
    setBoardBusy(true);
    setBoardError(null);
    try {
      if (boardDialog.mode === 'create') {
        await api.createBoard({
          name: trimmed,
          workspaceId: boardWorkspaceId,
          visibility: boardVisibility,
        });
        push('success', `Board “${trimmed}” created`);
      } else {
        const board = boardDialog.board;
        await api.updateBoard(board.id, { name: trimmed, visibility: boardVisibility });
        if (boardWorkspaceId !== board.workspaceId) {
          const targetBoards = boards
            .filter(
              (candidate) =>
                candidate.workspaceId === boardWorkspaceId && candidate.id !== board.id,
            )
            .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
          await api.moveBoard(board.id, {
            workspaceId: boardWorkspaceId,
            prevBoardId: targetBoards.at(-1)?.id ?? null,
            nextBoardId: null,
          });
        }
        push('success', 'Board updated');
      }
      await refreshBoards();
      setBoardDialog(null);
    } catch (error) {
      setBoardError(errorMessage(error));
    } finally {
      setBoardBusy(false);
    }
  };

  const submitWorkspace = async (event: FormEvent) => {
    event.preventDefault();
    if (!workspaceDialog) return;
    const trimmed = wsName.trim();
    if (!trimmed) return;
    setWsBusy(true);
    setWsError(null);
    try {
      if (workspaceDialog.mode === 'create') {
        await api.createWorkspace({
          name: trimmed,
          icon: wsIcon.trim() || undefined,
          color: wsColor,
          description: wsDescription.trim() || undefined,
        });
        push('success', `Workspace “${trimmed}” created`);
      } else {
        await api.updateWorkspace(workspaceDialog.workspace.id, {
          name: trimmed,
          icon: wsIcon.trim() || null,
          color: wsColor,
          description: wsDescription,
        });
        push('success', 'Workspace updated');
      }
      await refreshBoards();
      setWorkspaceDialog(null);
    } catch (error) {
      setWsError(errorMessage(error));
    } finally {
      setWsBusy(false);
    }
  };

  const setWorkspaceArchived = async (workspace: Workspace, archived: boolean) => {
    setWsBusy(true);
    try {
      await api.updateWorkspace(workspace.id, { archived });
      await refreshBoards();
      if (archived && scope === workspace.id) setScope('all');
      setWorkspaceDialog(null);
      push('success', archived ? 'Workspace archived' : 'Workspace restored');
    } catch (error) {
      push('error', errorMessage(error));
    } finally {
      setWsBusy(false);
    }
  };

  const toggleFavorite = async (board: Board) => {
    const next = !board.favorite;
    queryClient.setQueryData<Board[]>(['boards'], (old) =>
      old?.map((item) => (item.id === board.id ? { ...item, favorite: next } : item)),
    );
    try {
      await api.favoriteBoard(board.id, next);
    } catch (error) {
      queryClient.setQueryData<Board[]>(['boards'], (old) =>
        old?.map((item) => (item.id === board.id ? { ...item, favorite: !next } : item)),
      );
      push('error', errorMessage(error));
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteBoard(pendingDelete.id);
      await refreshBoards();
      queryClient.removeQueries({ queryKey: ['board', pendingDelete.id] });
      queryClient.removeQueries({ queryKey: ['activity', pendingDelete.id] });
      push('success', 'Board deleted');
      setPendingDelete(null);
    } catch (error) {
      push('error', errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  /* ----------------------------- drag & drop ----------------------------- */

  const moveBoardTo = async (
    board: Board,
    workspaceId: string,
    prevBoardId: string | null,
    nextBoardId: string | null,
  ) => {
    if (!board.canManage) return;
    if (board.workspaceId === workspaceId && prevBoardId === null && nextBoardId === null) return;
    try {
      await api.moveBoard(board.id, { workspaceId, prevBoardId, nextBoardId });
      await refreshBoards();
    } catch (error) {
      push('error', errorMessage(error));
    }
  };

  const dropOnBoard = async (event: DragEvent, target: Board) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    const moving = dragging;
    setDragging(null);
    if (!moving || moving.id === target.id || !moving.canManage) return;

    const ordered = boards
      .filter((board) => board.workspaceId === target.workspaceId && board.id !== moving.id)
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
    const index = ordered.findIndex((board) => board.id === target.id);
    if (index === -1) return;
    const prev = index > 0 ? ordered[index - 1]! : null;
    await moveBoardTo(moving, target.workspaceId, prev?.id ?? null, target.id);
  };

  const dropOnWorkspace = async (event: DragEvent, workspace: Workspace) => {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    const moving = dragging;
    setDragging(null);
    if (!moving || !moving.canManage) return;
    const ordered = boards
      .filter((board) => board.workspaceId === workspace.id && board.id !== moving.id)
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
    await moveBoardTo(moving, workspace.id, ordered.at(-1)?.id ?? null, null);
  };

  /* ------------------------------- filters ------------------------------- */

  const tabBoards = boards.filter((board) => board.scope === tab);
  const visibleBoards = (scope === 'all' ? tabBoards : tabBoards.filter((board) => board.workspaceId === scope))
    .slice()
    .sort((a, b) => {
      if (Boolean(a.favorite) !== Boolean(b.favorite)) return a.favorite ? -1 : 1;
      return 0;
    });
  const favoriteBoards = visibleBoards.filter((board) => board.favorite);
  const regularBoards = visibleBoards.filter((board) => !board.favorite);
  const ownCount = boards.filter((board) => board.scope === 'own').length;
  const sharedCount = boards.filter((board) => board.scope === 'shared').length;
  const selectedWorkspace = workspaces.find((workspace) => workspace.id === scope);
  const loading = boardsQuery.isPending || workspacesQuery.isPending;

  /* ------------------------------- render ------------------------------- */

  const renderBoard = (board: Board) => (
    <div
      key={board.id}
      draggable={Boolean(board.canManage)}
      onDragStart={(event) => {
        if (!board.canManage) return;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', board.id);
        setDragging(board);
      }}
      onDragEnd={() => {
        setDragging(null);
        setDropTarget(null);
      }}
      onDragOver={(event) => {
        if (!dragging) return;
        event.preventDefault();
        setDropTarget(board.id);
      }}
      onDrop={(event) => void dropOnBoard(event, board)}
      className={`animate-fade-up group relative flex flex-col overflow-hidden rounded-2xl border bg-white/[0.035] p-5 transition hover:-translate-y-0.5 hover:border-indigo-400/30 hover:bg-white/[0.05] hover:shadow-2xl hover:shadow-indigo-950/40 ${
        dropTarget === board.id && dragging?.id !== board.id
          ? 'border-indigo-400/70 ring-2 ring-indigo-500/30'
          : 'border-white/10'
      } ${dragging?.id === board.id ? 'opacity-50' : ''} ${board.canManage ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <Link
        to={`/b/${board.id}`}
        className="absolute inset-0 z-0"
        aria-label={`Open board ${board.name}`}
        draggable={false}
      />

      <div className="pointer-events-none relative z-10 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <WorkspaceBadge workspace={board.workspace} />
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold text-white">{board.name}</h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
              <span className="max-w-[9rem] truncate">{board.workspace?.name ?? 'Workspace'}</span>
              {board.visibility === 'private' ? (
                <span className="inline-flex items-center gap-0.5 text-amber-300/80">
                  <LockIcon className="h-3 w-3" /> Private
                </span>
              ) : (
                <span className="inline-flex items-center gap-0.5">
                  <UsersIcon className="h-3 w-3" /> Shared
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="pointer-events-auto flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            className={`btn-icon ${board.favorite ? 'text-amber-300' : ''}`}
            title={board.favorite ? 'Unpin from favorites' : 'Pin to favorites'}
            onClick={() => void toggleFavorite(board)}
          >
            <StarIcon className="h-4 w-4" filled={Boolean(board.favorite)} />
          </button>
          {board.canManage ? (
            <button
              type="button"
              className="btn-icon"
              title="Board settings"
              onClick={() => openEditBoard(board)}
            >
              <SettingsIcon className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="pointer-events-none relative z-10 mt-5 grid grid-cols-3 gap-1.5">
        {[0, 1, 2].map((column) => (
          <div key={column} className="space-y-1.5 rounded-lg bg-white/[0.03] p-1.5">
            <div
              className="h-1 w-7 rounded-full"
              style={{ backgroundColor: board.workspace?.color ?? '#6366f1', opacity: 0.7 }}
            />
            {[0, 1].map((row) => (
              <div key={row} className="rounded-md border border-white/5 bg-ink-800/70 p-1.5">
                <div
                  className="h-1 rounded-full bg-white/15"
                  style={{ width: `${(column * 17 + row * 23 + 38) % 35 + 45}%` }}
                />
                <div className="mt-1 h-1 w-1/2 rounded-full bg-white/5" />
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className="relative z-10 mt-5 flex items-center justify-between text-[12px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <SparkIcon className="h-3.5 w-3.5 text-indigo-300" />
          {board.scope === 'own' ? 'Your board' : `Shared · ${roleLabel(board.role ?? 'viewer')}`}
        </span>
        <div className="pointer-events-auto flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          {board.canManage ? (
            <>
              <button
                type="button"
                className="btn-icon"
                title="Share board"
                onClick={() => setShareBoard(board)}
              >
                <LinkIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="btn-icon"
                title="Delete board"
                onClick={() => setPendingDelete(board)}
              >
                <TrashIcon className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-indigo-300">
              Open
              <ChevronLeftIcon className="h-3.5 w-3.5 rotate-180" />
            </span>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-dvh">
      <div className="grid-noise pointer-events-none absolute inset-0 h-64 opacity-50" />
      <AppHeader />

      <main className="relative mx-auto flex max-w-7xl gap-8 px-5 pb-20 pt-8 sm:px-8">
        <aside className="hidden w-60 shrink-0 lg:block">
          <div className="sticky top-24 space-y-1">
            <div className="mb-2 flex items-center justify-between px-2">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                Workspaces
              </p>
              <button
                type="button"
                className="btn-icon h-6 w-6"
                title="New workspace"
                onClick={openCreateWorkspace}
              >
                <PlusIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setScope('all')}
              onDragOver={(event) => {
                if (dragging) event.preventDefault();
              }}
              className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-sm transition ${
                scope === 'all'
                  ? 'bg-white/[0.07] text-white'
                  : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
              }`}
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-white/5">
                <BoardIcon className="h-3.5 w-3.5" />
              </span>
              <span className="flex-1 text-left font-medium">All boards</span>
              <span className="text-[11px] text-slate-500">{boards.length}</span>
            </button>

            {activeWorkspaces.map((workspace) => {
              const manage = canManageWorkspace(workspace, user);
              return (
                <div
                  key={workspace.id}
                  onDragOver={(event) => {
                    if (dragging) {
                      event.preventDefault();
                      setDropTarget(workspace.id);
                    }
                  }}
                  onDragLeave={() => setDropTarget((current) => (current === workspace.id ? null : current))}
                  onDrop={(event) => void dropOnWorkspace(event, workspace)}
                  className={`group flex items-center gap-1 rounded-xl pr-1 transition ${
                    scope === workspace.id
                      ? 'bg-white/[0.07] text-white'
                      : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                  } ${dropTarget === workspace.id ? 'ring-2 ring-indigo-500/40' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => setScope(workspace.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 py-2 text-sm"
                  >
                    <WorkspaceBadge workspace={workspace} />
                    <span className="min-w-0 flex-1 text-left">
                      <span className="block truncate font-medium">{workspace.name}</span>
                      <span className="block text-[10px] text-slate-500">
                        {workspace.isPersonal
                          ? 'Personal'
                          : `${workspace.boardCount ?? 0} boards · ${workspace.memberCount ?? 0} members`}
                      </span>
                    </span>
                  </button>
                  {manage ? (
                    <button
                      type="button"
                      className="btn-icon h-7 w-7 opacity-0 transition group-hover:opacity-100"
                      title="Manage workspace"
                      onClick={() => openEditWorkspace(workspace)}
                    >
                      <SettingsIcon className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              );
            })}

            <button
              type="button"
              onClick={openCreateWorkspace}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-sm text-slate-500 transition hover:bg-white/[0.04] hover:text-slate-300"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-dashed border-white/15">
                <PlusIcon className="h-3.5 w-3.5" />
              </span>
              New workspace
            </button>

            {archivedWorkspaces.length > 0 ? (
              <div className="pt-4">
                <p className="mb-1 flex items-center gap-1.5 px-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600">
                  <ArchiveIcon className="h-3 w-3" /> Archived
                </p>
                {archivedWorkspaces.map((workspace) => (
                  <button
                    key={workspace.id}
                    type="button"
                    onClick={() => setScope(workspace.id)}
                    className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-sm opacity-70 transition hover:bg-white/[0.04] hover:opacity-100 ${
                      scope === workspace.id ? 'bg-white/[0.05] text-slate-200' : 'text-slate-500'
                    }`}
                  >
                    <WorkspaceBadge workspace={workspace} />
                    <span className="min-w-0 flex-1 truncate text-left">{workspace.name}</span>
                  </button>
                ))}
              </div>
            ) : null}

            <div className="pt-6">
              <div className="rounded-xl border border-white/8 bg-white/[0.02] p-3 text-[11px] leading-relaxed text-slate-500">
                <p className="flex items-center gap-1.5 font-medium text-slate-400">
                  <SparkIcon className="h-3.5 w-3.5 text-indigo-300" /> Drag to organise
                </p>
                <p className="mt-1">
                  Drag a board onto a workspace in this sidebar, or onto another board to reorder.
                </p>
              </div>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <div className="animate-fade-up flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-indigo-300/80">
                {selectedWorkspace ? selectedWorkspace.name : 'Workspace'}
              </p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
                {selectedWorkspace ? selectedWorkspace.name : 'Your boards'}
              </h1>
              <p className="mt-2 max-w-xl text-sm text-slate-400">
                {selectedWorkspace
                  ? selectedWorkspace.description ||
                    (selectedWorkspace.isPersonal
                      ? 'A private space that only you own.'
                      : 'Boards everybody in this workspace can open.')
                  : 'Open a board to collaborate live, or start something new. Favorites stay pinned to the top.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedWorkspace ? (
                <>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setMembersWorkspace(selectedWorkspace)}
                  >
                    <UsersIcon className="h-4 w-4" />
                    Members
                    <span className="text-[11px] text-slate-500">
                      {selectedWorkspace.memberCount ?? 0}
                    </span>
                  </button>
                  {canManageWorkspace(selectedWorkspace, user) && !selectedWorkspace.archivedAt ? (
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => openEditWorkspace(selectedWorkspace)}
                    >
                      <SettingsIcon className="h-4 w-4" />
                      Settings
                    </button>
                  ) : null}
                </>
              ) : null}
              <button
                type="button"
                className="btn-primary"
                onClick={openCreateBoard}
                disabled={creatableWorkspaces.length === 0}
              >
                <PlusIcon className="h-4 w-4" />
                New board
              </button>
            </div>
          </div>

          <div className="mt-7 flex items-center gap-2 border-b border-white/5">
            {(['own', 'shared'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={`relative px-1 pb-3 text-sm font-medium transition ${
                  tab === value ? 'text-white' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {value === 'own' ? 'Own' : 'Shared'}
                <span
                  className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                    tab === value ? 'bg-indigo-500/20 text-indigo-200' : 'bg-white/5 text-slate-500'
                  }`}
                >
                  {value === 'own' ? ownCount : sharedCount}
                </span>
                {tab === value ? (
                  <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-gradient-to-r from-indigo-400 to-cyan-400" />
                ) : null}
              </button>
            ))}
          </div>

          {boardsQuery.isError || workspacesQuery.isError ? (
            <div className="mt-10 rounded-2xl border border-rose-500/20 bg-rose-500/5 p-8 text-center">
              <p className="text-sm text-rose-200">Could not load your workspace.</p>
              <button
                type="button"
                className="btn-ghost mt-4"
                onClick={() => {
                  void boardsQuery.refetch();
                  void workspacesQuery.refetch();
                }}
              >
                Try again
              </button>
            </div>
          ) : loading ? (
            <div className="mt-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3].map((index) => (
                <div
                  key={index}
                  className="h-56 animate-pulse rounded-2xl border border-white/5 bg-white/[0.03]"
                />
              ))}
            </div>
          ) : (
            <>
              {favoriteBoards.length > 0 ? (
                <section className="mt-6">
                  <h2 className="mb-3 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-300/80">
                    <StarIcon className="h-3.5 w-3.5" filled /> Pinned
                  </h2>
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {favoriteBoards.map(renderBoard)}
                  </div>
                </section>
              ) : null}

              {regularBoards.length > 0 ? (
                <section className={favoriteBoards.length > 0 ? 'mt-8' : 'mt-6'}>
                  {favoriteBoards.length > 0 ? (
                    <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-500">
                      {tab === 'own' ? 'Your boards' : 'Shared with you'}
                    </h2>
                  ) : null}
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {regularBoards.map(renderBoard)}
                    {scope !== 'all' &&
                    selectedWorkspace &&
                    !selectedWorkspace.archivedAt &&
                    canCreateBoards(selectedWorkspace, user) ? (
                      <button
                        type="button"
                        onClick={openCreateBoard}
                        className="flex min-h-[15rem] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/12 bg-white/[0.015] text-slate-500 transition hover:border-indigo-400/40 hover:bg-indigo-500/[0.04] hover:text-indigo-300"
                      >
                        <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5">
                          <PlusIcon className="h-5 w-5" />
                        </span>
                        <span className="text-sm font-medium">New board here</span>
                      </button>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {visibleBoards.length === 0 ? (
                <div className="animate-fade-up mt-8 overflow-hidden rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-14 text-center">
                  <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5">
                    <BoardIcon className="h-7 w-7 text-indigo-300" />
                  </span>
                  <h2 className="mt-5 text-lg font-semibold text-white">
                    {tab === 'own' ? 'No boards of your own yet' : 'Nothing shared with you yet'}
                  </h2>
                  <p className="mx-auto mt-2 max-w-sm text-sm text-slate-400">
                    {tab === 'own'
                      ? 'Create a board here, or ask a workspace admin to invite you into a team.'
                      : 'Boards owned by other workspace members appear here once they share them.'}
                  </p>
                  {creatableWorkspaces.length > 0 ? (
                    <button type="button" className="btn-primary mt-6" onClick={openCreateBoard}>
                      <PlusIcon className="h-4 w-4" />
                      Create a board
                    </button>
                  ) : null}
                </div>
              ) : null}

              {selectedWorkspace?.archivedAt ? (
                <div className="mt-6 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-[12px] text-amber-200">
                  This workspace is archived. Its boards are hidden and read-only until a manager
                  restores it.
                  {canManageWorkspace(selectedWorkspace, user) ? (
                    <button
                      type="button"
                      className="ml-2 font-semibold text-amber-100 underline"
                      onClick={() => openEditWorkspace(selectedWorkspace)}
                    >
                      Restore
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </main>

      {/* Board create / edit */}
      <Modal
        open={boardDialog !== null}
        onClose={() => setBoardDialog(null)}
        title={boardDialog?.mode === 'edit' ? 'Board settings' : 'Create a board'}
        description={
          boardDialog?.mode === 'edit'
            ? 'Rename, move or change who can see this board.'
            : 'Pick a workspace and choose who can open it.'
        }
      >
        <form className="space-y-3" onSubmit={submitBoard}>
          <input
            className="field"
            value={boardName}
            onChange={(event) => setBoardName(event.target.value)}
            placeholder="Product launch"
            autoFocus
            maxLength={80}
            required
          />
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Workspace
            </span>
            <select
              className="field"
              value={boardWorkspaceId}
              onChange={(event) => setBoardWorkspaceId(event.target.value)}
              required
            >
              {creatableWorkspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                  {workspace.isPersonal ? ' (personal)' : ''}
                </option>
              ))}
              {boardDialog?.mode === 'edit' &&
              !creatableWorkspaces.some((workspace) => workspace.id === boardWorkspaceId) ? (
                <option value={boardWorkspaceId}>Current workspace</option>
              ) : null}
            </select>
          </label>
          <div>
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Visibility
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(['workspace', 'private'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setBoardVisibility(value)}
                  className={`rounded-xl border px-3 py-2.5 text-left transition ${
                    boardVisibility === value
                      ? 'border-indigo-400/50 bg-indigo-500/10'
                      : 'border-white/10 bg-ink-950/40 hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-medium text-slate-200">
                    {value === 'workspace' ? (
                      <UsersIcon className="h-3.5 w-3.5" />
                    ) : (
                      <LockIcon className="h-3.5 w-3.5" />
                    )}
                    {value === 'workspace' ? 'Workspace' : 'Private'}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-slate-500">
                    {value === 'workspace'
                      ? 'Everyone in the workspace can open it.'
                      : 'Only you, owners and workspace admins.'}
                  </span>
                </button>
              ))}
            </div>
          </div>
          {boardError ? <p className="text-[13px] text-rose-300">{boardError}</p> : null}
          <div className="flex items-center justify-between gap-2 pt-1">
            {boardDialog?.mode === 'edit' ? (
              <button
                type="button"
                className="btn-ghost text-rose-300 hover:text-rose-200"
                onClick={() => {
                  const board = boardDialog.board;
                  setBoardDialog(null);
                  setPendingDelete(board);
                }}
                disabled={boardBusy}
              >
                <TrashIcon className="h-4 w-4" /> Delete
              </button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <button type="button" className="btn-ghost" onClick={() => setBoardDialog(null)} disabled={boardBusy}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={boardBusy || !boardName.trim()}>
                {boardBusy ? 'Saving…' : boardDialog?.mode === 'edit' ? 'Save board' : 'Create board'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Workspace create / edit */}
      <Modal
        open={workspaceDialog !== null}
        onClose={() => setWorkspaceDialog(null)}
        title={workspaceDialog?.mode === 'edit' ? 'Workspace settings' : 'Create a workspace'}
        description={
          workspaceDialog?.mode === 'edit'
            ? 'Appearance, description and archive controls.'
            : 'A shared home for boards and the people working on them.'
        }
      >
        <form className="space-y-3" onSubmit={submitWorkspace}>
          <div className="flex gap-2">
            <input
              className="field w-16 text-center text-lg"
              value={wsIcon}
              onChange={(event) => setWsIcon(event.target.value.slice(0, 2))}
              placeholder="A"
              maxLength={2}
              aria-label="Workspace icon"
            />
            <input
              className="field flex-1"
              value={wsName}
              onChange={(event) => setWsName(event.target.value)}
              placeholder="Workspace name"
              maxLength={60}
              required
              autoFocus
            />
          </div>
          <div>
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Color
            </span>
            <div className="flex flex-wrap gap-2">
              {WORKSPACE_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`Use color ${color}`}
                  onClick={() => setWsColor(color)}
                  className={`h-8 w-8 rounded-full ring-2 ring-offset-2 ring-offset-ink-900 transition ${
                    wsColor === color ? 'ring-white/70' : 'ring-transparent hover:ring-white/30'
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>
          <textarea
            className="field min-h-[72px] resize-y"
            value={wsDescription}
            onChange={(event) => setWsDescription(event.target.value)}
            placeholder="What is this workspace for? (optional)"
            maxLength={280}
          />
          {wsError ? <p className="text-[13px] text-rose-300">{wsError}</p> : null}

          {workspaceDialog?.mode === 'edit' ? (
            <div className="flex items-center justify-between rounded-xl border border-white/10 bg-ink-950/40 px-3 py-2.5">
              <div>
                <p className="text-sm font-medium text-slate-200">
                  {workspaceDialog.workspace.archivedAt ? 'Archived' : 'Active'}
                </p>
                <p className="text-[11px] text-slate-500">
                  Archiving hides boards and blocks writes.
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                disabled={wsBusy}
                onClick={() =>
                  void setWorkspaceArchived(
                    workspaceDialog.workspace,
                    !workspaceDialog.workspace.archivedAt,
                  )
                }
              >
                <ArchiveIcon className="h-4 w-4" />
                {workspaceDialog.workspace.archivedAt ? 'Restore' : 'Archive'}
              </button>
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-ghost" onClick={() => setWorkspaceDialog(null)} disabled={wsBusy}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={wsBusy || !wsName.trim()}>
              {wsBusy ? 'Saving…' : workspaceDialog?.mode === 'edit' ? 'Save workspace' : 'Create workspace'}
            </button>
          </div>
        </form>
      </Modal>

      {membersWorkspace ? (
        <MembersModal
          workspace={membersWorkspace}
          currentUserId={user?.id ?? ''}
          globalAdmin={user?.role === 'admin'}
          onClose={() => setMembersWorkspace(null)}
          onChanged={() => void refreshBoards()}
        />
      ) : null}

      {shareBoard ? <ShareModal board={shareBoard} onClose={() => setShareBoard(null)} /> : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this board?"
        description={`“${pendingDelete?.name ?? ''}” and all of its lists, cards and comments will be permanently removed.`}
        confirmLabel="Delete board"
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

/* ------------------------------ members modal ------------------------------ */

function MembersModal({
  workspace,
  currentUserId,
  globalAdmin,
  onClose,
  onChanged,
}: {
  workspace: Workspace;
  currentUserId: string;
  globalAdmin: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Exclude<WorkspaceRole, 'owner'>>('editor');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [maxUses, setMaxUses] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const manager =
    globalAdmin ||
    workspace.ownerId === currentUserId ||
    (workspace.role ? MANAGER_ROLES.includes(workspace.role) : false);
  const owner = workspace.ownerId === currentUserId;

  const membersQuery = useQuery({
    queryKey: ['members', workspace.id],
    queryFn: () => api.listMembers(workspace.id),
  });
  const invitesQuery = useQuery({
    queryKey: ['invites', workspace.id],
    queryFn: () => api.listInvites(workspace.id),
    enabled: manager,
  });

  const members = membersQuery.data ?? [];
  const invites = invitesQuery.data ?? [];

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['members', workspace.id] }),
      queryClient.invalidateQueries({ queryKey: ['invites', workspace.id] }),
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
    ]);
    onChanged();
  };

  const copyLink = async (path: string) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`);
      push('success', 'Invite link copied');
    } catch {
      push('error', 'Copy failed — open the link manually.');
    }
  };

  const createInvite = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.createInvite(workspace.id, {
        email: email.trim() || undefined,
        role,
        expiresInDays,
        maxUses: email.trim() ? 1 : maxUses,
      });
      await refresh();
      if (result.addedExisting) {
        push('success', `${email.trim()} was added to the workspace`);
      } else {
        push('success', 'Invite created');
        await copyLink(result.invite.link);
      }
      setEmail('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the invite.');
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (member: WorkspaceMember, next: Exclude<WorkspaceRole, 'owner'>) => {
    try {
      await api.updateMemberRole(workspace.id, member.userId, next);
      await refresh();
      push('success', `${member.displayName} is now ${next}`);
    } catch (err) {
      push('error', err instanceof ApiError ? err.message : 'Could not change the role.');
    }
  };

  const removeMember = async (member: WorkspaceMember) => {
    try {
      await api.removeMember(workspace.id, member.userId);
      await refresh();
      push('success', `${member.displayName} removed`);
    } catch (err) {
      push('error', err instanceof ApiError ? err.message : 'Could not remove the member.');
    }
  };

  const transferOwner = async (member: WorkspaceMember) => {
    try {
      await api.transferWorkspace(workspace.id, member.userId);
      await refresh();
      onClose();
      push('success', `${member.displayName} now owns this workspace`);
    } catch (err) {
      push('error', err instanceof ApiError ? err.message : 'Could not transfer ownership.');
    }
  };

  const leave = async () => {
    try {
      await api.leaveWorkspace(workspace.id);
      await refresh();
      onClose();
      push('success', 'You left the workspace');
    } catch (err) {
      push('error', err instanceof ApiError ? err.message : 'Could not leave the workspace.');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`${workspace.name} members`}
      description={`${members.length} member${members.length === 1 ? '' : 's'} · ${workspace.memberCount ?? members.length} seats`}
    >
      <div className="max-h-[70vh] space-y-5 overflow-y-auto pr-1">
        <div className="space-y-1.5">
          {membersQuery.isPending ? (
            <p className="py-4 text-center text-sm text-slate-500">Loading members…</p>
          ) : (
            members.map((member) => {
              const isOwner = member.role === 'owner' || member.userId === workspace.ownerId;
              const isSelf = member.userId === currentUserId;
              return (
                <div
                  key={member.userId}
                  className="flex items-center gap-2.5 rounded-xl border border-white/5 bg-ink-950/30 px-3 py-2"
                >
                  <Avatar
                    name={member.displayName}
                    seed={member.userId}
                    color={member.avatarColor}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-slate-200">
                      {member.displayName}
                      {isSelf ? <span className="ml-1.5 text-[10px] text-indigo-300">you</span> : null}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      @{member.username}
                      {member.email ? ` · ${member.email}` : ''}
                    </p>
                  </div>
                  {manager && !isOwner && !isSelf ? (
                    <select
                      className="rounded-lg border border-white/10 bg-ink-900 px-2 py-1 text-[12px] text-slate-200 outline-none"
                      value={member.role}
                      onChange={(event) =>
                        void changeRole(
                          member,
                          event.target.value as Exclude<WorkspaceRole, 'owner'>,
                        )
                      }
                      aria-label={`Role for ${member.displayName}`}
                    >
                      {ASSIGNABLE_ROLES.map((value) => (
                        <option key={value} value={value}>
                          {roleLabel(value)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="chip">{roleLabel(member.role)}</span>
                  )}
                  {owner && !isSelf ? (
                    <button
                      type="button"
                      className="btn-icon h-7 w-7"
                      title="Make workspace owner"
                      onClick={() => void transferOwner(member)}
                    >
                      <StarIcon className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  {manager && !isOwner && !isSelf ? (
                    <button
                      type="button"
                      className="btn-icon h-7 w-7 hover:text-rose-300"
                      title="Remove from workspace"
                      onClick={() => void removeMember(member)}
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>

        {manager ? (
          <form onSubmit={createInvite} className="rounded-xl border border-white/8 bg-white/[0.02] p-3">
            <p className="text-[12px] font-semibold text-slate-200">Invite people</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Existing accounts with this email join immediately. Otherwise a link is created.
            </p>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-[1fr_auto]">
              <input
                className="field py-2"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="teammate@example.com (optional for link)"
                maxLength={200}
              />
              <select
                className="field py-2"
                value={role}
                onChange={(event) =>
                  setRole(event.target.value as Exclude<WorkspaceRole, 'owner'>)
                }
                aria-label="Invite role"
              >
                {ASSIGNABLE_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {roleLabel(value)}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="text-[11px] text-slate-500">
                Expires in
                <select
                  className="ml-1 rounded-lg border border-white/10 bg-ink-900 px-1.5 py-1 text-[11px] text-slate-300 outline-none"
                  value={expiresInDays}
                  onChange={(event) => setExpiresInDays(Number(event.target.value))}
                >
                  <option value={1}>1 day</option>
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                </select>
              </label>
              {!email.trim() ? (
                <label className="text-[11px] text-slate-500">
                  Max uses
                  <input
                    type="number"
                    min={1}
                    max={100}
                    className="ml-1 w-14 rounded-lg border border-white/10 bg-ink-900 px-1.5 py-1 text-[11px] text-slate-300 outline-none"
                    value={maxUses}
                    onChange={(event) => setMaxUses(Number(event.target.value))}
                  />
                </label>
              ) : null}
              <button type="submit" className="btn-ghost ml-auto py-1.5" disabled={busy}>
                <PlusIcon className="h-3.5 w-3.5" />
                {busy ? 'Creating…' : 'Create invite'}
              </button>
            </div>
            {error ? <p className="mt-2 text-[12px] text-rose-300">{error}</p> : null}
          </form>
        ) : null}

        {manager ? (
          <div>
            <p className="mb-2 flex items-center justify-between text-[12px] font-semibold text-slate-200">
              <span>Invite links</span>
              <span className="text-[10px] font-normal text-slate-500">
                {invites.filter((invite) => invite.status === 'active').length} active
              </span>
            </p>
            <div className="space-y-1.5">
              {invitesQuery.isPending ? (
                <p className="py-3 text-center text-[12px] text-slate-500">Loading invites…</p>
              ) : invites.length === 0 ? (
                <p className="rounded-lg border border-white/5 bg-ink-950/30 px-3 py-3 text-center text-[12px] text-slate-500">
                  No invites yet.
                </p>
              ) : (
                invites.map((invite) => {
                  const active = invite.status === 'active' && !invite.expired && !invite.exhausted;
                  return (
                    <div
                      key={invite.id}
                      className="rounded-xl border border-white/5 bg-ink-950/30 px-3 py-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-[12px] text-slate-300">
                            {invite.email ?? 'Shareable link'} · {roleLabel(invite.role)}
                          </p>
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            {invite.status === 'accepted'
                              ? 'Accepted'
                              : active
                                ? `${invite.usedCount}/${invite.maxUses} uses · expires ${shortDate(invite.expiresAt)}`
                                : invite.status === 'revoked'
                                  ? 'Revoked'
                                  : 'Expired or used up'}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          {invite.status === 'active' ? (
                            <>
                              <button
                                type="button"
                                className="btn-icon h-7 w-7"
                                title="Copy invite link"
                                onClick={() => void copyLink(invite.link)}
                              >
                                <LinkIcon className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                className="btn-icon h-7 w-7"
                                title="Resend / extend invite"
                                onClick={async () => {
                                  try {
                                    await api.resendInvite(invite.id);
                                    await refresh();
                                    push('success', 'Invite extended');
                                  } catch (err) {
                                    push('error', err instanceof ApiError ? err.message : 'Could not resend.');
                                  }
                                }}
                              >
                                <SparkIcon className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                className="btn-icon h-7 w-7 hover:text-rose-300"
                                title="Revoke invite"
                                onClick={async () => {
                                  try {
                                    await api.revokeInvite(invite.id);
                                    await refresh();
                                    push('success', 'Invite revoked');
                                  } catch (err) {
                                    push('error', err instanceof ApiError ? err.message : 'Could not revoke.');
                                  }
                                }}
                              >
                                <TrashIcon className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        {!owner && !workspace.isPersonal ? (
          <button type="button" className="btn-ghost w-full hover:text-rose-200" onClick={leave}>
            Leave workspace
          </button>
        ) : null}
      </div>
    </Modal>
  );
}

/* ------------------------------- share modal ------------------------------- */

function ShareModal({ board, onClose }: { board: Board; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { push } = useToast();
  const [expiresInDays, setExpiresInDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shareQuery = useQuery({
    queryKey: ['share', board.id],
    queryFn: () => api.getShare(board.id),
  });
  const share: BoardShare | null = shareQuery.data ?? null;

  const copy = async (token: string) => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/share/${token}`);
      push('success', 'Public link copied');
    } catch {
      push('error', 'Copy failed — select the link manually.');
    }
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.createShare(board.id, expiresInDays);
      await queryClient.invalidateQueries({ queryKey: ['share', board.id] });
      push('success', 'Public link ready');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create a share link.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.revokeShare(board.id);
      await queryClient.invalidateQueries({ queryKey: ['share', board.id] });
      push('success', 'Public link revoked');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not revoke the link.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Public link"
      description={`Read-only access to “${board.name}” for anyone with the URL.`}
    >
      <div className="space-y-4">
        {shareQuery.isPending ? (
          <p className="py-6 text-center text-sm text-slate-500">Checking link…</p>
        ) : shareQuery.isError ? (
          <p className="text-sm text-rose-300">Could not load the current share link.</p>
        ) : share && share.active ? (
          <>
            <div className="rounded-xl border border-indigo-400/25 bg-indigo-500/10 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                Anyone with this link can view
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <code className="min-w-0 flex-1 select-all truncate rounded-lg bg-ink-950/50 px-2 py-1.5 text-[11px] text-indigo-100">
                  {`${window.location.origin}/share/${share.token}`}
                </code>
                <button type="button" className="btn-icon" title="Copy link" onClick={() => void copy(share.token)}>
                  <LinkIcon className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">
                {share.expiresAt ? `Expires ${shortDate(share.expiresAt)}` : 'No expiry'} · created{' '}
                {relativeTime(share.createdAt)}
              </p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <a
                href={`/share/${share.token}`}
                target="_blank"
                rel="noreferrer"
                className="btn-ghost"
              >
                Preview
              </a>
              <button type="button" className="btn-ghost text-rose-300" onClick={revoke} disabled={busy}>
                {busy ? 'Working…' : 'Revoke link'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-400">
              No active link. Anyone with a link — even without an account — can open a read-only
              view. Private boards can be shared this way.
            </p>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                Expiry
              </span>
              <select
                className="field"
                value={expiresInDays ?? ''}
                onChange={(event) =>
                  setExpiresInDays(event.target.value ? Number(event.target.value) : null)
                }
              >
                <option value="">Never</option>
                <option value={7}>7 days</option>
                <option value={30}>30 days</option>
                <option value={90}>90 days</option>
              </select>
            </label>
            <button type="button" className="btn-primary w-full" onClick={create} disabled={busy}>
              {busy ? 'Creating…' : 'Create public link'}
            </button>
          </>
        )}

        {error ? <p className="text-[13px] text-rose-300">{error}</p> : null}
      </div>
    </Modal>
  );
}
