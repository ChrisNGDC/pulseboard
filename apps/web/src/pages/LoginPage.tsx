import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Logo } from '../components/Logo';
import { SparkIcon, UsersIcon, WifiIcon } from '../components/icons';
import { Avatar } from '../components/Avatar';

type Mode = 'login' | 'register';

const FEATURES = [
  {
    icon: WifiIcon,
    title: 'Live by default',
    body: 'Cards, comments and presence stream over a board-scoped WebSocket.',
  },
  {
    icon: UsersIcon,
    title: 'Built for two tabs',
    body: 'Sign in as two local accounts and watch every move land instantly.',
  },
  {
    icon: SparkIcon,
    title: 'No lost edits',
    body: 'Versioned cards reject stale writes and show you the latest state.',
  },
];

function BoardPreview() {
  const columns = [
    { title: 'Backlog', tone: 'from-slate-400/60 to-slate-500/40', cards: [70, 90, 55] },
    { title: 'In progress', tone: 'from-indigo-400/70 to-violet-500/50', cards: [85, 60] },
    { title: 'Ship it', tone: 'from-emerald-400/70 to-cyan-500/50', cards: [65, 80, 50] },
  ];

  return (
    <div className="relative">
      <div className="absolute -inset-6 rounded-[2rem] bg-gradient-to-br from-indigo-500/20 via-transparent to-cyan-400/10 blur-2xl" />
      <div className="glass relative grid grid-cols-3 gap-3 rounded-2xl p-4">
        {columns.map((column, index) => (
          <div key={column.title} className="rounded-xl bg-white/[0.03] p-2.5">
            <div className="mb-2 flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full bg-gradient-to-r ${column.tone}`} />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {column.title}
              </span>
            </div>
            <div className="space-y-1.5">
              {column.cards.map((width, cardIndex) => (
                <div
                  key={cardIndex}
                  className="rounded-lg border border-white/5 bg-ink-800/80 p-2"
                  style={{ animationDelay: `${index * 90 + cardIndex * 60}ms` }}
                >
                  <div className={`h-1.5 rounded-full bg-gradient-to-r ${column.tone}`} style={{ width: `${width}%` }} />
                  <div className="mt-1.5 h-1 w-2/3 rounded-full bg-white/10" />
                  <div className="mt-1 h-1 w-1/2 rounded-full bg-white/5" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="glass absolute -bottom-4 -right-3 flex items-center gap-2 rounded-xl px-3 py-2 text-[11px] text-slate-300 sm:-right-6">
        <Avatar name="Ana Torres" size="xs" />
        <Avatar name="Ben Okafor" size="xs" className="-ml-3" />
        <span className="font-medium">2 viewing</span>
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 live-dot" />
      </div>
    </div>
  );
}

export default function LoginPage() {
  const { user, login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const inviteToken = params.get('invite') ?? undefined;
  const initialState = (location.state as { from?: string } | null)?.from;
  const from = initialState ?? '/';

  const configQuery = useQuery({ queryKey: ['auth-config'], queryFn: api.authConfig });
  const config = configQuery.data;

  const [mode, setMode] = useState<Mode>(
    inviteToken || params.get('mode') === 'register' ? 'register' : 'login',
  );
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (inviteToken) setMode('register');
  }, [inviteToken]);

  if (user) return <Navigate to={from} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        await login({ username, password });
        if (inviteToken) {
          await api.acceptInvite(inviteToken);
          navigate('/', { replace: true });
          return;
        }
      } else {
        await register({
          username,
          displayName: displayName || username,
          password,
          email: email.trim() || undefined,
          inviteToken,
        });
        navigate(inviteToken ? '/' : from, { replace: true });
        return;
      }
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-dvh overflow-hidden">
      <div className="grid-noise pointer-events-none absolute inset-0" />

      <div className="relative mx-auto grid min-h-dvh max-w-6xl items-center gap-16 px-6 py-12 lg:grid-cols-[1.05fr_0.95fr] lg:px-10">
        <div className="animate-fade-up hidden lg:block">
          <Logo />
          <h1 className="mt-10 max-w-lg text-4xl font-semibold leading-[1.1] tracking-tight text-white">
            A kanban board with a{' '}
            <span className="bg-gradient-to-r from-indigo-300 via-violet-300 to-cyan-300 bg-clip-text text-transparent">
              pulse
            </span>
            .
          </h1>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-slate-400">
            Realtime columns, live presence and versioned cards â€” running entirely on your
            machine with SQLite and WebSockets.
          </p>

          <div className="mt-10">
            <BoardPreview />
          </div>

          <div className="mt-12 grid max-w-lg gap-4">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <div key={title} className="flex gap-3">
                <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5">
                  <Icon className="h-4 w-4 text-indigo-300" />
                </span>
                <div>
                  <p className="text-sm font-medium text-slate-200">{title}</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-slate-500">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="animate-fade-up w-full max-w-md justify-self-center lg:justify-self-end">
          <div className="mb-8 flex justify-center lg:hidden">
            <Logo />
          </div>

          <div className="glass relative rounded-2xl p-7 shadow-2xl shadow-ink-950/60">
            <div className="absolute inset-x-8 -top-px h-px bg-gradient-to-r from-transparent via-indigo-400/60 to-transparent" />

            <div className="mb-6 flex rounded-xl border border-white/10 bg-ink-950/50 p-1 text-sm">
              {(['login', 'register'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setMode(value);
                    setError(null);
                  }}
                  className={`flex-1 rounded-lg px-3 py-2 font-medium transition ${
                    mode === value
                      ? 'bg-white/10 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {value === 'login' ? 'Sign in' : 'Create account'}
                </button>
              ))}
            </div>

            <h2 className="text-xl font-semibold text-white">
              {mode === 'login' ? 'Welcome back' : 'Start a board'}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              {mode === 'login'
                ? 'Sign in to pick up where the team left off.'
                : 'Create a local account â€” no email or password reset needed.'}
            </p>

            {config && !config.registrationOpen && mode === 'register' && !inviteToken ? (
              <p className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                Registration is closed. Ask an administrator for an account or an invite link.
              </p>
            ) : null}

            {inviteToken ? (
              <p className="mt-4 rounded-lg border border-indigo-400/25 bg-indigo-500/10 px-3 py-2 text-sm text-indigo-200">
                You are joining via an invite link. Create an account (or sign in) to accept it.
              </p>
            ) : null}

            <form className="mt-6 space-y-4" onSubmit={submit}>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Username
                </span>
                <input
                  className="field"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="ana"
                  required
                  minLength={3}
                  maxLength={32}
                />
              </label>

              {mode === 'register' ? (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Display name
                  </span>
                  <input
                    className="field"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    autoComplete="name"
                    placeholder="Ana Torres"
                    maxLength={60}
                  />
                </label>
              ) : null}

              {mode === 'register' ? (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Email <span className="normal-case text-slate-500">(optional — used for invites)</span>
                  </span>
                  <input
                    className="field"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    placeholder="ana@example.com"
                    maxLength={200}
                  />
                </label>
              ) : null}

              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Password
                </span>
                <input
                  className="field"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder={mode === 'login' ? 'â€¢â€¢â€¢â€¢â€¢â€¢â€¢â€¢' : 'At least 8 characters'}
                  required
                  minLength={mode === 'register' ? 8 : 1}
                />
              </label>

              {error ? (
                <p className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                  {error}
                </p>
              ) : null}

              <button type="submit" className="btn-primary w-full" disabled={busy}>
                {busy
                  ? 'Workingâ€¦'
                  : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
            </form>

            <div className="mt-6 rounded-xl border border-white/5 bg-ink-950/40 p-3 text-[12px] leading-relaxed text-slate-500">
              <span className="font-medium text-slate-400">Demo accounts</span> (after{' '}
              <code className="rounded bg-white/5 px-1 py-0.5 text-slate-300">npm run seed</code>):
              <br />
              <code className="text-slate-300">admin</code> /{' '}
              <code className="text-slate-300">password123</code>
              {' · '}
              <code className="text-slate-300">ana</code> /{' '}
              <code className="text-slate-300">password123</code>
              {' · '}
              <code className="text-slate-300">ben</code> /{' '}
              <code className="text-slate-300">password123</code>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
