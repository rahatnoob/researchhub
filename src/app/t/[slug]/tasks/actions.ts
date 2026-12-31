// =============================================================
// TASK ACTIONS — create, move, reorder, edit, delete (tenant-scoped).
// Every action re-checks tenant membership and permissions on the server.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  comments,
  milestones,
  projectMembers,
  TASK_PRIORITIES,
  TASK_STATUSES,
  taskAttachments,
  tasks,
  tenantMemberships,
  users,
} from "@/db/schema";
import { deleteFile } from "@/lib/storage";
import { requireTenantAccess } from "@/lib/tenant";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { parseDateInput, toDateInput } from "@/lib/dates";
import { getTenantProjectAccess } from "@/lib/projects";
import { loadTenantTaskAccess } from "@/lib/tasks";
import { STATUS_LABEL, canMoveTask } from "@/lib/task-rules";
import type { FormState } from "@/lib/form-state";
import { denyAccess, logSecurityEvent } from "@/lib/security-log";

function refreshTaskPages(basePath: string, projectId: string, taskId?: string) {
  revalidatePath(`${basePath}/projects/${projectId}`);
  revalidatePath(`${basePath}/projects`);
  revalidatePath(`${basePath}/tasks`);
  if (taskId) revalidatePath(`${basePath}/tasks/${taskId}`);
  revalidatePath(`${basePath}/dashboard`);
}

const TaskFields = z.object({
  title: z.string().trim().min(1, "Enter a title").max(200, "Keep the title under 200 characters"),
  description: z.string().trim().max(2000, "Keep the description under 2000 characters"),
  assigneeId: z.string().max(100),
  priority: z.enum(TASK_PRIORITIES, "Choose a priority"),
  startDate: z.string().max(100),
  dueDate: z.string().max(100),
  milestoneId: z.string().max(100),
});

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

// Verify assignee is both an active tenant member AND a member of this project
async function isActiveProjectAssignee(tenantId: string, projectId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .innerJoin(
      tenantMemberships,
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.userId, projectMembers.userId),
        eq(tenantMemberships.disabled, false),
      ),
    )
    .innerJoin(users, and(eq(projectMembers.userId, users.id), eq(users.disabled, false)))
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
  return !!row;
}

async function checkTaskRefs(tenantId: string, projectId: string, d: { assigneeId: string; milestoneId: string }) {
  const errors: Record<string, string[]> = {};
  if (d.assigneeId && !(await isActiveProjectAssignee(tenantId, projectId, d.assigneeId))) {
    errors.assigneeId = ["The assignee must be an active member of this project"];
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
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantProjectAccess(ctx, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  if (!access.canManage && !access.isMember) return denyAccess(ctx.user, "create task in project", ctx.tenant.id);
  const { project } = access;

  const values = readTaskFields(formData);
  const parsed = TaskFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const refErrors = checkDates(d) ?? (await checkTaskRefs(ctx.tenant.id, project.id, d));
  if (refErrors) return { errors: refErrors, values };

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
        createdById: ctx.user.id,
        status: "todo",
        position: (last?.pos ?? -1) + 1,
      })
      .returning({ id: tasks.id });
    await notify(
      {
        tenantId: ctx.tenant.id,
        tenantName: ctx.tenant.name,
        userIds: [d.assigneeId],
        message: `${ctx.user.name} assigned you "${d.title}"`,
        link: `${ctx.basePath}/tasks/${task.id}`,
        actorId: ctx.user.id,
        kind: "assigned",
      },
      tx,
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `created task "${d.title}"`,
        entityType: "task",
        entityId: task.id,
        groupId: project.groupId,
        projectId: project.id,
      },
      tx,
    );
  });

  refreshTaskPages(ctx.basePath, project.id);
  return { success: `Task "${d.title}" added` };
}

// ---------------- MOVE A TASK ----------------

const MoveSchema = z.object({ taskId: z.string().min(1).max(100), status: z.enum(TASK_STATUSES) });

