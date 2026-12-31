// =============================================================
// KANBAN BOARD — four columns of task cards.
// Cards move by drag and drop, or with the small "Move to…" menu.
// =============================================================
"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { Initials, PriorityBadge, cn, formatDate } from "@/components/ui";
import { STATUS_LABEL, STATUS_ORDER, type TaskPriority, type TaskStatus } from "@/lib/task-rules";
import { moveTask, reorderTask } from "../../tasks/actions";

export type BoardTask = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
  overdue: boolean;
  assigneeName: string | null;
  milestoneTitle: string | null;
  allowed: TaskStatus[];
  canReorder: boolean;
  checklistDone: number;
  checklistTotal: number;
};

type Change = { type: "move"; id: string; status: TaskStatus } | { type: "reorder"; id: string; toIndex: number };

function applyChange(state: BoardTask[], change: Change): BoardTask[] {
  if (change.type === "move") {
    const moved = state.find((t) => t.id === change.id);
    if (!moved) return state;
    return [
      ...state.filter((t) => t.id !== change.id),
      { ...moved, status: change.status, overdue: change.status === "done" ? false : moved.overdue },
    ];
  }
  const task = state.find((t) => t.id === change.id);
  if (!task) return state;
  const column = state.filter((t) => t.status === task.status && t.id !== task.id);
  column.splice(Math.min(change.toIndex, column.length), 0, task);
  return [...state.filter((t) => t.status !== task.status), ...column];
}

export function KanbanBoard({ tenantSlug, tasks }: { tenantSlug: string; tasks: BoardTask[] }) {
  const [shown, apply] = useOptimistic(tasks, applyChange);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [dragOver, setDragOver] = useState<TaskStatus | null>(null);

  function move(id: string, status: TaskStatus) {
    const task = shown.find((t) => t.id === id);
    if (!task || task.status === status) return;
    setError(null);
    startTransition(async () => {
      apply({ type: "move", id, status });
      const result = await moveTask(tenantSlug, id, status);
      if (result.error) setError(result.error);
    });
  }

  function reorder(id: string, toIndex: number) {
    const task = shown.find((t) => t.id === id);
    if (!task) return;
    const index = shown.filter((t) => t.status === task.status).findIndex((t) => t.id === id);
    if (index === toIndex) return;
    setError(null);
    startTransition(async () => {
      apply({ type: "reorder", id, toIndex });
      const result = await reorderTask(tenantSlug, id, toIndex);
      if (result.error) setError(result.error);
    });
  }

  function dropOnCard(draggedId: string, target: BoardTask, targetIndex: number) {
    const dragged = shown.find((t) => t.id === draggedId);
    if (!dragged) return;
    if (dragged.status === target.status) {
      if (dragged.canReorder) reorder(draggedId, targetIndex);
    } else {
      move(draggedId, target.status);
    }
  }

  return (
    <div>
      {error && (
        <div role="alert" className="mb-3 rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {STATUS_ORDER.map((status) => {
          const column = shown.filter((t) => t.status === status);
          return (
            <section
              key={status}
              aria-labelledby={`col-${status}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(status);
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(null);
                move(e.dataTransfer.getData("text/plain"), status);
              }}
              className={cn(
                "flex min-h-40 flex-col rounded-lg border bg-slate-50 p-3 transition-colors",
                dragOver === status ? "border-indigo-400 bg-indigo-50" : "border-slate-200",
              )}
            >
              <h3 id={`col-${status}`} className="mb-3 flex items-center justify-between text-sm font-semibold text-slate-700">
                {STATUS_LABEL[status]}
                <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-slate-500 ring-1 ring-slate-200">
                  {column.length}
                </span>
              </h3>
              {column.length === 0 ? (
                <p className="rounded-md border border-dashed border-slate-300 px-3 py-6 text-center text-xs text-slate-400">
                  No tasks
                </p>
              ) : (
                <ul className="space-y-2">
                  {column.map((t, i) => (
                    <TaskCard
                      key={t.id}
                      tenantSlug={tenantSlug}
                      task={t}
                      index={i}
                      last={i === column.length - 1}
                      onMove={move}
                      onReorder={reorder}
                      onDropCard={(draggedId) => dropOnCard(draggedId, t, i)}
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function TaskCard({
  tenantSlug,
  task,
  index,
  last,
  onMove,
  onReorder,
  onDropCard,
}: {
  tenantSlug: string;
  task: BoardTask;
  index: number;
  last: boolean;
  onMove: (id: string, status: TaskStatus) => void;
  onReorder: (id: string, toIndex: number) => void;
  onDropCard: (draggedId: string) => void;
}) {
  const canDrag = task.allowed.length > 0 || task.canReorder;
  const canUp = task.canReorder && index > 0;
  const canDown = task.canReorder && !last;
  return (
    <li
      draggable={canDrag}
      data-task-card={task.title}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", task.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDrop={(e) => {
        const draggedId = e.dataTransfer.getData("text/plain");
        if (!draggedId || draggedId === task.id) return;
        e.preventDefault();
        e.stopPropagation();
        onDropCard(draggedId);
      }}
      className={cn("rounded-md border border-slate-200 bg-surface p-3 shadow-xs", canDrag && "cursor-grab active:cursor-grabbing")}
    >
      <Link href={`/t/${tenantSlug}/tasks/${task.id}`} className="block text-sm font-medium text-slate-900 hover:text-indigo-700">
        {task.title}
      </Link>
      {task.milestoneTitle && <p className="mt-0.5 text-xs text-slate-500">{task.milestoneTitle}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <PriorityBadge priority={task.priority} />
        {task.dueDate && (
          <span className={cn("text-xs", task.overdue ? "font-medium text-rose-600" : "text-slate-500")}>
            {task.overdue ? "Overdue · " : "Due "}
            {formatDate(task.dueDate)}
          </span>
        )}
        {task.checklistTotal > 0 && (
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-xs font-medium",
              task.checklistDone === task.checklistTotal ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600",
            )}
            aria-label={`Checklist ${task.checklistDone} of ${task.checklistTotal} done`}
          >
            ☑ {task.checklistDone}/{task.checklistTotal}
          </span>
        )}
        <span className="ml-auto">
          <Initials name={task.assigneeName} />
        </span>
      </div>
      {(task.allowed.length > 0 || canUp || canDown) && (
        <select
          aria-label={`Move "${task.title}" to`}
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (v === "up") onReorder(task.id, index - 1);
            else if (v === "down") onReorder(task.id, index + 1);
            else onMove(task.id, v as TaskStatus);
          }}
          className="mt-2 block w-full rounded-md border border-slate-200 bg-surface px-2 py-1 text-xs text-slate-600"
        >
          <option value="" disabled>
            Move to…
          </option>
          {canUp && <option value="up">Move up</option>}
          {canDown && <option value="down">Move down</option>}
          {task.allowed.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      )}
    </li>
  );
}
