// =============================================================
// PROJECT PAGE ACTIONS — milestones and project members (tenant-scoped).
// Managers only (tenant admin or the group's supervisor), checked here.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { milestones, projectMembers, researchGroups, tasks, users } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { logActivity } from "@/lib/activity";
import { parseDateInput } from "@/lib/dates";
import { getTenantProjectAccess, isProjectMember, removeFromProjects, validateTenantGroupMember } from "@/lib/projects";
import type { FormState } from "@/lib/form-state";
import { denyAccess } from "@/lib/security-log";

async function loadManagedProject(formData: FormData) {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantProjectAccess(ctx, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  if (!access.canManage) return denyAccess(ctx.user, "manage project", ctx.tenant.id);
  return { ctx, project: access.project };
}

function refresh(basePath: string, projectId: string) {
  revalidatePath(`${basePath}/projects/${projectId}`);
  revalidatePath(`${basePath}/projects`);
  revalidatePath(`${basePath}/tasks`, "layout");
  revalidatePath(`${basePath}/dashboard`);
}

// ---------------- MILESTONES ----------------

const MilestoneSchema = z.object({
  title: z.string().trim().min(1, "Enter a title").max(150, "Keep the title under 150 characters"),
  dueDate: z.string().max(100),
});

export async function saveMilestone(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, project } = await loadManagedProject(formData);
  const milestoneId = String(formData.get("milestoneId") ?? "");
  const values = { title: String(formData.get("title") ?? ""), dueDate: String(formData.get("dueDate") ?? "") };
  const parsed = MilestoneSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const data = { title: parsed.data.title, dueDate: parseDateInput(parsed.data.dueDate) };

  if (milestoneId) {
    await db
      .update(milestones)
      .set(data)
      .where(and(eq(milestones.id, milestoneId), eq(milestones.projectId, project.id)));
  } else {
    await db.insert(milestones).values({ ...data, projectId: project.id });
    await logActivity({
      tenantId: ctx.tenant.id,
      actorId: ctx.user.id,
      action: `added milestone "${data.title}"`,
      entityType: "project",
      entityId: project.id,
      groupId: project.groupId,
      projectId: project.id,
    });
  }

  refresh(ctx.basePath, project.id);
  return { success: milestoneId ? "Milestone saved" : `Milestone "${data.title}" added` };
}

const MilestoneIdSchema = z.object({ milestoneId: z.string().min(1).max(100) });

export async function toggleMilestone(formData: FormData) {
  const { ctx, project } = await loadManagedProject(formData);
  const parsed = MilestoneIdSchema.safeParse({ milestoneId: formData.get("milestoneId") });
  if (!parsed.success) return;
  const [m] = await db
    .select()
    .from(milestones)
    .where(and(eq(milestones.id, parsed.data.milestoneId), eq(milestones.projectId, project.id)));
  if (!m) return;

  await db.transaction(async (tx) => {
    await tx.update(milestones).set({ completed: !m.completed }).where(eq(milestones.id, m.id));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: m.completed ? `reopened milestone "${m.title}"` : `completed milestone "${m.title}"`,
        entityType: "project",
        entityId: project.id,
        groupId: project.groupId,
        projectId: project.id,
      },
      tx,
    );
  });
  refresh(ctx.basePath, project.id);
}

export async function deleteMilestone(formData: FormData) {
  const { ctx, project } = await loadManagedProject(formData);
  const parsed = MilestoneIdSchema.safeParse({ milestoneId: formData.get("milestoneId") });
  if (!parsed.success) return;
  const where = and(eq(milestones.id, parsed.data.milestoneId), eq(milestones.projectId, project.id));
  const [m] = await db.select({ id: milestones.id }).from(milestones).where(where);
  if (!m) return;

  await db.transaction(async (tx) => {
    await tx.update(tasks).set({ milestoneId: null }).where(eq(tasks.milestoneId, m.id));
    await tx.delete(milestones).where(where);
  });
  refresh(ctx.basePath, project.id);
}

// ---------------- MEMBERS ----------------

const UserIdSchema = z.object({ userId: z.string().min(1).max(100) });

export async function addProjectMember(formData: FormData) {
  const { ctx, project } = await loadManagedProject(formData);
  const parsed = UserIdSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return;
  const { userId } = parsed.data;

  // Only active tenant members in the project's group can join it
  if (!(await validateTenantGroupMember(ctx.tenant.id, project.groupId, userId))) return;
  if (await isProjectMember(userId, project.id)) return;
  const [member] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  if (!member) return;

  await db.transaction(async (tx) => {
    await tx.insert(projectMembers).values({ projectId: project.id, userId });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added ${member.name} to the project`,
        entityType: "project",
        entityId: project.id,
        groupId: project.groupId,
        projectId: project.id,
      },
      tx,
    );
  });
  refresh(ctx.basePath, project.id);
}

export async function removeProjectMember(formData: FormData) {
  const { ctx, project } = await loadManagedProject(formData);
  const parsed = UserIdSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return;
  const { userId } = parsed.data;

  const [group] = await db
    .select({ supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(and(eq(researchGroups.id, project.groupId), eq(researchGroups.tenantId, ctx.tenant.id)));
  if (!group || userId === group.supervisorId) return;
  const [member] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  if (!member || !(await isProjectMember(userId, project.id))) return;

  await db.transaction(async (tx) => {
    await removeFromProjects(tx, userId, [project.id]);
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed ${member.name} from the project`,
        entityType: "project",
        entityId: project.id,
        groupId: project.groupId,
        projectId: project.id,
      },
      tx,
    );
  });
  refresh(ctx.basePath, project.id);
}
