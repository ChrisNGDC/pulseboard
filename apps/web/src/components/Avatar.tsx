import type { Viewer } from '@pulseboard/shared';
import { avatarGradient, initials } from '../lib/format';

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZES: Record<AvatarSize, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-[11px]',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-lg',
};

export function Avatar({
  name,
  seed,
  size = 'md',
  color,
  className = '',
}: {
  name: string;
  seed?: string;
  size?: AvatarSize;
  color?: string | null;
  className?: string;
}) {
  return (
    <span
      title={name}
      style={color ? { backgroundColor: color } : undefined}
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full ${
        color ? '' : `bg-gradient-to-br ${avatarGradient(seed ?? name)}`
      } font-semibold text-white shadow-inner shadow-black/20 ring-2 ring-ink-900/70 ${SIZES[size]} ${className}`}
    >
      {initials(name)}
    </span>
  );
}

export function PresenceStack({
  viewers,
  max = 4,
}: {
  viewers: Viewer[];
  max?: number;
}) {
  if (viewers.length === 0) return null;
  const shown = viewers.slice(0, max);
  const extra = viewers.length - shown.length;

  return (
    <div
      className="flex items-center"
      title={`Viewing now: ${viewers.map((v) => v.displayName).join(', ')}`}
    >
      <div className="flex -space-x-2">
        {shown.map((viewer) => (
          <Avatar key={viewer.userId} name={viewer.displayName} seed={viewer.userId} size="xs" />
        ))}
        {extra > 0 ? (
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ink-700 text-[10px] font-semibold text-slate-300 ring-2 ring-ink-900/70">
            +{extra}
          </span>
        ) : null}
      </div>
      <span className="ml-2 hidden text-[11px] font-medium text-slate-400 sm:inline">
        {viewers.length} viewing
      </span>
    </div>
  );
}
