import { Link } from 'react-router-dom';
import { ActivityIcon } from './icons';

export function Logo({ compact = false, to = '/' }: { compact?: boolean; to?: string }) {
  return (
    <Link to={to} className="group flex items-center gap-3" aria-label="Pulseboard home">
      <span className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-cyan-400 p-[2px] shadow-lg shadow-indigo-950/50 transition group-hover:shadow-indigo-900/70">
        <span className="flex h-full w-full items-center justify-center rounded-[10px] bg-ink-950/85">
          <ActivityIcon className="h-5 w-5 text-cyan-300" />
        </span>
      </span>
      {compact ? null : (
        <span className="text-[17px] font-semibold tracking-tight text-white">
          Pulseboard
          <span className="ml-1.5 align-middle text-[10px] font-medium uppercase tracking-[0.18em] text-indigo-300/70">
            beta
          </span>
        </span>
      )}
    </Link>
  );
}
