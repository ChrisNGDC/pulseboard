import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Logo } from '../components/Logo';
import { AlertIcon, ClockIcon, UsersIcon } from '../components/icons';
import { shortDate } from '../lib/format';

export default function InvitePage() {
  const { token = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { push } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const previewQuery = useQuery({
    queryKey: ['invite-preview', token],
    queryFn: () => api.previewInvite(token),
    enabled: Boolean(token),
    retry: false,
  });

  const preview = previewQuery.data;
  const invite = preview?.invite;
  const workspace = invite?.workspace;
  const usable = Boolean(preview?.usable && !preview.workspaceArchived && invite?.status === 'active');

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.acceptInvite(token);
      push(
        'success',
        result.alreadyMember ? 'You are already a member' : 'Invite accepted — welcome aboard',
      );
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not accept this invite.');
    } finally {
      setBusy(false);
    }
  };

  const loginLink = `/login?invite=${encodeURIComponent(token)}${
    invite?.email ? `&email=${encodeURIComponent(invite.email)}` : ''
  }&mode=register`;

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center px-6 py-12">
      <div className="grid-noise pointer-events-none absolute inset-0" />
      <div className="relative w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Logo />
        </div>

        <div className="glass animate-fade-up rounded-2xl p-7 shadow-2xl shadow-ink-950/60">
          {previewQuery.isPending ? (
            <div className="space-y-3">
              <div className="h-5 w-2/3 animate-pulse rounded-full bg-white/10" />
              <div className="h-3 w-full animate-pulse rounded-full bg-white/5" />
              <div className="h-10 animate-pulse rounded-xl bg-white/5" />
            </div>
          ) : previewQuery.isError || !invite ? (
            <div className="text-center">
              <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/20 bg-rose-500/10">
                <AlertIcon className="h-5 w-5 text-rose-300" />
              </span>
              <h1 className="mt-4 text-xl font-semibold text-white">Invite unavailable</h1>
              <p className="mt-2 text-sm text-slate-400">
                This invite link is invalid, expired, revoked, or has reached its use limit. Ask a
                workspace admin for a fresh link.
              </p>
              <Link to="/login" className="btn-ghost mt-5 w-full">
                Go to sign in
              </Link>
            </div>
          ) : (
            <>
              <span
                className="flex h-11 w-11 items-center justify-center rounded-xl text-lg font-semibold text-white"
                style={{ backgroundColor: workspace?.color ?? '#6366f1' }}
              >
                {workspace?.icon || (workspace?.name?.[0] ?? 'W').toUpperCase()}
              </span>
              <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.22em] text-indigo-300/80">
                Workspace invite
              </p>
              <h1 className="mt-1 text-xl font-semibold text-white">
                Join {workspace?.name ?? 'this workspace'}
              </h1>
              <p className="mt-2 text-sm text-slate-400">
                You have been invited as{' '}
                <span className="font-medium text-slate-200">{invite.role}</span>
                {invite.email ? (
                  <>
                    {' '}
                    for <span className="text-slate-200">{invite.email}</span>
                  </>
                ) : null}
                .
              </p>

              <div className="mt-5 space-y-2 rounded-xl border border-white/5 bg-ink-950/40 p-3 text-[13px] text-slate-400">
                <p className="flex items-center gap-2">
                  <UsersIcon className="h-4 w-4 text-slate-500" />
                  {invite.usedCount} of {invite.maxUses} uses
                </p>
                <p className="flex items-center gap-2">
                  <ClockIcon className="h-4 w-4 text-slate-500" />
                  Expires {shortDate(invite.expiresAt)}
                </p>
              </div>

              {!usable ? (
                <p className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                  {preview?.workspaceArchived
                    ? 'This workspace is archived, so it is not accepting new members.'
                    : 'This invite is no longer usable.'}
                </p>
              ) : null}

              {error ? (
                <p className="mt-4 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                  {error}
                </p>
              ) : null}

              <div className="mt-6 space-y-2">
                {user ? (
                  user.mustChangePassword ? (
                    <>
                      <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                        Change your temporary password before accepting this invite.
                      </p>
                      <Link to="/change-password" className="btn-primary w-full">
                        Change password
                      </Link>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary w-full"
                      onClick={accept}
                      disabled={busy || !usable}
                    >
                      {busy ? 'Joining…' : 'Accept invite'}
                    </button>
                  )
                ) : (
                  <>
                    <Link
                      to={loginLink}
                      className={`btn-primary w-full ${!usable ? 'pointer-events-none opacity-50' : ''}`}
                    >
                      Create an account to join
                    </Link>
                    <Link
                      to={`/login?invite=${encodeURIComponent(token)}`}
                      className="btn-ghost w-full"
                    >
                      I already have an account
                    </Link>
                  </>
                )}
              </div>
              <p className="mt-4 text-center text-[12px] text-slate-500">
                Signed in as a different account? Sign out first, then reopen this link.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
