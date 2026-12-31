// =============================================================
// PROJECT ACTIONS — create, edit, delete a project (tenant-scoped).
// Every action re-checks tenant membership and permissions on the server.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  taskAttachments,
  comments,
  groupMembers,
  milestones,
  PROJECT_STATUSES,
  projectMembers,
  projects,
  researchGroups,
  submissions,
  tasks,
  tenantMemberships,
  users,
} from "@/db/schema";
import { requireTenantAccess, requireTenantPermission } from "@/lib/tenant";
import { logActivity } from "@/lib/activity";
import { parseDateInput } from "@/lib/dates";
import { getTenantProjectAccess, managedTenantGroups } from "@/lib/projects";
import type { FormState } from "@/lib/form-state";
import { denyAccess } from "@/lib/security-log";
import { deleteFile } from "@/lib/storage";

const ProjectFields = z
  .object({
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(150, "Keep the title under 150 characters"),
    description: z.string().trim().max(2000, "Keep the description under 2000 characters"),
    status: z.enum(PROJECT_STATUSES, "Choose a status"),
    startDate: z.string().max(100),
    endDate: z.string().max(100),
    researchArea: z.string().max(60),
  })
  .refine(
    (d) => {
      const start = parseDateInput(d.startDate);
      const end = parseDateInput(d.endDate);
      return !start || !end || end >= start;
    },
    { message: "The end date can't be before the start date", path: ["endDate"] },
  );

function readFields(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    status: String(formData.get("status") ?? ""),
    startDate: String(formData.get("startDate") ?? ""),
    endDate: String(formData.get("endDate") ?? ""),
    researchArea: String(formData.get("researchArea") ?? ""),
  };
}

// The research area must be blank or one of this tenant's configured areas.
// `current` = the project's existing area, kept valid even if since removed.
function areaError(area: string, researchAreas: string[], current?: string | null) {
  if (!area || area === current) return null;
  return researchAreas.includes(area) ? null : { researchArea: ["Choose a research area from the list"] };
}

function refreshProjectPages(basePath: string, projectId?: string) {
  revalidatePath(`${basePath}/projects`);
  if (projectId) revalidatePath(`${basePath}/projects/${projectId}`);
  revalidatePath(`${basePath}/groups`, "layout");
  revalidatePath(`${basePath}/dashboard`);
}

// ---------------- CREATE ----------------

export async function createProject(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const groups = await managedTenantGroups(ctx);
  if (groups.length === 0) return denyAccess(ctx.user, "create project (manages no group)", ctx.tenant.id);

  const values = { ...readFields(formData), groupId: String(formData.get("groupId") ?? "") };
  const memberIds = formData.getAll("memberIds").map(String);

  const group = groups.find((g) => g.id === values.groupId);
  const parsed = ProjectFields.safeParse(values);
  if (!parsed.success || !group) {
    const errors: Record<string, string[] | undefined> = parsed.success ? {} : z.flattenError(parsed.error).fieldErrors;
    if (!group) errors.groupId = ["Choose a group you manage"];
    return { errors, values };
  }

  // Chosen members must be active tenant members AND belong to the chosen group
  const groupMemberRows = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .innerJoin(
      tenantMemberships,
      and(
        eq(tenantMemberships.tenantId, ctx.tenant.id),
        eq(tenantMemberships.userId, groupMembers.userId),
        eq(tenantMemberships.disabled, false),
      ),
    )
    .innerJoin(users, and(eq(groupMembers.userId, users.id), eq(users.disabled, false)))
    .where(eq(groupMembers.groupId, group.id));
  const inGroup = new Set(groupMemberRows.map((m) => m.userId));
  if (memberIds.some((id) => !inGroup.has(id))) {
    return { errors: { memberIds: ["Members must belong to the chosen group"] }, values };
  }

  const d = parsed.data;
  const badArea = areaError(d.researchArea, ctx.tenant.researchAreas);
  if (badArea) return { errors: badArea, values };
  const allMembers = [...new Set([group.supervisorId, ctx.user.id, ...memberIds])];

  const projectId = await db.transaction(async (tx) => {
    const [p] = await tx
      .insert(projects)
      .values({
        tenantId: ctx.tenant.id,
        groupId: group.id,
        title: d.title,
        description: d.description || null,
        status: d.status,
        researchArea: d.researchArea || null,
        startDate: parseDateInput(d.startDate),
        endDate: parseDateInput(d.endDate),
        createdById: ctx.user.id,
      })
      .returning({ id: projects.id });
    await tx.insert(projectMembers).values(allMembers.map((userId) => ({ projectId: p.id, userId })));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `created project ${d.title}`,
        entityType: "project",
        entityId: p.id,
        groupId: group.id,
        projectId: p.id,
      },
      tx,
    );
    return p.id;
  });

  refreshProjectPages(ctx.basePath, projectId);
  redirect(`${ctx.basePath}/projects/${projectId}`);
}

// ---------------- EDIT ----------------

