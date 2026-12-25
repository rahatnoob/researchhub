// =============================================================
// PROJECT ACTIONS — create, edit, delete a project.
// Every action re-checks permissions here on the server.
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
  submissions,
  tasks,
} from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { parseDateInput } from "@/lib/dates";
import { getProjectAccess, managedGroups } from "@/lib/projects";
import type { FormState } from "@/lib/form-state";
import { denyAccess } from "@/lib/security-log";
import { deleteFile } from "@/lib/storage";
import { getSettings } from "@/lib/settings";

// The fields shared by "new" and "edit". Dates arrive as "YYYY-MM-DD" text.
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

// The research area must be blank or one of the admin's list (settings).
// `current` = the project's existing area, kept valid even if since removed.
async function areaError(area: string, current?: string | null) {
  if (!area || area === current) return null;
  const { researchAreas } = await getSettings();
  return researchAreas.includes(area) ? null : { researchArea: ["Choose a research area from the list"] };
}

function refreshProjectPages(projectId?: string) {
  revalidatePath("/projects");
  if (projectId) revalidatePath(`/projects/${projectId}`);
  revalidatePath("/groups", "layout");
  revalidatePath("/dashboard");
}

// ---------------- CREATE ----------------

export async function createProject(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const groups = await managedGroups(user);
  if (groups.length === 0) return denyAccess(user, "create project (manages no group)"); // only group managers create projects

  const values = { ...readFields(formData), groupId: String(formData.get("groupId") ?? "") };
  const memberIds = formData.getAll("memberIds").map(String);

  // The group must be one this user manages, even if a tampered form says otherwise
  const group = groups.find((g) => g.id === values.groupId);
  const parsed = ProjectFields.safeParse(values);
  if (!parsed.success || !group) {
    const errors: Record<string, string[] | undefined> = parsed.success ? {} : z.flattenError(parsed.error).fieldErrors;
    if (!group) errors.groupId = ["Choose a group you manage"];
    return { errors, values };
  }

  // Chosen members must belong to the group
  const groupMemberRows = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(eq(groupMembers.groupId, group.id));
  const inGroup = new Set(groupMemberRows.map((m) => m.userId));
  if (memberIds.some((id) => !inGroup.has(id))) {
    return { errors: { memberIds: ["Members must belong to the chosen group"] }, values };
  }

  const d = parsed.data;
  const badArea = await areaError(d.researchArea);
  if (badArea) return { errors: badArea, values };
  // The supervisor and the creator are always on the project. A Set removes duplicates.
  const allMembers = [...new Set([group.supervisorId, user.id, ...memberIds])];

  const projectId = await db.transaction(async (tx) => {
    const [p] = await tx
      .insert(projects)
      .values({
        groupId: group.id,
        title: d.title,
        description: d.description || null,
        status: d.status,
        researchArea: d.researchArea || null,
        startDate: parseDateInput(d.startDate),
        endDate: parseDateInput(d.endDate),
        createdById: user.id,
      })
      .returning({ id: projects.id });
    await tx.insert(projectMembers).values(allMembers.map((userId) => ({ projectId: p.id, userId })));
    await logActivity({
      actorId: user.id,
      action: `created project ${d.title}`,
      entityType: "project",
      entityId: p.id,
        groupId: group.id,
        projectId: p.id,
    }, tx);
    return p.id;
  });

  refreshProjectPages(projectId);
  redirect(`/projects/${projectId}`);
}

// ---------------- EDIT ----------------

export async function updateProject(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const access = await getProjectAccess(user, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  if (!access.canManage) return denyAccess(user, "edit project");

  const values = readFields(formData);
  const parsed = ProjectFields.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;
  const badArea = await areaError(d.researchArea, access.project.researchArea);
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
      .where(eq(projects.id, access.project.id));
    await logActivity({
      actorId: user.id,
      action: `edited project ${d.title}`,
      entityType: "project",
      entityId: access.project.id,
        groupId: access.project.groupId,
        projectId: access.project.id,
    }, tx);
  });

  refreshProjectPages(access.project.id);
  redirect(`/projects/${access.project.id}`);
}

// ---------------- DELETE ----------------

export async function deleteProject(formData: FormData) {
  const user = await requireUser();
  const access = await getProjectAccess(user, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  if (!access.canManage) return denyAccess(user, "delete project");
  const { project } = access;

  // Papers linked to the project would lose their link, so refuse
  const [linked] = await db.select({ n: count() }).from(submissions).where(eq(submissions.projectId, project.id));
  if (linked.n > 0) return { message: "Papers are linked to this project, so it can't be deleted." };

  // The tasks' attached files, deleted from storage after the rows
  const files = await db
    .select({ path: taskAttachments.filePath })
    .from(taskAttachments)
    .innerJoin(tasks, eq(taskAttachments.taskId, tasks.id))
    .where(eq(tasks.projectId, project.id));

  await db.transaction(async (tx) => {
    // Children first, so no foreign key complains
    const taskIds = tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, project.id));
    await tx.delete(comments).where(inArray(comments.taskId, taskIds));
    await tx.delete(tasks).where(eq(tasks.projectId, project.id));
    await tx.delete(milestones).where(eq(milestones.projectId, project.id));
    await tx.delete(projectMembers).where(eq(projectMembers.projectId, project.id));
    await tx.delete(projects).where(and(eq(projects.id, project.id)));
    await logActivity({
      actorId: user.id,
      action: `deleted project ${project.title}`,
      entityType: "project",
      entityId: project.id,
        groupId: project.groupId,
        projectId: project.id,
    }, tx);
  });

  for (const f of files) await deleteFile(f.path);
  refreshProjectPages();
  redirect("/projects");
}
