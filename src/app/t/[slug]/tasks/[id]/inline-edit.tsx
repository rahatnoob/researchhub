// =============================================================
// INLINE EDITING on the task page.
// =============================================================
"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { cn } from "@/components/ui";
import { updateTaskField, type InlineField } from "../actions";

const LABEL: Record<InlineField, string> = { title: "Title", assigneeId: "Assignee", priority: "Priority", dueDate: "Due date", startDate: "Start date" };

function useInlineField(tenantSlug: string, taskId: string, field: InlineField, serverValue: string) {
  const toast = useToast();
  const [value, setOptimistic] = useOptimistic(serverValue);
  const [pending, startTransition] = useTransition();
  function save(next: string) {
    if (next === serverValue) return;
    startTransition(async () => {
      setOptimistic(next);
      const result = await updateTaskField(tenantSlug, taskId, field, next);
      if (result.error) toast.error(result.error);
      else toast.success(`${LABEL[field]} saved`);
    });
  }
  return { value, save, pending };
}

const inputClass =
  "rounded-md border border-slate-300 bg-surface px-2 py-1 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none disabled:opacity-60";

export function InlineTitle({ tenantSlug, taskId, title }: { tenantSlug: string; taskId: string; title: string }) {
  const { value, save, pending } = useInlineField(tenantSlug, taskId, "title", title);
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
  tenantSlug: string;
  taskId: string;
  assigneeId: string;
  priority: string;
  dueDate: string;
  members: { id: string; name: string }[];
};

export function InlineAssignee({
  tenantSlug,
  taskId,
  assigneeId,
  members,
}: Pick<DetailsProps, "tenantSlug" | "taskId" | "assigneeId" | "members">) {
  const { value, save, pending } = useInlineField(tenantSlug, taskId, "assigneeId", assigneeId);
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

export function InlinePriority({
  tenantSlug,
  taskId,
  priority,
}: Pick<DetailsProps, "tenantSlug" | "taskId" | "priority">) {
  const { value, save, pending } = useInlineField(tenantSlug, taskId, "priority", priority);
  return (
    <select aria-label="Priority" value={value} disabled={pending} onChange={(e) => save(e.target.value)} className={inputClass}>
      <option value="low">Low</option>
      <option value="medium">Medium</option>
      <option value="high">High</option>
    </select>
  );
}

export function InlineDueDate({
  tenantSlug,
  taskId,
  dueDate,
}: Pick<DetailsProps, "tenantSlug" | "taskId" | "dueDate">) {
  const { value, save, pending } = useInlineField(tenantSlug, taskId, "dueDate", dueDate);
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

export function InlineStartDate({
  tenantSlug,
  taskId,
  startDate,
}: {
  tenantSlug: string;
  taskId: string;
  startDate: string;
}) {
  const { value, save, pending } = useInlineField(tenantSlug, taskId, "startDate", startDate);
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
