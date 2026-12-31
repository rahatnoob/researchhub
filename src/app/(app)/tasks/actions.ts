// =============================================================
// TASK ACTIONS — create, move (change status), edit, delete.
// Used by the kanban board on /projects/[id] and by /tasks/[id].
// Every action re-checks permissions here on the server.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { comments, milestones, researchGroups, TASK_PRIORITIES, TASK_STATUSES, taskAttachments, tasks } from "@/db/schema";
import { deleteFile } from "@/lib/storage";
import { requireUser, type CurrentUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { parseDateInput, toDateInput } from "@/lib/dates";
import { getProjectAccess, isProjectMember } from "@/lib/projects";
import { STATUS_LABEL, canMoveTask } from "@/lib/task-rules";
import type { FormState } from "@/lib/form-state";
import { denyAccess, logSecurityEvent } from "@/lib/security-log";

// Load a task plus what the permission checks need. undefined = no such task.
async function loadTask(user: CurrentUser, taskId: string) {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task) return undefined;
  const access = await getProjectAccess(user, task.projectId);
  if (!access) return undefined;
  const [group] = await db
    .select({ supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(eq(researchGroups.id, access.project.groupId));
  return { task, ...access, supervisorId: group.supervisorId };
}

function refreshTaskPages(projectId: string, taskId?: string) {
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
  revalidatePath("/tasks");
  if (taskId) revalidatePath(`/tasks/${taskId}`);
  revalidatePath("/dashboard");
}

// Fields shared by "add task" and "edit task"
const TaskFields = z.object({
  title: z.string().trim().min(1, "Enter a title").max(200, "Keep the title under 200 characters"),
  description: z.string().trim().max(2000, "Keep the description under 2000 characters"),
  assigneeId: z.string().max(100),
  priority: z.enum(TASK_PRIORITIES, "Choose a priority"),
  startDate: z.string().max(100),
  dueDate: z.string().max(100),
  milestoneId: z.string().max(100),
});

// The start can't be after the due date (the timeline bar would run backwards)
function checkDates(d: { startDate: string; dueDate: string }) {
  const start = parseDateInput(d.startDate);
  const due = parseDateInput(d.dueDate);
  if (d.startDate && !start) return { startDate: ["Enter a valid date"] };
  if (start && due && start > due) return { startDate: ["The start date must be on or before the due date"] };
  return null;
}

function readTaskFields(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    assigneeId: String(formData.get("assigneeId") ?? ""),
    priority: String(formData.get("priority") ?? "medium"),
    startDate: String(formData.get("startDate") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
    milestoneId: String(formData.get("milestoneId") ?? ""),
  };
}

// Checks that need the database: the assignee must be on the project,
// and the milestone must belong to this project. Returns field errors.
async function checkTaskRefs(projectId: string, d: { assigneeId: string; milestoneId: string }) {
  const errors: Record<string, string[]> = {};
  if (d.assigneeId && !(await isProjectMember(d.assigneeId, projectId))) {
    errors.assigneeId = ["The assignee must be a member of this project"];
  }
  if (d.milestoneId) {
    const [m] = await db
      .select({ id: milestones.id })
      .from(milestones)
      .where(and(eq(milestones.id, d.milestoneId), eq(milestones.projectId, projectId)));
    if (!m) errors.milestoneId = ["Choose a milestone from this project"];
  }
  return Object.keys(errors).length ? errors : null;
}

// ---------------- ADD A TASK ----------------

export async function createTask(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const access = await getProjectAccess(user, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  // Managers and project members may add tasks
  if (!access.canManage && !access.isMember) return denyAccess(user, "create task in project");
  const { project } = access;

  const values = readTaskFields(formData);
  const parsed = TaskFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const refErrors = checkDates(d) ?? (await checkTaskRefs(project.id, d));
  if (refErrors) return { errors: refErrors, values };

  // New tasks go to the bottom of the "To do" column
  const [last] = await db
    .select({ pos: max(tasks.position) })
    .from(tasks)
    .where(and(eq(tasks.projectId, project.id), eq(tasks.status, "todo")));

  await db.transaction(async (tx) => {
    const [task] = await tx
      .insert(tasks)
      .values({
        projectId: project.id,
        title: d.title,
        description: d.description || null,
        assigneeId: d.assigneeId || null,
        priority: d.priority,
        startDate: parseDateInput(d.startDate),
        dueDate: parseDateInput(d.dueDate),
        milestoneId: d.milestoneId || null,
        createdById: user.id,
        status: "todo",
        position: (last?.pos ?? -1) + 1,
      })
      .returning({ id: tasks.id });
    // Tell the assignee, unless they assigned it to themselves
    await notify({ userIds: [d.assigneeId], message: `${user.name} assigned you "${d.title}"`, link: `/tasks/${task.id}`, actorId: user.id, groupId: project.groupId, kind: "assigned" }, tx);
    await logActivity({
      actorId: user.id,
      action: `created task "${d.title}"`,
      entityType: "task",
      entityId: task.id,
        groupId: project.groupId,
        projectId: project.id,
    }, tx);
  });

  refreshTaskPages(project.id);
  return { success: `Task "${d.title}" added` };
}

// ---------------- MOVE A TASK (change its status) ----------------
// Called straight from the kanban board, so it returns an error
// message instead of redirecting.

const MoveSchema = z.object({ taskId: z.string().min(1).max(100), status: z.enum(TASK_STATUSES) });

export async function moveTask(taskId: string, status: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const parsed = MoveSchema.safeParse({ taskId, status });
  if (!parsed.success) return { error: "That isn't a valid status." };

  const loaded = await loadTask(user, parsed.data.taskId);
  if (!loaded || !loaded.canView) return { error: "You don't have access to this task." };
  const { task, canManage, supervisorId } = loaded;
  const to = parsed.data.status;
  const from = task.status;
  if (from === to) return {};

  const actor = { isManager: canManage, isAssignee: task.assigneeId === user.id };
  if (!canMoveTask(actor, from, to)) {
    return {
      error:
        from === "done" || to === "done"
          ? "Only the supervisor can move a task to or from Done."
          : "Only the assignee or the supervisor can move this task.",
    };
  }

  await db.transaction(async (tx) => {
    // A moved card goes to the bottom of its new column
    const [last] = await tx
      .select({ pos: max(tasks.position) })
      .from(tasks)
      .where(and(eq(tasks.projectId, task.projectId), eq(tasks.status, to)));
    // completedAt feeds the "completed per week" charts: set when a task
    // reaches Done, cleared if it's moved out again
    await tx
      .update(tasks)
      .set({ status: to, completedAt: to === "done" ? new Date() : null, position: (last?.pos ?? -1) + 1 })
      .where(eq(tasks.id, task.id));

    // Ready for review → tell the group's supervisor
    if (to === "in_review") {
      await notify({ userIds: [supervisorId], message: `${user.name} moved "${task.title}" to In review`, link: `/tasks/${task.id}`, actorId: user.id, groupId: loaded.project.groupId, kind: "review" }, tx);
    }
    // The supervisor finished reviewing (approved, or asked for changes) → tell the assignee
    const reviewed = canManage && (to === "done" || (from === "in_review" && to === "in_progress"));
    if (reviewed) {
      await notify(
        {
          userIds: [task.assigneeId],
          message: to === "done" ? `${user.name} marked "${task.title}" as Done` : `${user.name} requested changes on "${task.title}"`,
          link: `/tasks/${task.id}`,
          actorId: user.id,
          groupId: loaded.project.groupId,
        },
        tx,
      );
    }
    await logActivity({
      actorId: user.id,
      action: `moved task "${task.title}" to ${STATUS_LABEL[to]}`,
      entityType: "task",
      entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
    }, tx);
  });

  refreshTaskPages(task.projectId, task.id);
  return {};
}

// ---------------- REORDER INSIDE A COLUMN ----------------
// Called by dragging a card onto another card in the same column, or by
// "Move up" / "Move down". Whoever may move the card (its assignee or a
// manager) may reorder it. The server rewrites every position in that
// column inside one write transaction, so two people reordering at once
// queue up and always leave a clean 0, 1, 2… order.

const ReorderSchema = z.object({ taskId: z.string().min(1).max(100), toIndex: z.number().int().min(0).max(10_000) });

export async function reorderTask(taskId: string, toIndex: number): Promise<{ error?: string }> {
  const user = await requireUser();
  const parsed = ReorderSchema.safeParse({ taskId, toIndex });
  if (!parsed.success) return { error: "That isn't a valid position." };
  const loaded = await loadTask(user, parsed.data.taskId);
  if (!loaded || !loaded.canView) return { error: "You don't have access to this task." };
  const { task, canManage } = loaded;
  if (!canManage && task.assigneeId !== user.id) {
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "reorder task" });
    return { error: "Only the assignee or the supervisor can move this task." };
  }

  await db.transaction(async (tx) => {
    // Read the column again INSIDE the transaction: it may have changed
    const [current] = await tx.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, task.id));
    if (!current) return;
    const column = await tx
      .select({ id: tasks.id, position: tasks.position })
      .from(tasks)
      .where(and(eq(tasks.projectId, task.projectId), eq(tasks.status, current.status)))
      .orderBy(asc(tasks.position), asc(tasks.createdAt));
    const ids = column.map((c) => c.id).filter((id) => id !== task.id);
    ids.splice(Math.min(parsed.data.toIndex, ids.length), 0, task.id);
    for (const [position, id] of ids.entries()) {
      if (column.find((c) => c.id === id)?.position !== position) {
        await tx.update(tasks).set({ position }).where(eq(tasks.id, id));
      }
    }
  });

  refreshTaskPages(task.projectId, task.id);
  return {};
}

