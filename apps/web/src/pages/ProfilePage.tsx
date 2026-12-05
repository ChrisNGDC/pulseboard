import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { AppHeader } from '../components/AppHeader';
import { Avatar } from '../components/Avatar';
import { ShieldIcon } from '../components/icons';
import { shortDate } from '../lib/format';

const AVATAR_COLORS = [
  '#6366f1',
  '#8b5cf6',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#64748b',
];

export default function ProfilePage() {
  const { user, updateUser } = useAuth();
  const { push } = useToast();

  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [avatarColor, setAvatarColor] = useState<string | null>(user?.avatarColor ?? null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  if (!user) return null;

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    setProfileBusy(true);
    setProfileError(null);
    try {
      const updated = await api.updateProfile({
        displayName: displayName.trim() || user.displayName,
        email: email.trim() ? email.trim() : null,
        avatarColor,
      });
      updateUser(updated);
      push('success', 'Profile updated');
    } catch (error) {
      setProfileError(error instanceof ApiError ? error.message : 'Could not save your profile.');
    } finally {
      setProfileBusy(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (newPassword.length < 8) {
      setPasswordError('Use at least 8 characters.');
      return;
    }
    if (newPassword !== confirm) {
      setPasswordError('The new passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      const updated = await api.changePassword({ currentPassword, newPassword });
      updateUser(updated);
      setCurrentPassword('');
      setNewPassword('');
      setConfirm('');
      push('success', 'Password changed');
    } catch (error) {
      setPasswordError(error instanceof ApiError ? error.message : 'Could not change your password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <div className="relative min-h-dvh">
      <div className="grid-noise pointer-events-none absolute inset-0 h-64 opacity-50" />
      <AppHeader />

      <main className="relative mx-auto max-w-4xl px-6 pb-20 pt-8">
        <div className="animate-fade-up">
          <Link to="/" className="text-[12px] font-medium text-indigo-300 hover:text-indigo-200">
            ← Back to boards
          </Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white">Your profile</h1>
          <p className="mt-1 text-sm text-slate-400">
            Update how you appear across boards, or change your password.
          </p>
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_0.85fr]">
          <section className="glass rounded-2xl p-6">
            <div className="flex items-center gap-4">
              <Avatar
                name={displayName || user.displayName}
                seed={user.id}
                color={avatarColor}
                size="lg"
              />
              <div>
                <p className="text-lg font-semibold text-white">{displayName || user.displayName}</p>
                <p className="text-[12px] text-slate-500">
                  @{user.username} · joined {shortDate(user.createdAt)}
                </p>
              </div>
            </div>

            <form className="mt-6 space-y-4" onSubmit={saveProfile}>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Display name
                </span>
                <input
                  className="field"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  maxLength={60}
                  required
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Email <span className="normal-case text-slate-500">(used for invites)</span>
                </span>
                <input
                  className="field"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  maxLength={200}
                />
              </label>

              <div>
                <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Avatar color
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAvatarColor(null)}
                    className={`h-8 rounded-lg border px-2.5 text-[11px] font-medium transition ${
                      avatarColor === null
                        ? 'border-indigo-400/60 bg-indigo-500/15 text-indigo-200'
                        : 'border-white/10 bg-white/5 text-slate-400 hover:bg-white/10'
                    }`}
                  >
                    Gradient
                  </button>
                  {AVATAR_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={`Use color ${color}`}
                      onClick={() => setAvatarColor(color)}
                      className={`h-8 w-8 rounded-full ring-2 ring-offset-2 ring-offset-ink-900 transition ${
                        avatarColor === color ? 'ring-white/70' : 'ring-transparent hover:ring-white/30'
                      }`}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>

              {profileError ? (
                <p className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                  {profileError}
                </p>
              ) : null}

              <button type="submit" className="btn-primary" disabled={profileBusy}>
                {profileBusy ? 'Saving…' : 'Save profile'}
              </button>
            </form>
          </section>

          <div className="space-y-6">
            <section className="glass rounded-2xl p-6">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldIcon className="h-4 w-4 text-indigo-300" />
                Change password
              </h2>
              <form className="mt-4 space-y-3" onSubmit={changePassword}>
                <input
                  className="field"
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  placeholder="Current password"
                  autoComplete="current-password"
                  required
                />
                <input
                  className="field"
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="New password (8+ characters)"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
                <input
                  className="field"
                  type="password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  placeholder="Confirm new password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                />
                {passwordError ? (
                  <p className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                    {passwordError}
                  </p>
                ) : null}
                <button type="submit" className="btn-ghost w-full" disabled={passwordBusy}>
                  {passwordBusy ? 'Updating…' : 'Update password'}
                </button>
              </form>
            </section>

            <section className="rounded-2xl border border-white/8 bg-white/[0.02] p-5 text-[12px] text-slate-500">
              <p className="font-medium text-slate-400">Account details</p>
              <dl className="mt-3 space-y-2">
                <div className="flex justify-between gap-3">
                  <dt>Username</dt>
                  <dd className="text-slate-300">@{user.username}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Global role</dt>
                  <dd className="text-slate-300">{user.role === 'admin' ? 'Administrator' : 'Member'}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Last active</dt>
                  <dd className="text-slate-300">
                    {user.lastSeenAt ? shortDate(user.lastSeenAt) : '—'}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