export async function moveTask(tenantSlug: string, taskId: string, status: string): Promise<{ error?: string }> {
  const ctx = await requireTenantAccess(String(tenantSlug ?? ""));
  const parsed = MoveSchema.safeParse({ taskId, status });
  if (!parsed.success) return { error: "That isn't a valid status." };

  const loaded = await loadTenantTaskAccess(ctx, parsed.data.taskId);
  if (!loaded || !loaded.canView) return { error: "You don't have access to this task." };
  const { task, canManage, supervisorId } = loaded;
  const to = parsed.data.status;
  const from = task.status;
  if (from === to) return {};

  const actor = { isManager: canManage, isAssignee: task.assigneeId === ctx.user.id };
  if (!canMoveTask(actor, from, to)) {
    return {
      error:
        from === "done" || to === "done"
          ? "Only the supervisor can move a task to or from Done."
          : "Only the assignee or the supervisor can move this task.",
    };
  }

  await db.transaction(async (tx) => {
    const [last] = await tx
      .select({ pos: max(tasks.position) })
      .from(tasks)
      .where(and(eq(tasks.projectId, task.projectId), eq(tasks.status, to)));
    await tx
      .update(tasks)
      .set({ status: to, completedAt: to === "done" ? new Date() : null, position: (last?.pos ?? -1) + 1 })
      .where(eq(tasks.id, task.id));

    if (to === "in_review") {
      await notify(
        {
          tenantId: ctx.tenant.id,
          tenantName: ctx.tenant.name,
          userIds: [supervisorId],
          message: `${ctx.user.name} moved "${task.title}" to In review`,
          link: `${ctx.basePath}/tasks/${task.id}`,
          actorId: ctx.user.id,
          kind: "review",
        },
        tx,
      );
    }
    const reviewed = canManage && (to === "done" || (from === "in_review" && to === "in_progress"));
    if (reviewed) {
      await notify(
        {
          tenantId: ctx.tenant.id,
          tenantName: ctx.tenant.name,
          userIds: [task.assigneeId],
          message:
            to === "done"
              ? `${ctx.user.name} marked "${task.title}" as Done`
              : `${ctx.user.name} requested changes on "${task.title}"`,
          link: `${ctx.basePath}/tasks/${task.id}`,
          actorId: ctx.user.id,
        },
        tx,
      );
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `moved task "${task.title}" to ${STATUS_LABEL[to]}`,
        entityType: "task",
        entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
      },
      tx,
    );
  });

  refreshTaskPages(ctx.basePath, task.projectId, task.id);
  return {};
}

// ---------------- REORDER INSIDE A COLUMN ----------------

const ReorderSchema = z.object({ taskId: z.string().min(1).max(100), toIndex: z.number().int().min(0).max(10_000) });

export async function reorderTask(tenantSlug: string, taskId: string, toIndex: number): Promise<{ error?: string }> {
  const ctx = await requireTenantAccess(String(tenantSlug ?? ""));
  const parsed = ReorderSchema.safeParse({ taskId, toIndex });
  if (!parsed.success) return { error: "That isn't a valid position." };
  const loaded = await loadTenantTaskAccess(ctx, parsed.data.taskId);
  if (!loaded || !loaded.canView) return { error: "You don't have access to this task." };
  const { task, canManage } = loaded;
  if (!canManage && task.assigneeId !== ctx.user.id) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: "reorder task",
    });
    return { error: "Only the assignee or the supervisor can move this task." };
  }

  await db.transaction(async (tx) => {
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

  refreshTaskPages(ctx.basePath, task.projectId, task.id);
  return {};
}

// ---------------- EDIT A TASK ----------------

export async function updateTask(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const loaded = await loadTenantTaskAccess(ctx, String(formData.get("taskId") ?? ""));
  if (!loaded) notFound();
  const { task, canManage } = loaded;
  if (!loaded.canView || (!canManage && task.createdById !== ctx.user.id)) {
    return denyAccess(ctx.user, "edit task", ctx.tenant.id);
  }

  const values = readTaskFields(formData);
  const parsed = TaskFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const refErrors = checkDates(d) ?? (await checkTaskRefs(ctx.tenant.id, task.projectId, d));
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
      await notify(
        {
          tenantId: ctx.tenant.id,
          tenantName: ctx.tenant.name,
          userIds: [newAssignee],
          message: `${ctx.user.name} assigned you "${d.title}"`,
          link: `${ctx.basePath}/tasks/${task.id}`,
          actorId: ctx.user.id,
          kind: "assigned",
        },
        tx,
      );
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `edited task "${d.title}"`,
        entityType: "task",
        entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
      },
      tx,
    );
  });

  refreshTaskPages(ctx.basePath, task.projectId, task.id);
  return { success: "Task saved" };
}

