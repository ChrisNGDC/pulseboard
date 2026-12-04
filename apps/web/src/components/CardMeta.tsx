import type { CardAssignee, Label } from '@pulseboard/shared';
import { daysUntil, dueStatus, todayDateString } from '@pulseboard/shared';
import { Avatar } from './Avatar';
import { CheckIcon, ClockIcon } from './icons';
import { dueDateLabel } from '../lib/format';

export function LabelPill({ label, className = '' }: { label: Label; className?: string }) {
  return (
    <span
      title={label.name}
      className={`inline-flex max-w-[7.5rem] items-center truncate rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${className}`}
      style={{
        backgroundColor: `${label.color}1f`,
        borderColor: `${label.color}59`,
        color: label.color,
      }}
    >
      {label.name}
    </span>
  );
}

export function ColorBar({ color }: { color: string | null }) {
  if (!color) return null;
  return (
    <span
      aria-hidden="true"
      className="absolute inset-y-0 left-0 w-[3px] rounded-l-xl"
      style={{ backgroundColor: color }}
    />
  );
}

const DUE_TONES: Record<string, string> = {
  overdue: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
  today: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  soon: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  later: 'border-white/10 bg-white/[0.04] text-slate-400',
};

export function DueBadge({
  dueDate,
  className = '',
}: {
  dueDate: string | null;
  className?: string;
}) {
  if (!dueDate) return null;
  const today = todayDateString();
  const status = dueStatus(dueDate, today);
  const days = daysUntil(dueDate, today);
  return (
    <span
      title={`Due ${dueDate}`}
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums ${DUE_TONES[status] ?? DUE_TONES.later} ${className}`}
    >
      <ClockIcon className="h-2.5 w-2.5" />
      {dueDateLabel(dueDate, days)}
    </span>
  );
}

export function ChecklistProgress({
  total,
  done,
  className = '',
}: {
  total: number;
  done: number;
  className?: string;
}) {
  if (total === 0) return null;
  const pct = Math.round((done / total) * 100);
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[10px] font-medium tabular-nums ${
        done === total ? 'text-emerald-300/90' : 'text-slate-400'
      } ${className}`}
      title={`${done} of ${total} checklist items done`}
    >
      <CheckIcon className="h-3 w-3" />
      {done}/{total}
      <span className="h-1 w-8 overflow-hidden rounded-full bg-white/10">
        <span
          className={`block h-full rounded-full ${done === total ? 'bg-emerald-400' : 'bg-indigo-400'}`}
          style={{ width: `${pct}%` }}
        />
      </span>
    </span>
  );
}

export function AssigneeStack({
  assignees,
  max = 3,
  size = 'xs',
}: {
  assignees: CardAssignee[];
  max?: number;
  size?: 'xs' | 'sm';
}) {
  if (assignees.length === 0) return null;
  const shown = assignees.slice(0, max);
  const extra = assignees.length - shown.length;
  return (
    <span
      className="flex items-center -space-x-1.5"
      title={`Assigned: ${assignees.map((a) => a.displayName).join(', ')}`}
    >
      {shown.map((assignee) => (
        <Avatar
          key={assignee.id}
          name={assignee.displayName}
          seed={assignee.id}
          size={size}
          className="ring-ink-850"
        />
      ))}
      {extra > 0 ? (
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-ink-700 text-[9px] font-semibold text-slate-300 ring-2 ring-ink-850">
          +{extra}
        </span>
      ) : null}
    </span>
  );
}

export function EditingMarker({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-emerald-400/10 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-300"
      title={`${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} editing this card`}
    >
      <span className="live-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
      {names[0]}
      {names.length > 1 ? ` +${names.length - 1}` : ''}
    </span>
  );
}