export async function updateProject(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantProjectAccess(ctx, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  if (!access.canManage) return denyAccess(ctx.user, "edit project", ctx.tenant.id);

  const values = readFields(formData);
  const parsed = ProjectFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const badArea = areaError(d.researchArea, ctx.tenant.researchAreas, access.project.researchArea);
  if (badArea) return { errors: badArea, values };

  await db.transaction(async (tx) => {
    await tx
      .update(projects)
      .set({
        title: d.title,
        description: d.description || null,
        status: d.status,
        researchArea: d.researchArea || null,
        startDate: parseDateInput(d.startDate),
        endDate: parseDateInput(d.endDate),
      })
      .where(and(eq(projects.id, access.project.id), eq(projects.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `edited project ${d.title}`,
        entityType: "project",
        entityId: access.project.id,
        groupId: access.project.groupId,
        projectId: access.project.id,
      },
      tx,
    );
  });

  refreshProjectPages(ctx.basePath, access.project.id);
  redirect(`${ctx.basePath}/projects/${access.project.id}`);
}

// ---------------- MOVE PROJECT TO ANOTHER GROUP (admin only) ----------------

export async function moveProjectGroup(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantPermission(String(formData.get("tenantSlug") ?? ""), "manage_groups");
  const projectId = String(formData.get("projectId") ?? "");
  const targetGroupId = String(formData.get("targetGroupId") ?? "");

  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.tenantId, ctx.tenant.id)));
  if (!project) notFound();
  if (!targetGroupId || targetGroupId === project.groupId) {
    return { errors: { targetGroupId: ["Choose a different group"] } };
  }

  const [targetGroup] = await db
    .select({ id: researchGroups.id, name: researchGroups.name, supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(and(eq(researchGroups.id, targetGroupId), eq(researchGroups.tenantId, ctx.tenant.id)));
  if (!targetGroup) {
    return { errors: { targetGroupId: ["Choose a valid group in this workspace"] } };
  }

  const [linked] = await db
    .select({ n: count() })
    .from(submissions)
    .where(and(eq(submissions.tenantId, ctx.tenant.id), eq(submissions.projectId, project.id)));
  if (linked.n > 0) {
    return { message: "Unlink or delete linked submissions before moving this project to another group." };
  }

  await db.transaction(async (tx) => {
    const existingMembers = await tx
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(eq(projectMembers.projectId, project.id));

    await tx
      .update(projects)
      .set({ groupId: targetGroup.id })
      .where(and(eq(projects.id, project.id), eq(projects.tenantId, ctx.tenant.id)));

    if (existingMembers.length) {
      await tx
        .insert(groupMembers)
        .values(existingMembers.map((m) => ({ groupId: targetGroup.id, userId: m.userId, role: "member" as const })))
        .onConflictDoNothing();
    }
    await tx
      .insert(projectMembers)
      .values({ projectId: project.id, userId: targetGroup.supervisorId })
      .onConflictDoNothing();

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `moved project ${project.title} to ${targetGroup.name}`,
        entityType: "project",
        entityId: project.id,
        groupId: targetGroup.id,
        projectId: project.id,
      },
      tx,
    );
  });

  revalidatePath(`${ctx.basePath}/groups/${project.groupId}`);
  revalidatePath(`${ctx.basePath}/groups/${targetGroup.id}`);
  refreshProjectPages(ctx.basePath, project.id);
  return { success: `Moved project to ${targetGroup.name}` };
}

// ---------------- DELETE ----------------

export async function deleteProject(formData: FormData) {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const access = await getTenantProjectAccess(ctx, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  if (!access.canManage) return denyAccess(ctx.user, "delete project", ctx.tenant.id);
  const { project } = access;

  const [linked] = await db
    .select({ n: count() })
    .from(submissions)
    .where(and(eq(submissions.tenantId, ctx.tenant.id), eq(submissions.projectId, project.id)));
  if (linked.n > 0) return { message: "Papers are linked to this project, so it can't be deleted." };

  const files = await db
    .select({ path: taskAttachments.filePath })
    .from(taskAttachments)
    .innerJoin(tasks, eq(taskAttachments.taskId, tasks.id))
    .where(eq(tasks.projectId, project.id));

  await db.transaction(async (tx) => {
    const taskIds = tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, project.id));
    await tx.delete(comments).where(inArray(comments.taskId, taskIds));
    await tx.delete(tasks).where(eq(tasks.projectId, project.id));
    await tx.delete(milestones).where(eq(milestones.projectId, project.id));
    await tx.delete(projectMembers).where(eq(projectMembers.projectId, project.id));
    await tx.delete(projects).where(and(eq(projects.id, project.id), eq(projects.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted project ${project.title}`,
        entityType: "project",
        entityId: project.id,
        groupId: project.groupId,
        projectId: project.id,
      },
      tx,
    );
  });

  for (const f of files) await deleteFile(f.path);
  refreshProjectPages(ctx.basePath);
  redirect(`${ctx.basePath}/projects`);
}