// ---------------- EDIT A TASK ----------------

export async function updateTask(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const loaded = await loadTask(user, String(formData.get("taskId") ?? ""));
  if (!loaded) notFound();
  const { task, canManage } = loaded;
  // Managers, or whoever created the task
  if (!loaded.canView || (!canManage && task.createdById !== user.id)) return denyAccess(user, "edit task");

  const values = readTaskFields(formData);
  const parsed = TaskFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const refErrors = checkDates(d) ?? (await checkTaskRefs(task.projectId, d));
  if (refErrors) return { errors: refErrors, values };

  const newAssignee = d.assigneeId || null;
  await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({
        title: d.title,
        description: d.description || null,
        assigneeId: newAssignee,
        priority: d.priority,
        startDate: parseDateInput(d.startDate),
        dueDate: parseDateInput(d.dueDate),
        milestoneId: d.milestoneId || null,
      })
      .where(eq(tasks.id, task.id));
    if (newAssignee !== task.assigneeId) {
      await notify({ userIds: [newAssignee], message: `${user.name} assigned you "${d.title}"`, link: `/tasks/${task.id}`, actorId: user.id, groupId: loaded.project.groupId, kind: "assigned" }, tx);
    }
    await logActivity({
      actorId: user.id,
      action: `edited task "${d.title}"`,
      entityType: "task",
      entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
    }, tx);
  });

  refreshTaskPages(task.projectId, task.id);
  return { success: "Task saved" };
}

