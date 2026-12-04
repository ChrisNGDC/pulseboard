import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Board } from '@pulseboard/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { avatarGradient, shortDate } from '../lib/format';
import { Avatar } from '../components/Avatar';
import { Logo } from '../components/Logo';
import { Modal, ConfirmDialog } from '../components/Modal';
import {
  BoardIcon,
  ChevronLeftIcon,
  LogOutIcon,
  PencilIcon,
  PlusIcon,
  SparkIcon,
  TrashIcon,
} from '../components/icons';

function BoardPreview({ board }: { board: Board }) {
  const gradient = avatarGradient(board.id);
  const widths = [
    [72, 48, 64],
    [58, 80],
    [66, 42],
  ];

  return (
    <div className="grid grid-cols-3 gap-2">
      {widths.map((cards, columnIndex) => (
        <div key={columnIndex} className="space-y-1.5 rounded-lg bg-white/[0.03] p-1.5">
          <div className={`h-1 w-8 rounded-full bg-gradient-to-r ${gradient} opacity-70`} />
          {cards.map((width, index) => (
            <div key={index} className="rounded-md border border-white/5 bg-ink-800/70 p-1.5">
              <div className="h-1 rounded-full bg-white/15" style={{ width: `${width}%` }} />
              <div className="mt-1 h-1 w-1/2 rounded-full bg-white/5" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function BoardsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push } = useToast();

  const boardsQuery = useQuery({ queryKey: ['boards'], queryFn: api.listBoards });

  const [dialog, setDialog] = useState<{ mode: 'create' } | { mode: 'rename'; board: Board } | null>(
    null,
  );
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Board | null>(null);
  const [deleting, setDeleting] = useState(false);

  const errorMessage = (error: unknown) =>
    error instanceof ApiError ? error.message : 'Something went wrong';

  const openCreate = () => {
    setName('');
    setDialog({ mode: 'create' });
  };

  const openRename = (board: Board) => {
    setName(board.name);
    setDialog({ mode: 'rename', board });
  };

  const submitDialog = async (event: FormEvent) => {
    event.preventDefault();
    if (!dialog) return;
    const trimmed = name.trim();
    if (!trimmed) return;

    setBusy(true);
    try {
      if (dialog.mode === 'create') {
        const board = await api.createBoard(trimmed);
        queryClient.setQueryData<Board[]>(['boards'], (old) => [...(old ?? []), board]);
        push('success', `Board “${board.name}” created`);
      } else {
        const previous = queryClient.getQueryData<Board[]>(['boards']);
        queryClient.setQueryData<Board[]>(['boards'], (old) =>
          old?.map((b) => (b.id === dialog.board.id ? { ...b, name: trimmed } : b)),
        );
        try {
          const board = await api.renameBoard(dialog.board.id, trimmed);
          queryClient.setQueryData<Board[]>(['boards'], (old) =>
            old?.map((b) => (b.id === board.id ? board : b)),
          );
        } catch (error) {
          if (previous) queryClient.setQueryData(['boards'], previous);
          throw error;
        }
      }
      setDialog(null);
    } catch (error) {
      push('error', errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    const previous = queryClient.getQueryData<Board[]>(['boards']);
    queryClient.setQueryData<Board[]>(['boards'], (old) =>
      old?.filter((b) => b.id !== pendingDelete.id),
    );
    try {
      await api.deleteBoard(pendingDelete.id);
      queryClient.removeQueries({ queryKey: ['board', pendingDelete.id] });
      queryClient.removeQueries({ queryKey: ['activity', pendingDelete.id] });
      push('success', 'Board deleted');
      setPendingDelete(null);
    } catch (error) {
      if (previous) queryClient.setQueryData(['boards'], previous);
      push('error', errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const boards = boardsQuery.data ?? [];

  return (
    <div className="relative min-h-dvh">
      <div className="grid-noise pointer-events-none absolute inset-0 h-64 opacity-60" />

      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Logo />
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/5 py-1 pl-1 pr-3">
            <Avatar name={user?.displayName ?? 'You'} seed={user?.id} size="xs" />
            <span className="max-w-[10rem] truncate text-sm font-medium text-slate-200">
              {user?.displayName}
            </span>
          </div>
          <button type="button" className="btn-ghost" onClick={handleLogout}>
            <LogOutIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      <main className="relative mx-auto max-w-6xl px-6 pb-20">
        <div className="flex flex-wrap items-end justify-between gap-4 pt-6">
          <div className="animate-fade-up">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-indigo-300/80">
              Workspace
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">Your boards</h1>
            <p className="mt-2 max-w-lg text-sm text-slate-400">
              Open a board to collaborate live, or spin up a fresh one. Every account on this
              machine can be signed in from a second browser window.
            </p>
          </div>
          <button type="button" className="btn-primary" onClick={openCreate}>
            <PlusIcon className="h-4 w-4" />
            New board
          </button>
        </div>

        {boardsQuery.isPending ? (
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-56 animate-pulse rounded-2xl border border-white/5 bg-white/[0.03]" />
            ))}
          </div>
        ) : boardsQuery.isError ? (
          <div className="mt-10 rounded-2xl border border-rose-500/20 bg-rose-500/5 p-8 text-center">
            <p className="text-sm text-rose-200">Could not load boards.</p>
            <button type="button" className="btn-ghost mt-4" onClick={() => boardsQuery.refetch()}>
              Try again
            </button>
          </div>
        ) : boards.length === 0 ? (
          <div className="animate-fade-up mt-10 overflow-hidden rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-14 text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5">
              <BoardIcon className="h-7 w-7 text-indigo-300" />
            </span>
            <h2 className="mt-5 text-lg font-semibold text-white">No boards yet</h2>
            <p className="mx-auto mt-2 max-w-sm text-sm text-slate-400">
              Create your first board, then add lists and cards. Seed data adds a shared demo
              board for both accounts.
            </p>
            <button type="button" className="btn-primary mt-6" onClick={openCreate}>
              <PlusIcon className="h-4 w-4" />
              Create a board
            </button>
          </div>
        ) : (
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {boards.map((board, index) => (
              <div
                key={board.id}
                className="animate-fade-up group relative flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-white/[0.035] p-5 transition hover:-translate-y-0.5 hover:border-indigo-400/30 hover:bg-white/[0.05] hover:shadow-2xl hover:shadow-indigo-950/40"
                style={{ animationDelay: `${index * 45}ms` }}
              >
                <Link
                  to={`/b/${board.id}`}
                  className="absolute inset-0 z-0"
                  aria-label={`Open board ${board.name}`}
                />
                <div className="pointer-events-none relative z-10 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-[15px] font-semibold text-white">{board.name}</h2>
                    <p className="mt-0.5 text-[11px] uppercase tracking-wider text-slate-500">
                      Created {shortDate(board.createdAt)}
                    </p>
                  </div>
                  <div className="pointer-events-auto flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      className="btn-icon"
                      title="Rename board"
                      onClick={() => openRename(board)}
                    >
                      <PencilIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon hover:text-rose-300"
                      title="Delete board"
                      onClick={() => setPendingDelete(board)}
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="pointer-events-none relative z-10 mt-6">
                  <BoardPreview board={board} />
                </div>

                <div className="pointer-events-none relative z-10 mt-5 flex items-center justify-between text-[12px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <SparkIcon className="h-3.5 w-3.5 text-indigo-300" />
                    Realtime board
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-indigo-300 opacity-0 transition group-hover:opacity-100">
                    Open
                    <ChevronLeftIcon className="h-3.5 w-3.5 rotate-180" />
                  </span>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={openCreate}
              className="flex min-h-[15rem] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-white/12 bg-white/[0.015] text-slate-500 transition hover:border-indigo-400/40 hover:bg-indigo-500/[0.04] hover:text-indigo-300"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5">
                <PlusIcon className="h-5 w-5" />
              </span>
              <span className="text-sm font-medium">New board</span>
            </button>
          </div>
        )}
      </main>

      <Modal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog?.mode === 'rename' ? 'Rename board' : 'Create a board'}
        description={
          dialog?.mode === 'rename'
            ? 'Everyone viewing this board keeps their place.'
            : 'Give it a name — you can rename it later.'
        }
      >
        <form onSubmit={submitDialog} className="space-y-4">
          <input
            className="field"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Product launch"
            autoFocus
            maxLength={80}
            required
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>
              {busy ? 'Saving…' : dialog?.mode === 'rename' ? 'Save name' : 'Create board'}
            </button>
          </div>
        </form>
      </Modal>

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
