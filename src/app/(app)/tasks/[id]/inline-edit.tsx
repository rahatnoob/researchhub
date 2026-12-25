// =============================================================
// INLINE EDITING on the task page: the title, assignee, priority and
// due date change in place, without opening the edit form.
//
// useOptimistic shows the new value at once. If the server refuses
// (no permission, invalid value), the transition ends with the old
// server value, so the field rolls back, and an error toast explains why.
// =============================================================
"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { cn } from "@/components/ui";
import { updateTaskField, type InlineField } from "../actions";

const LABEL: Record<InlineField, string> = { title: "Title", assigneeId: "Assignee", priority: "Priority", dueDate: "Due date", startDate: "Start date" };

function useInlineField(taskId: string, field: InlineField, serverValue: string) {
  const toast = useToast();
  const [value, setOptimistic] = useOptimistic(serverValue);
  const [pending, startTransition] = useTransition();
  function save(next: string) {
    if (next === serverValue) return;
    startTransition(async () => {
      setOptimistic(next);
      const result = await updateTaskField(taskId, field, next);
      if (result.error) toast.error(result.error);
      else toast.success(`${LABEL[field]} saved`);
    });
  }
  return { value, save, pending };
}

const inputClass =
  "rounded-md border border-slate-300 bg-surface px-2 py-1 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none disabled:opacity-60";

export function InlineTitle({ taskId, title }: { taskId: string; title: string }) {
  const { value, save, pending } = useInlineField(taskId, "title", title);
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);

  if (editing) {
    return (
      <form
        className="min-w-0 flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          setEditing(false);
          if (!cancelled.current) save(String(new FormData(e.currentTarget).get("title") ?? "").trim());
        }}
      >
        <input
          name="title"
          aria-label="Task title"
          defaultValue={value}
          maxLength={200}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              cancelled.current = true;
              setEditing(false);
            }
          }}
          onBlur={(e) => e.currentTarget.form?.requestSubmit()}
          className={cn(inputClass, "w-full text-xl font-semibold")}
        />
      </form>
    );
  }
  return (
    <h1 className={cn("flex min-w-0 items-center gap-2 text-2xl font-semibold text-slate-900", pending && "opacity-70")}>
      <span className="min-w-0 break-words">{value}</span>
      <button
        type="button"
        onClick={() => {
          cancelled.current = false;
          setEditing(true);
        }}
        aria-label="Edit title"
        className="shrink-0 rounded-md p-1 text-base text-slate-400 hover:bg-slate-100 hover:text-slate-700"
      >
        ✎
      </button>
    </h1>
  );
}

type DetailsProps = {
  taskId: string;
  assigneeId: string;
  priority: string;
  dueDate: string; // "YYYY-MM-DD" or ""
  members: { id: string; name: string }[];
};

export function InlineAssignee({ taskId, assigneeId, members }: Pick<DetailsProps, "taskId" | "assigneeId" | "members">) {
  const { value, save, pending } = useInlineField(taskId, "assigneeId", assigneeId);
  return (
    <select aria-label="Assignee" value={value} disabled={pending} onChange={(e) => save(e.target.value)} className={inputClass}>
      <option value="">Unassigned</option>
      {members.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  );
}

export function InlinePriority({ taskId, priority }: Pick<DetailsProps, "taskId" | "priority">) {
  const { value, save, pending } = useInlineField(taskId, "priority", priority);
  return (
    <select aria-label="Priority" value={value} disabled={pending} onChange={(e) => save(e.target.value)} className={inputClass}>
      <option value="low">Low</option>
      <option value="medium">Medium</option>
      <option value="high">High</option>
    </select>
  );
}

export function InlineDueDate({ taskId, dueDate }: Pick<DetailsProps, "taskId" | "dueDate">) {
  const { value, save, pending } = useInlineField(taskId, "dueDate", dueDate);
  // Saved when you leave the field (typing a date fires many changes)
  return (
    <input
      type="date"
      aria-label="Due date"
      key={value}
      defaultValue={value}
      disabled={pending}
      onBlur={(e) => save(e.currentTarget.value)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={inputClass}
    />
  );
}

// The start date (where the bar starts on the timeline)
export function InlineStartDate({ taskId, startDate }: { taskId: string; startDate: string }) {
  const { value, save, pending } = useInlineField(taskId, "startDate", startDate);
  return (
    <input
      type="date"
      aria-label="Start date"
      key={value}
      defaultValue={value}
      disabled={pending}
      onBlur={(e) => save(e.currentTarget.value)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={inputClass}
    />
  );
}
