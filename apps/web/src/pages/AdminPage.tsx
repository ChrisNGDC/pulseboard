import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminStats, SignupMode } from '@pulseboard/shared';
import { api, ApiError, type DirectoryUser } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { AppHeader } from '../components/AppHeader';
import { Avatar } from '../components/Avatar';
import { Modal } from '../components/Modal';
import {
  AlertIcon,
  BoardIcon,
  CheckIcon,
  ClockIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  TrashIcon,
  UsersIcon,
  XIcon,
} from '../components/icons';
import { relativeTime } from '../lib/format';

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; user: DirectoryUser }
  | { kind: 'delete'; user: DirectoryUser }
  | { kind: 'temp'; user: DirectoryUser; tempPassword: string; heading: string }
  | null;

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** exponent).toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

const SIGNUP_COPY: Record<SignupMode, string> = {
  open: 'Anyone can create an account from the login page.',
  invite_only: 'Only people with a workspace invite can register.',
  closed: 'Registration is disabled. Admins create accounts manually.',
};

export default function AdminPage() {
  const { user: me } = useAuth();
  const { push } = useToast();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [sort, setSort] = useState('created');
  const [activeFilter, setActiveFilter] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteAction, setDeleteAction] = useState<'transfer' | 'delete'>('transfer');
  const [transferTo, setTransferTo] = useState('');

  const statsQuery = useQuery({ queryKey: ['admin-stats'], queryFn: api.adminStats });
  const settingsQuery = useQuery({ queryKey: ['admin-settings'], queryFn: api.adminSettings });

  const usersQuery = useQuery({
    queryKey: ['admin-users', appliedSearch, sort, activeFilter, page],
    queryFn: () =>
      api.adminUsers({
        q: appliedSearch || undefined,
        sort,
        page,
        pageSize: 15,
        active: activeFilter === 'true' || activeFilter === 'false' ? activeFilter : undefined,
      }),
  });

  const [signupMode, setSignupMode] = useState<SignupMode>('open');
  useEffect(() => {
    if (settingsQuery.data) setSignupMode(settingsQuery.data.signupMode);
  }, [settingsQuery.data]);

  const stats = statsQuery.data;
  const users = usersQuery.data?.users ?? [];
  const total = usersQuery.data?.total ?? 0;
  const pageSize = usersQuery.data?.pageSize ?? 15;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const deleteCandidatesQuery = useQuery({
    queryKey: ['admin-users', 'delete-candidates'],
    queryFn: () => api.adminUsers({ sort: 'displayName', pageSize: 100 }),
    enabled: dialog?.kind === 'delete',
  });

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] }),
    ]);
  };

  const openCreate = () => {
    setUsername('');
    setDisplayName('');
    setEmail('');
    setPassword('');
    setFormError(null);
    setDialog({ kind: 'create' });
  };

  const openEdit = (target: DirectoryUser) => {
    setDisplayName(target.displayName);
    setEmail(target.email ?? '');
    setIsActive(target.isActive);
    setFormError(null);
    setDialog({ kind: 'edit', user: target });
  };

  const openDelete = (target: DirectoryUser) => {
    setDeleteAction('transfer');
    setTransferTo('');
    setFormError(null);
    setDialog({ kind: 'delete', user: target });
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const result = await api.adminCreateUser({
        username: username.trim(),
        displayName: displayName.trim() || username.trim(),
        email: email.trim() || undefined,
        password: password.trim() || undefined,
      });
      await refresh();
      setDialog({
        kind: 'temp',
        user: { ...result.user, boardCount: 0 },
        tempPassword: result.tempPassword,
        heading: 'Account created',
      });
      push('success', `Created ${result.user.username}`);
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not create the account.');
    } finally {
      setBusy(false);
    }
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (dialog?.kind !== 'edit') return;
    setBusy(true);
    setFormError(null);
    try {
      await api.adminUpdateUser(dialog.user.id, {
        displayName: displayName.trim() || dialog.user.displayName,
        email: email.trim() ? email.trim() : null,
        isActive,
      });
      await refresh();
      setDialog(null);
      push('success', 'Account updated');
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not update the account.');
    } finally {
      setBusy(false);
    }
  };

  const submitDelete = async () => {
    if (dialog?.kind !== 'delete') return;
    if (deleteAction === 'transfer' && !transferTo) {
      setFormError('Choose an account to receive the content.');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      await api.adminDeleteUser(dialog.user.id, {
        action: deleteAction,
        transferToUserId: deleteAction === 'transfer' ? transferTo : undefined,
      });
      await refresh();
      setDialog(null);
      push('success', 'Account deleted');
    } catch (error) {
      setFormError(error instanceof ApiError ? error.message : 'Could not delete the account.');
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (target: DirectoryUser) => {
    try {
      const result = await api.adminResetPassword(target.id);
      setDialog({
        kind: 'temp',
        user: target,
        tempPassword: result.tempPassword,
        heading: 'Temporary password',
      });
    } catch (error) {
      push('error', error instanceof ApiError ? error.message : 'Could not reset the password.');
    }
  };

  const saveSignupMode = async (mode: SignupMode) => {
    setSignupMode(mode);
    try {
      await api.adminUpdateSettings(mode);
      await queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
      await queryClient.invalidateQueries({ queryKey: ['auth-config'] });
      push('success', 'Signup mode updated');
    } catch (error) {
      push('error', error instanceof ApiError ? error.message : 'Could not update signup mode.');
    }
  };

  const statCards = stats
    ? [
        { label: 'Users', value: String(stats.users), hint: `${stats.activeUsers} active`, icon: UsersIcon },
        { label: 'Workspaces', value: String(stats.workspaces), hint: 'all tenants', icon: BoardIcon },
        { label: 'Boards', value: String(stats.boards), hint: 'across workspaces', icon: BoardIcon },
        { label: 'Cards', value: String(stats.cards), hint: 'total', icon: CheckIcon },
        { label: 'Database', value: formatBytes(stats.databaseBytes), hint: 'Postgres database', icon: ShieldIcon },
        { label: 'Uptime', value: formatUptime(stats.uptimeSeconds), hint: 'since restart', icon: ClockIcon },
      ]
    : [];

  return (
    <div className="relative min-h-dvh">
      <div className="grid-noise pointer-events-none absolute inset-0 h-64 opacity-50" />
      <AppHeader />

      <main className="relative mx-auto max-w-7xl px-4 pb-20 pt-8 sm:px-6">
        <div className="animate-fade-up flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-indigo-300/80">
              Administration
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white">
              Instance dashboard
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Manage accounts, signup policy and inspect system health.
            </p>
          </div>
          <button type="button" className="btn-primary" onClick={openCreate}>
            <PlusIcon className="h-4 w-4" />
            New account
          </button>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {statsQuery.isPending
            ? Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="h-24 animate-pulse rounded-xl border border-white/5 bg-white/[0.03]" />
              ))
            : statCards.map(({ label, value, hint, icon: Icon }) => (
                <div key={label} className="rounded-xl border border-white/8 bg-white/[0.03] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {label}
                    </span>
                    <Icon className="h-3.5 w-3.5 text-indigo-300/80" />
                  </div>
                  <p className="mt-2 text-xl font-semibold text-white">{value}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>
                </div>
              ))}
        </div>

        <section className="mt-6 rounded-2xl border border-white/8 bg-white/[0.025] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Signup policy</h2>
              <p className="mt-0.5 text-[12px] text-slate-500">{SIGNUP_COPY[signupMode]}</p>
            </div>
            <div className="flex rounded-xl border border-white/10 bg-ink-950/50 p-1 text-[12px]">
              {(['open', 'invite_only', 'closed'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => saveSignupMode(mode)}
                  className={`rounded-lg px-3 py-1.5 font-medium capitalize transition ${
                    signupMode === mode
                      ? 'bg-white/10 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="mt-6 overflow-hidden rounded-2xl border border-white/8 bg-white/[0.025]">
          <div className="flex flex-wrap items-center gap-2 border-b border-white/5 p-4">
            <form
              className="relative min-w-[14rem] flex-1"
              onSubmit={(event) => {
                event.preventDefault();
                setAppliedSearch(search.trim());
                setPage(1);
              }}
            >
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                className="field py-2 pl-9"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search username, name or email…"
                aria-label="Search users"
              />
            </form>

            <select
              className="field w-auto py-2"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value);
                setPage(1);
              }}
              aria-label="Sort users"
            >
              <option value="created">Newest first</option>
              <option value="displayName">Name A–Z</option>
              <option value="username">Username A–Z</option>
              <option value="lastSeen">Recently active</option>
            </select>

            <select
              className="field w-auto py-2"
              value={activeFilter}
              onChange={(event) => {
                setActiveFilter(event.target.value);
                setPage(1);
              }}
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              <option value="true">Active only</option>
              <option value="false">Deactivated only</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/5 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3 font-semibold">Account</th>
                  <th className="px-4 py-3 font-semibold">Email</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Boards</th>
                  <th className="px-4 py-3 font-semibold">Last active</th>
                  <th className="px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {usersQuery.isPending ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      Loading accounts…
                    </td>
                  </tr>
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                      No accounts match these filters.
                    </td>
                  </tr>
                ) : (
                  users.map((target) => (
                    <tr key={target.id} className="border-b border-white/[0.04] last:border-0">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <Avatar
                            name={target.displayName}
                            seed={target.id}
                            color={target.avatarColor}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-100">
                              {target.displayName}
                              {target.id === me?.id ? (
                                <span className="ml-1.5 text-[10px] text-indigo-300">you</span>
                              ) : null}
                            </p>
                            <p className="truncate text-[11px] text-slate-500">@{target.username}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[13px] text-slate-400">{target.email ?? '—'}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`chip ${
                            target.role === 'admin'
                              ? 'border-indigo-400/30 bg-indigo-500/10 text-indigo-200'
                              : ''
                          }`}
                        >
                          {target.role === 'admin' ? 'Admin' : 'User'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 text-[12px] font-medium ${
                            target.isActive ? 'text-emerald-300' : 'text-slate-500'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              target.isActive ? 'bg-emerald-400' : 'bg-slate-600'
                            }`}
                          />
                          {target.isActive ? 'Active' : 'Deactivated'}
                        </span>
                        {target.mustChangePassword ? (
                          <p className="mt-0.5 text-[10px] text-amber-300/80">temp password</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-[13px] text-slate-400">{target.boardCount}</td>
                      <td className="px-4 py-3 text-[12px] text-slate-400">
                        {target.lastSeenAt ? relativeTime(target.lastSeenAt) : 'never'}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            className="btn-icon"
                            title="Reset password"
                            onClick={() => resetPassword(target)}
                          >
                            <ShieldIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            className="btn-icon"
                            title="Edit account"
                            onClick={() => openEdit(target)}
                          >
                            <PencilIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            className="btn-icon hover:text-rose-300 disabled:opacity-30"
                            title="Delete account"
                            disabled={target.id === me?.id}
                            onClick={() => openDelete(target)}
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 px-4 py-3 text-[12px] text-slate-500">
            <span>
              {total === 0
                ? '0 accounts'
                : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn-ghost px-2.5 py-1.5"
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </button>
              <span>
                Page {page} / {pageCount}
              </span>
              <button
                type="button"
                className="btn-ghost px-2.5 py-1.5"
                disabled={page >= pageCount}
                onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              >
                Next
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Create account */}
      <Modal
        open={dialog?.kind === 'create'}
        onClose={() => setDialog(null)}
        title="Create an account"
        description="The user signs in with a temporary password and is asked to change it."
      >
        <form className="space-y-3" onSubmit={submitCreate}>
          <input
            className="field"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="Username"
            autoCapitalize="none"
            spellCheck={false}
            minLength={3}
            maxLength={32}
            required
            autoFocus
          />
          <input
            className="field"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Display name"
            maxLength={60}
          />
          <input
            className="field"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Email (optional)"
            maxLength={200}
          />
          <input
            className="field"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Temporary password (blank = generate)"
            minLength={6}
            maxLength={72}
          />
          {formError ? <p className="text-[13px] text-rose-300">{formError}</p> : null}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? 'Creating…' : 'Create account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit account */}
      <Modal
        open={dialog?.kind === 'edit'}
        onClose={() => setDialog(null)}
        title="Edit account"
        description={dialog?.kind === 'edit' ? `@${dialog.user.username}` : undefined}
      >
        <form className="space-y-3" onSubmit={submitEdit}>
          <input
            className="field"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Display name"
            maxLength={60}
            required
          />
          <input
            className="field"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Email (optional)"
            maxLength={200}
          />
          <label className="flex items-center justify-between rounded-xl border border-white/10 bg-ink-950/40 px-3.5 py-2.5">
            <span className="text-sm text-slate-300">Account is active</span>
            <button
              type="button"
              role="switch"
              aria-checked={isActive}
              onClick={() => setIsActive((value) => !value)}
              className={`relative h-6 w-11 rounded-full transition ${
                isActive ? 'bg-emerald-500/80' : 'bg-slate-600'
              }`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${
                  isActive ? 'left-[1.4rem]' : 'left-0.5'
                }`}
              />
            </button>
          </label>
          {dialog?.kind === 'edit' && dialog.user.id === me?.id && !isActive ? (
            <p className="flex items-center gap-1.5 text-[12px] text-amber-300">
              <AlertIcon className="h-3.5 w-3.5" /> You cannot deactivate your own account.
            </p>
          ) : null}
          {formError ? <p className="text-[13px] text-rose-300">{formError}</p> : null}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={busy || (dialog?.kind === 'edit' && dialog.user.id === me?.id && !isActive)}
            >
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete account */}
      <Modal
        open={dialog?.kind === 'delete'}
        onClose={() => setDialog(null)}
        title="Delete account?"
        description={
          dialog?.kind === 'delete'
            ? `@${dialog.user.username} will lose access immediately.`
            : undefined
        }
      >
        <div className="space-y-3">
          <div className="space-y-2">
            <label className="flex cursor-pointer gap-2 rounded-xl border border-white/10 bg-ink-950/40 p-3">
              <input
                type="radio"
                name="delete-action"
                checked={deleteAction === 'transfer'}
                onChange={() => setDeleteAction('transfer')}
                className="mt-0.5 accent-indigo-400"
              />
              <span>
                <span className="block text-sm font-medium text-slate-200">
                  Transfer content to another account
                </span>
                <span className="mt-0.5 block text-[12px] text-slate-500">
                  Boards and workspaces they own move to the chosen user.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer gap-2 rounded-xl border border-white/10 bg-ink-950/40 p-3">
              <input
                type="radio"
                name="delete-action"
                checked={deleteAction === 'delete'}
                onChange={() => setDeleteAction('delete')}
                className="mt-0.5 accent-rose-400"
              />
              <span>
                <span className="block text-sm font-medium text-slate-200">
                  Delete their content
                </span>
                <span className="mt-0.5 block text-[12px] text-slate-500">
                  Permanently removes owned boards and workspaces.
                </span>
              </span>
            </label>
          </div>

          {deleteAction === 'transfer' ? (
            <select
              className="field"
              value={transferTo}
              onChange={(event) => setTransferTo(event.target.value)}
              aria-label="Transfer content to"
            >
              <option value="">Choose an account…</option>
              {(deleteCandidatesQuery.data?.users ?? [])
                .filter((candidate) => dialog?.kind === 'delete' && candidate.id !== dialog.user.id)
                .map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.displayName} (@{candidate.username})
                  </option>
                ))}
            </select>
          ) : null}

          {formError ? <p className="text-[13px] text-rose-300">{formError}</p> : null}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-ghost" onClick={() => setDialog(null)} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-xl bg-rose-500/90 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
              onClick={submitDelete}
              disabled={busy}
            >
              <XIcon className="h-4 w-4" />
              {busy ? 'Deleting…' : 'Delete account'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Temp password */}
      <Modal
        open={dialog?.kind === 'temp'}
        onClose={() => setDialog(null)}
        title={dialog?.kind === 'temp' ? dialog.heading : ''}
        description="Share this password securely. It will only be shown once."
      >
        {dialog?.kind === 'temp' ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-400">
              Temporary password for{' '}
              <span className="font-medium text-slate-200">@{dialog.user.username}</span>:
            </p>
            <div className="flex items-center gap-2 rounded-xl border border-indigo-400/25 bg-indigo-500/10 px-3.5 py-3">
              <code className="flex-1 select-all text-base font-semibold tracking-wide text-indigo-100">
                {dialog.tempPassword}
              </code>
              <button
                type="button"
                className="btn-icon"
                title="Copy password"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(dialog.tempPassword);
                    push('success', 'Password copied');
                  } catch {
                    push('error', 'Copy failed — select the password manually.');
                  }
                }}
              >
                <CheckIcon className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[12px] text-slate-500">
              The account must change this password at next sign-in.
            </p>
            <button type="button" className="btn-primary w-full" onClick={() => setDialog(null)}>
              Done
            </button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