// ---------------- DELETE A TASK (managers only) ----------------

export async function deleteTask(formData: FormData) {
  const user = await requireUser();
  const loaded = await loadTask(user, String(formData.get("taskId") ?? ""));
  if (!loaded) notFound();
  if (!loaded.canManage) return denyAccess(user, "delete task");
  const { task } = loaded;
  // Its attached files are deleted from storage too (the rows go with the task)
  const files = await db.select({ path: taskAttachments.filePath }).from(taskAttachments).where(eq(taskAttachments.taskId, task.id));

  await db.transaction(async (tx) => {
    await tx.delete(comments).where(eq(comments.taskId, task.id));
    await tx.delete(tasks).where(eq(tasks.id, task.id));
    await logActivity({
      actorId: user.id,
      action: `deleted task "${task.title}"`,
      entityType: "task",
      entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
    }, tx);
  });

  for (const f of files) await deleteFile(f.path);
  refreshTaskPages(task.projectId);
  redirect(`/projects/${task.projectId}`);
}

// ---------------- INLINE EDIT: one field at a time (task page) ----------------
// Same permission and checks as the full edit form, for one field.
// Returns { error } so the page can undo its optimistic change.

const INLINE_FIELDS = {
  title: TaskFields.shape.title,
  assigneeId: TaskFields.shape.assigneeId,
  priority: TaskFields.shape.priority,
  dueDate: TaskFields.shape.dueDate.refine((v) => !v || parseDateInput(v) !== null, "Enter a valid date"),
  startDate: TaskFields.shape.startDate.refine((v) => !v || parseDateInput(v) !== null, "Enter a valid date"),
} as const;
export type InlineField = keyof typeof INLINE_FIELDS;

export async function updateTaskField(taskId: string, field: string, value: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const loaded = await loadTask(user, String(taskId).slice(0, 100));
  if (!loaded) return { error: "That task no longer exists." };
  const { task, canManage } = loaded;
  if (!loaded.canView || (!canManage && task.createdById !== user.id)) {
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "inline edit task" });
    return { error: "You can't edit this task." };
  }
  if (!Object.hasOwn(INLINE_FIELDS, field)) return { error: "That can't be edited here." };
  const name = field as InlineField;
  const parsed = INLINE_FIELDS[name].safeParse(String(value));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That value isn't valid." };
  const v = parsed.data as string;

  if (name === "assigneeId" && v && !(await isProjectMember(v, task.projectId))) {
    return { error: "The assignee must be a member of this project." };
  }
  if (name === "startDate" || name === "dueDate") {
    const dateError = checkDates({
      startDate: name === "startDate" ? v : toDateInput(task.startDate),
      dueDate: name === "dueDate" ? v : toDateInput(task.dueDate),
    });
    if (dateError) return { error: dateError.startDate[0] };
  }

  const change =
    name === "title"
      ? { title: v }
      : name === "assigneeId"
        ? { assigneeId: v || null }
        : name === "priority"
          ? { priority: v as (typeof TASK_PRIORITIES)[number] }
          : name === "startDate"
            ? { startDate: parseDateInput(v) }
            : { dueDate: parseDateInput(v) };

  await db.transaction(async (tx) => {
    await tx.update(tasks).set(change).where(eq(tasks.id, task.id));
    if (name === "assigneeId" && v && v !== task.assigneeId) {
      await notify({ userIds: [v], message: `${user.name} assigned you "${task.title}"`, link: `/tasks/${task.id}`, actorId: user.id, groupId: loaded.project.groupId, kind: "assigned" }, tx);
    }
    const what = { title: "title", assigneeId: "assignee", priority: "priority", dueDate: "due date", startDate: "start date" }[name];
    await logActivity(
      {
        actorId: user.id,
        action: `changed the ${what} of task "${name === "title" ? v : task.title}"`,
        entityType: "task",
        entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
      },
      tx,
    );
  });

  refreshTaskPages(task.projectId, task.id);
  return {};
}
