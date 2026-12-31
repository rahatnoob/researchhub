// The task's checklist. Ticks show at once (useOptimistic); if
// the server refuses, the tick is undone and the reason shown as a toast.
"use client";

import { useActionState, useOptimistic, useState, useTransition } from "react";
import { useToast, useResultToast } from "@/components/toast";
import { Button, FormMessage, cn } from "@/components/ui";
import { addChecklistItem, deleteChecklistItem, moveChecklistItem, setChecklistItemDone, updateChecklistItemText } from "./actions";

type Item = { id: string; text: string; done: boolean };

export function Checklist({
  tenantSlug,
  taskId,
  items,
  canEdit,
}: {
  tenantSlug: string;
  taskId: string;
  items: Item[];
  canEdit: boolean;
}) {
  const toast = useToast();
  const [shown, setDone] = useOptimistic(items, (state, change: { id: string; done: boolean }) =>
    state.map((i) => (i.id === change.id ? { ...i, done: change.done } : i)),
  );
  const [, startTransition] = useTransition();
  const [state, addAction, adding] = useActionState(addChecklistItem, undefined);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  useResultToast(state, { inlineErrors: true });
  const done = shown.filter((i) => i.done).length;

  const run = (fn: () => Promise<{ error?: string }>) =>
    startTransition(async () => {
      const result = await fn();
      if (result.error) toast.error(result.error);
    });

  const saveEdit = (itemId: string) =>
    startTransition(async () => {
      const result = await updateChecklistItemText(tenantSlug, itemId, editingText);
      if (result.error) {
        toast.error(result.error);
      } else {
        setEditingId(null);
        toast.success("Item updated");
      }
    });

  return (
    <div>
      <h2 className="font-semibold text-slate-900">
        Checklist {shown.length > 0 && <span className="font-normal text-slate-500">({done}/{shown.length})</span>}
      </h2>
      {shown.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">No checklist items{canEdit ? " yet. Break the task into small steps below." : "."}</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100" aria-label="Checklist">
          {shown.map((item, i) => (
            <li key={item.id} className="flex items-center gap-2 py-1.5">
              <input
                type="checkbox"
                checked={item.done}
                disabled={!canEdit}
                aria-label={item.text}
                onChange={(e) => {
                  const next = e.currentTarget.checked;
                  startTransition(async () => {
                    setDone({ id: item.id, done: next });
                    const result = await setChecklistItemDone(tenantSlug, item.id, next);
                    if (result.error) toast.error(result.error);
                  });
                }}
                className="size-4 shrink-0 accent-indigo-600"
              />
              {editingId === item.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveEdit(item.id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-1.5"
                >
                  <label htmlFor={`checklist-edit-${item.id}`} className="sr-only">
                    Edit checklist item
                  </label>
                  <input
                    id={`checklist-edit-${item.id}`}
                    value={editingText}
                    onChange={(e) => setEditingText(e.target.value)}
                    maxLength={200}
                    required
                    autoFocus
                    className="min-w-0 flex-1 rounded border border-slate-300 bg-surface px-2 py-0.5 text-sm text-slate-900"
                  />
                  <Button type="submit" className="px-2 py-0.5 text-xs">
                    Save
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setEditingId(null)} className="px-2 py-0.5 text-xs">
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <span className={cn("min-w-0 flex-1 text-sm break-words", item.done ? "text-slate-400 line-through" : "text-slate-800")}>{item.text}</span>
                  {canEdit && (
                    <span className="flex shrink-0 gap-0.5">
                      <IconButton
                        label={`Edit "${item.text}"`}
                        onClick={() => {
                          setEditingId(item.id);
                          setEditingText(item.text);
                        }}
                      >
                        Edit
                      </IconButton>
                      <IconButton label={`Move "${item.text}" up`} disabled={i === 0} onClick={() => run(() => moveChecklistItem(tenantSlug, item.id, "up"))}>
                        ↑
                      </IconButton>
                      <IconButton label={`Move "${item.text}" down`} disabled={i === shown.length - 1} onClick={() => run(() => moveChecklistItem(tenantSlug, item.id, "down"))}>
                        ↓
                      </IconButton>
                      <IconButton label={`Delete "${item.text}"`} onClick={() => run(() => deleteChecklistItem(tenantSlug, item.id))}>
                        ✕
                      </IconButton>
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form action={addAction} className="mt-3 flex flex-wrap items-start gap-2">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="taskId" value={taskId} />
          <div className="min-w-0 flex-1">
            <label htmlFor="checklist-text" className="sr-only">
              New checklist item
            </label>
            <input
              id="checklist-text"
              name="text"
              maxLength={200}
              required
              placeholder="Add an item…"
              defaultValue={state?.values?.text}
              className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 shadow-xs"
            />
            <FormMessage error={state?.errors?.text?.[0] ?? state?.message} />
          </div>
          <Button type="submit" variant="secondary" disabled={adding} className="px-3 py-1.5">
            {adding ? "Adding..." : "Add item"}
          </Button>
        </form>
      )}
    </div>
  );
}

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30"
    >
      {children}
    </button>
  );
}
