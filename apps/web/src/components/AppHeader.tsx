import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Avatar } from './Avatar';
import { Logo } from './Logo';
import { LogOutIcon, SearchIcon, SettingsIcon, ShieldIcon } from './icons';

export function AppHeader({ showSearch = true }: { showSearch?: boolean }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const query = q.trim();
    if (!query) return;
    navigate(`/search?q=${encodeURIComponent(query)}`);
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <header className="sticky top-0 z-30 border-b border-white/5 bg-ink-950/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-5 py-3.5 sm:px-8">
        <Logo />

        {showSearch ? (
          <form onSubmit={submit} className="relative ml-auto hidden w-64 md:block lg:w-80">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              className="field py-2 pl-9"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="Search cards across boards…"
              aria-label="Search cards"
            />
          </form>
        ) : (
          <div className="ml-auto" />
        )}

        <div className="flex items-center gap-1.5 sm:gap-2">
          {showSearch ? (
            <button
              type="button"
              className="btn-icon md:hidden"
              aria-label="Search"
              onClick={() => navigate('/search')}
            >
              <SearchIcon className="h-4 w-4" />
            </button>
          ) : null}

          {user?.role === 'admin' ? (
            <Link to="/admin" className="btn-icon" title="Admin dashboard" aria-label="Admin dashboard">
              <ShieldIcon className="h-4 w-4" />
            </Link>
          ) : null}

          <Link
            to="/profile"
            className="flex items-center gap-2 rounded-full border border-white/10 bg-white/5 py-1 pl-1 pr-3 transition hover:bg-white/10"
            title="Profile settings"
          >
            <Avatar
              name={user?.displayName ?? 'You'}
              seed={user?.id}
              color={user?.avatarColor}
              size="xs"
            />
            <span className="hidden max-w-[9rem] truncate text-sm font-medium text-slate-200 sm:inline">
              {user?.displayName}
            </span>
            <SettingsIcon className="h-3.5 w-3.5 text-slate-500" />
          </Link>

          <button type="button" className="btn-ghost" onClick={handleLogout} title="Sign out">
            <LogOutIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
