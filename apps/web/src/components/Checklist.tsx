import { useState, type FormEvent } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ChecklistItem } from '@pulseboard/shared';
import { CheckIcon, GripIcon, ListChecksIcon, PlusIcon, TrashIcon } from './icons';

interface ChecklistProps {
  items: ChecklistItem[];
  readOnly?: boolean;
  onAdd: (title: string) => Promise<void>;
  onToggle: (itemId: string, done: boolean) => void;
  onRename: (itemId: string, title: string) => void;
  onDelete: (itemId: string) => void;
  onMove: (itemId: string, prevItemId: string | null, nextItemId: string | null) => void;
}

function ChecklistRow({
  item,
  readOnly = false,
  onToggle,
  onRename,
  onDelete,
}: {
  item: ChecklistItem;
  readOnly?: boolean;
  onToggle: (itemId: string, done: boolean) => void;
  onRename: (itemId: string, title: string) => void;
  onDelete: (itemId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: readOnly,
  });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.title);

  const commit = () => {
    const title = draft.trim();
    setEditing(false);
    if (title && title !== item.title) onRename(item.id, title);
    else setDraft(item.title);
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`group/item flex items-start gap-1.5 rounded-lg px-1 py-1 ${
        isDragging ? 'bg-white/[0.04] opacity-70' : 'hover:bg-white/[0.02]'
      }`}
    >
      {readOnly ? null : (
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="mt-1 cursor-grab touch-none rounded p-0.5 text-slate-700 opacity-0 transition hover:text-slate-400 group-hover/item:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
          title="Drag to reorder"
          aria-label={`Reorder ${item.title}`}
        >
          <GripIcon className="h-3 w-3" />
        </button>
      )}

      <button
        type="button"
        role="checkbox"
        aria-checked={item.done}
        aria-label={item.done ? `Mark “${item.title}” not done` : `Mark “${item.title}” done`}
        disabled={readOnly}
        onClick={() => onToggle(item.id, !item.done)}
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
          item.done
            ? 'border-emerald-400/60 bg-emerald-400/20 text-emerald-300'
            : 'border-white/20 text-transparent hover:border-indigo-400/50'
        } ${readOnly ? 'cursor-default' : ''}`}
      >
        <CheckIcon className="h-2.5 w-2.5" />
      </button>

      {editing && !readOnly ? (
        <input
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            }
            if (event.key === 'Escape') {
              setDraft(item.title);
              setEditing(false);
            }
          }}
          maxLength={200}
          aria-label="Checklist item"
          className="min-w-0 flex-1 rounded border border-indigo-400/40 bg-ink-950/70 px-1.5 py-0.5 text-[12px] text-slate-200 outline-none"
        />
      ) : readOnly ? (
        <span
          className={`min-w-0 flex-1 break-words px-0.5 text-left text-[12px] leading-relaxed ${
            item.done ? 'text-slate-500 line-through' : 'text-slate-300'
          }`}
        >
          {item.title}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => {
            setDraft(item.title);
            setEditing(true);
          }}
          className={`min-w-0 flex-1 break-words px-0.5 text-left text-[12px] leading-relaxed transition ${
            item.done ? 'text-slate-500 line-through' : 'text-slate-300 hover:text-white'
          }`}
          title="Click to edit"
        >
          {item.title}
        </button>
      )}

      {readOnly ? null : (
        <button
          type="button"
          onClick={() => onDelete(item.id)}
          className="mt-0.5 rounded p-0.5 text-slate-700 opacity-0 transition hover:bg-rose-400/10 hover:text-rose-300 group-hover/item:opacity-100 focus-visible:opacity-100"
          aria-label={`Delete ${item.title}`}
        >
          <TrashIcon className="h-3 w-3" />
        </button>
      )}
    </li>
  );
}

export function Checklist({
  items,
  readOnly = false,
  onAdd,
  onToggle,
  onRename,
  onDelete,
  onMove,
}: ChecklistProps) {
  const [draft, setDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const done = items.filter((item) => item.done).length;
  const percent = items.length === 0 ? 0 : Math.round((done / items.length) * 100);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const title = draft.trim();
    if (!title || submitting) return;
    setSubmitting(true);
    try {
      await onAdd(title);
      setDraft('');
    } catch {
      // toast raised by the caller
    } finally {
      setSubmitting(false);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((item) => item.id === String(active.id));
    const newIndex = items.findIndex((item) => item.id === String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;

    const ordered = arrayMove(items, oldIndex, newIndex);
    const index = ordered.findIndex((item) => item.id === String(active.id));
    const prevItemId = index > 0 ? ordered[index - 1]!.id : null;
    const nextItemId = index < ordered.length - 1 ? ordered[index + 1]!.id : null;
    onMove(String(active.id), prevItemId, nextItemId);
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">
          <ListChecksIcon className="h-3.5 w-3.5" />
          Checklist
          <span className="font-normal normal-case tracking-normal text-slate-600">
            {done}/{items.length}
          </span>
        </p>
        {items.length > 0 ? (
          <span className="text-[10.5px] tabular-nums text-slate-600">{percent}%</span>
        ) : null}
      </div>

      {items.length > 0 ? (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-400 transition-all"
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext
          items={items.map((item) => item.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="mt-1.5 space-y-0.5">
            {items.map((item) => (
              <ChecklistRow
                key={item.id}
                item={item}
                readOnly={readOnly}
                onToggle={onToggle}
                onRename={onRename}
                onDelete={onDelete}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      {readOnly ? null : (
        <form onSubmit={submit} className="mt-2 flex items-center gap-1.5">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={200}
            placeholder="Add a subtask…"
            aria-label="New checklist item"
            className="field h-8 flex-1 px-2.5 py-1 text-[12px]"
          />
          <button
            type="submit"
            className="btn-ghost h-8 px-2.5 text-[11.5px]"
            disabled={submitting || !draft.trim()}
          >
            <PlusIcon className="h-3.5 w-3.5" />
            Add
          </button>
        </form>
      )}
    </div>
  );
}
