import { useState, type FormEvent } from 'react';
import { PALETTE, type Label } from '@pulseboard/shared';
import { Modal, ConfirmDialog } from './Modal';
import { PlusIcon, TagIcon, TrashIcon, XIcon } from './icons';

interface LabelSettingsProps {
  open: boolean;
  labels: Label[];
  onClose: () => void;
  onCreate: (name: string, color: string) => Promise<void>;
  onUpdate: (labelId: string, name: string, color: string) => Promise<void>;
  onDelete: (labelId: string) => Promise<void>;
}

function PalettePicker({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (hex: string) => void;
  label: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={label}>
      {PALETTE.map((color) => (
        <button
          key={color.id}
          type="button"
          role="radio"
          aria-checked={value === color.hex}
          aria-label={color.name}
          title={color.name}
          onClick={() => onChange(color.hex)}
          className={`h-5 w-5 rounded-full transition ${
            value === color.hex
              ? 'ring-2 ring-white/80 ring-offset-2 ring-offset-ink-900'
              : 'opacity-80 hover:opacity-100'
          }`}
          style={{ backgroundColor: color.hex }}
        />
      ))}
    </div>
  );
}

export function LabelSettings({ open, labels, onClose, onCreate, onUpdate, onDelete }: LabelSettingsProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState(PALETTE[0]!.hex);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(PALETTE[4]!.hex);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<Label | null>(null);

  const startEdit = (label: Label) => {
    setEditingId(label.id);
    setDraftName(label.name);
    setDraftColor(label.color);
  };

  const saveEdit = async () => {
    const name = draftName.trim();
    if (!editingId || !name || busy) return;
    setBusy(true);
    try {
      await onUpdate(editingId, name, draftColor);
      setEditingId(null);
    } catch {
      // toast raised by the caller
    } finally {
      setBusy(false);
    }
  };

  const submitNew = async (event: FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await onCreate(name, newColor);
      setNewName('');
    } catch {
      // toast raised by the caller
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    try {
      await onDelete(deleting.id);
      setDeleting(null);
      if (editingId === deleting.id) setEditingId(null);
    } catch {
      // toast raised by the caller
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Board labels"
      description="Labels are shared by everyone on this board. Pick a name and a color."
    >
      <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
        {labels.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center">
            <TagIcon className="mx-auto h-6 w-6 text-slate-600" />
            <p className="mt-2 text-[12.5px] text-slate-400">No labels yet</p>
            <p className="mt-1 text-[11.5px] text-slate-600">Add the first one below.</p>
          </div>
        ) : (
          labels.map((label) => (
            <div
              key={label.id}
              className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5"
            >
              {editingId === label.id ? (
                <div className="space-y-2">
                  <input
                    autoFocus
                    value={draftName}
                    onChange={(event) => setDraftName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void saveEdit();
                      if (event.key === 'Escape') setEditingId(null);
                    }}
                    maxLength={40}
                    className="field px-2.5 py-1.5 text-[13px]"
                    aria-label="Label name"
                  />
                  <PalettePicker value={draftColor} onChange={setDraftColor} label="Label color" />
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setDeleting(label)}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11.5px] font-medium text-rose-300/80 transition hover:bg-rose-400/10 hover:text-rose-200"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                      Delete
                    </button>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        className="btn-ghost px-2.5 py-1 text-[11.5px]"
                        onClick={() => setEditingId(null)}
                        disabled={busy}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn-primary px-2.5 py-1 text-[11.5px]"
                        onClick={() => void saveEdit()}
                        disabled={busy || !draftName.trim()}
                      >
                        {busy ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => startEdit(label)}
                  className="flex w-full items-center justify-between gap-2 text-left"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: label.color }}
                    />
                    <span className="truncate text-[13px] font-medium text-slate-200">{label.name}</span>
                  </span>
                  <span className="text-[10.5px] text-slate-600">Edit</span>
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <form onSubmit={submitNew} className="mt-3 space-y-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
        <div className="flex items-center gap-2">
          <span
            className="h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: newColor }}
          />
          <input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="New label name…"
            maxLength={40}
            className="field px-2.5 py-1.5 text-[13px]"
            aria-label="New label name"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PalettePicker value={newColor} onChange={setNewColor} label="New label color" />
          <button
            type="submit"
            className="btn-primary px-3 py-1.5 text-[11.5px]"
            disabled={busy || !newName.trim()}
          >
            <PlusIcon className="h-3.5 w-3.5" />
            Add label
          </button>
        </div>
      </form>

      <div className="mt-4 flex justify-end">
        <button type="button" className="btn-ghost" onClick={onClose}>
          <XIcon className="h-4 w-4" />
          Close
        </button>
      </div>

      <ConfirmDialog
        open={!!deleting}
        title={deleting ? `Delete “${deleting.name}”?` : 'Delete label?'}
        description="The label is removed from every card on this board. Cards themselves are not affected."
        confirmLabel="Delete label"
        busy={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
      />
    </Modal>
  );
}
