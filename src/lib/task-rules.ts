// =============================================================
// TASK RULES — plain functions with no database access, so both
// the server (to refuse bad moves) and the browser (to show only
// the allowed choices) use exactly the same rules.
// =============================================================

import type { TASK_PRIORITIES, TASK_STATUSES } from "@/db/schema";

export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

// Kanban column order
export const STATUS_ORDER: TaskStatus[] = ["todo", "in_progress", "in_review", "done"];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
};

export const PRIORITY_LABEL: Record<TaskPriority, string> = { low: "Low", medium: "Medium", high: "High" };

// Who is asking to move a task, from the task's point of view
export type TaskActor = {
  isManager: boolean; // admin or the group's supervisor
  isAssignee: boolean;
};

// Can this person move a task from `from` to `to`?
//  • To or from Done: managers only (that's the supervisor's review step).
//  • Between To do / In progress / In review: the assignee or a manager.
export function canMoveTask(actor: TaskActor, from: TaskStatus, to: TaskStatus) {
  if (from === to) return false;
  if (from === "done" || to === "done") return actor.isManager;
  return actor.isManager || actor.isAssignee;
}

// Every status this person may move the task to (used to build menus)
export function allowedMoves(actor: TaskActor, from: TaskStatus): TaskStatus[] {
  return STATUS_ORDER.filter((to) => canMoveTask(actor, from, to));
}