// ---------------- DELETE A TASK (managers only) ----------------

export async function deleteTask(formData: FormData) {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const loaded = await loadTenantTaskAccess(ctx, String(formData.get("taskId") ?? ""));
  if (!loaded) notFound();
  if (!loaded.canManage) return denyAccess(ctx.user, "delete task", ctx.tenant.id);
  const { task } = loaded;
  const files = await db.select({ path: taskAttachments.filePath }).from(taskAttachments).where(eq(taskAttachments.taskId, task.id));

  await db.transaction(async (tx) => {
    await tx.delete(comments).where(eq(comments.taskId, task.id));
    await tx.delete(tasks).where(eq(tasks.id, task.id));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted task "${task.title}"`,
        entityType: "task",
        entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
      },
      tx,
    );
  });

  for (const f of files) await deleteFile(f.path);
  refreshTaskPages(ctx.basePath, task.projectId);
  redirect(`${ctx.basePath}/projects/${task.projectId}`);
}

// ---------------- INLINE EDIT ----------------

const INLINE_FIELDS = {
  title: TaskFields.shape.title,
  assigneeId: TaskFields.shape.assigneeId,
  priority: TaskFields.shape.priority,
  dueDate: TaskFields.shape.dueDate.refine((v) => !v || parseDateInput(v) !== null, "Enter a valid date"),
  startDate: TaskFields.shape.startDate.refine((v) => !v || parseDateInput(v) !== null, "Enter a valid date"),
} as const;
export type InlineField = keyof typeof INLINE_FIELDS;

export async function updateTaskField(
  tenantSlug: string,
  taskId: string,
  field: string,
  value: string,
): Promise<{ error?: string }> {
  const ctx = await requireTenantAccess(String(tenantSlug ?? ""));
  const loaded = await loadTenantTaskAccess(ctx, String(taskId).slice(0, 100));
  if (!loaded) return { error: "That task no longer exists." };
  const { task, canManage } = loaded;
  if (!loaded.canView || (!canManage && task.createdById !== ctx.user.id)) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: "inline edit task",
    });
    return { error: "You can't edit this task." };
  }
  if (!Object.hasOwn(INLINE_FIELDS, field)) return { error: "That can't be edited here." };
  const name = field as InlineField;
  const parsed = INLINE_FIELDS[name].safeParse(String(value));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That value isn't valid." };
  const v = parsed.data as string;

  if (name === "assigneeId" && v && !(await isActiveProjectAssignee(ctx.tenant.id, task.projectId, v))) {
    return { error: "The assignee must be an active member of this project." };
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
      await notify(
        {
          tenantId: ctx.tenant.id,
          tenantName: ctx.tenant.name,
          userIds: [v],
          message: `${ctx.user.name} assigned you "${task.title}"`,
          link: `${ctx.basePath}/tasks/${task.id}`,
          actorId: ctx.user.id,
          kind: "assigned",
        },
        tx,
      );
    }
    const what = { title: "title", assigneeId: "assignee", priority: "priority", dueDate: "due date", startDate: "start date" }[name];
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `changed the ${what} of task "${name === "title" ? v : task.title}"`,
        entityType: "task",
        entityId: task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
      },
      tx,
    );
  });

  refreshTaskPages(ctx.basePath, task.projectId, task.id);
  return {};
}
