import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Avatar } from './Avatar';
import { Logo } from './Logo';
import { LogOutIcon, MenuIcon, SearchIcon, SettingsIcon, ShieldIcon, XIcon } from './icons';

export function AppHeader({ showSearch = true }: { showSearch?: boolean }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [q, setQ] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  // Navigating from the sheet should always dismiss it.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const query = q.trim();
    if (!query) return;
    setMenuOpen(false);
    navigate(`/search?q=${encodeURIComponent(query)}`);
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <header className="sticky top-0 z-30 border-b border-white/5 bg-ink-950/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 sm:px-8 sm:py-3.5">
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

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2 md:ml-0">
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

          <div className="hidden items-center gap-1.5 sm:gap-2 md:flex">
            {user?.role === 'admin' ? (
              <Link
                to="/admin"
                className="btn-icon"
                title="Admin dashboard"
                aria-label="Admin dashboard"
              >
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

          <button
            type="button"
            className="btn-icon md:hidden"
            aria-label="Open menu"
            aria-expanded={menuOpen}
            aria-controls="app-header-sheet"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <XIcon className="h-5 w-5" /> : <MenuIcon className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {menuOpen ? (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button
            type="button"
            className="absolute inset-0 h-full w-full bg-ink-950/70 backdrop-blur-sm"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
          />
          <nav
            id="app-header-sheet"
            className="absolute inset-x-0 top-0 max-h-[90dvh] overflow-y-auto rounded-b-3xl border-b border-white/10 bg-ink-950 px-5 pb-6 pt-4 shadow-2xl shadow-ink-950"
          >
            <div className="flex items-center justify-between">
              <Logo />
              <button
                type="button"
                className="btn-icon"
                aria-label="Close menu"
                onClick={() => setMenuOpen(false)}
              >
                <XIcon className="h-5 w-5" />
              </button>
            </div>

            {showSearch ? (
              <form onSubmit={submit} className="relative mt-5">
                <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  className="field py-2.5 pl-9"
                  value={q}
                  onChange={(event) => setQ(event.target.value)}
                  placeholder="Search cards across boards…"
                  aria-label="Search cards"
                />
              </form>
            ) : null}

            <div className="mt-4 grid gap-1">
              <Link
                to="/"
                className="flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] font-medium text-slate-200 transition hover:bg-white/5"
              >
                <MenuIcon className="h-4 w-4 text-slate-500" />
                All boards
              </Link>
              <Link
                to="/search"
                className="flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] font-medium text-slate-200 transition hover:bg-white/5"
              >
                <SearchIcon className="h-4 w-4 text-slate-500" />
                Search
              </Link>
              <Link
                to="/profile"
                className="flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] font-medium text-slate-200 transition hover:bg-white/5"
              >
                <SettingsIcon className="h-4 w-4 text-slate-500" />
                Profile settings
              </Link>
              {user?.role === 'admin' ? (
                <Link
                  to="/admin"
                  className="flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] font-medium text-slate-200 transition hover:bg-white/5"
                >
                  <ShieldIcon className="h-4 w-4 text-slate-500" />
                  Admin dashboard
                </Link>
              ) : null}
            </div>

            <div className="mt-4 flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
              <Avatar
                name={user?.displayName ?? 'You'}
                seed={user?.id}
                color={user?.avatarColor}
                size="sm"
              />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-200">
                {user?.displayName}
              </span>
              <button
                type="button"
                className="btn-ghost shrink-0"
                onClick={handleLogout}
                title="Sign out"
              >
                <LogOutIcon className="h-4 w-4" />
                <span>Sign out</span>
              </button>
            </div>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
