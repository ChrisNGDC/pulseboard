import { WifiIcon, WifiOffIcon } from './icons';

export type ConnectionStatus = 'connecting' | 'open' | 'closed';

const CONFIG: Record<
  ConnectionStatus,
  { label: string; dot: string; text: string; border: string }
> = {
  open: {
    label: 'Live',
    dot: 'bg-emerald-400 live-dot',
    text: 'text-emerald-300',
    border: 'border-emerald-500/20 bg-emerald-500/5',
  },
  connecting: {
    label: 'Connecting',
    dot: 'bg-amber-400 live-dot',
    text: 'text-amber-300',
    border: 'border-amber-500/20 bg-amber-500/5',
  },
  closed: {
    label: 'Offline',
    dot: 'bg-rose-400',
    text: 'text-rose-300',
    border: 'border-rose-500/20 bg-rose-500/5',
  },
};

export function ConnectionBadge({ status }: { status: ConnectionStatus }) {
  const config = CONFIG[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${config.border} ${config.text}`}
      title={
        status === 'open'
          ? 'Realtime connection active'
          : status === 'connecting'
            ? 'Reconnecting to the realtime server…'
            : 'Realtime disconnected — changes will sync when reconnected'
      }
    >
      <span className={`h-1.5 w-1.5 rounded-full ${config.dot}`} />
      {config.label}
      {status === 'open' ? (
        <WifiIcon className="ml-0.5 h-3 w-3 opacity-70" />
      ) : (
        <WifiOffIcon className="ml-0.5 h-3 w-3 opacity-70" />
      )}
    </span>
  );
}
