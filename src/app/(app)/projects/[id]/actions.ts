// =============================================================
// PROJECT PAGE ACTIONS — milestones and project members.
// Managers only (admin or the group's supervisor), checked here.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { groupMembers, milestones, projectMembers, researchGroups, tasks, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import { parseDateInput } from "@/lib/dates";
import { getProjectAccess, isProjectMember, removeFromProjects } from "@/lib/projects";
import type { FormState } from "@/lib/form-state";
import { denyAccess } from "@/lib/security-log";

// Load the project named in the form; only managers get past this
async function loadManagedProject(formData: FormData) {
  const user = await requireUser();
  const access = await getProjectAccess(user, String(formData.get("projectId") ?? ""));
  if (!access) notFound();
  if (!access.canManage) return denyAccess(user, "manage project");
  return { user, project: access.project };
}

function refresh(projectId: string) {
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
  revalidatePath("/tasks", "layout");
  revalidatePath("/dashboard");
}

// ---------------- MILESTONES ----------------

const MilestoneSchema = z.object({
  title: z.string().trim().min(1, "Enter a title").max(150, "Keep the title under 150 characters"),
  dueDate: z.string().max(100),
});

// Adds a milestone, or edits one when the form includes a milestoneId
export async function saveMilestone(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, project } = await loadManagedProject(formData);
  const milestoneId = String(formData.get("milestoneId") ?? "");
  const values = { title: String(formData.get("title") ?? ""), dueDate: String(formData.get("dueDate") ?? "") };
  const parsed = MilestoneSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const data = { title: parsed.data.title, dueDate: parseDateInput(parsed.data.dueDate) };

  if (milestoneId) {
    // `projectId` in the where clause: you can only edit milestones of a project you manage
    await db
      .update(milestones)
      .set(data)
      .where(and(eq(milestones.id, milestoneId), eq(milestones.projectId, project.id)));
  } else {
    await db.insert(milestones).values({ ...data, projectId: project.id });
    await logActivity({
      actorId: user.id,
      action: `added milestone "${data.title}"`,
      entityType: "project",
      entityId: project.id,
      groupId: project.groupId,
      projectId: project.id,
    });
  }

  refresh(project.id);
  return { success: milestoneId ? "Milestone saved" : `Milestone "${data.title}" added` };
}

const MilestoneIdSchema = z.object({ milestoneId: z.string().min(1).max(100) });

// Ticks a milestone as complete, or un-ticks it
export async function toggleMilestone(formData: FormData) {
  const { user, project } = await loadManagedProject(formData);
  const parsed = MilestoneIdSchema.safeParse({ milestoneId: formData.get("milestoneId") });
  if (!parsed.success) return;
  const [m] = await db
    .select()
    .from(milestones)
    .where(and(eq(milestones.id, parsed.data.milestoneId), eq(milestones.projectId, project.id)));
  if (!m) return;

  await db.transaction(async (tx) => {
    await tx.update(milestones).set({ completed: !m.completed }).where(eq(milestones.id, m.id));
    await logActivity({
      actorId: user.id,
      action: m.completed ? `reopened milestone "${m.title}"` : `completed milestone "${m.title}"`,
      entityType: "project",
      entityId: project.id,
      groupId: project.groupId,
      projectId: project.id,
    }, tx);
  });
  refresh(project.id);
}

// Deleting a milestone keeps its tasks; they just have no milestone any more
export async function deleteMilestone(formData: FormData) {
  const { project } = await loadManagedProject(formData);
  const parsed = MilestoneIdSchema.safeParse({ milestoneId: formData.get("milestoneId") });
  if (!parsed.success) return;
  const where = and(eq(milestones.id, parsed.data.milestoneId), eq(milestones.projectId, project.id));
  const [m] = await db.select({ id: milestones.id }).from(milestones).where(where);
  if (!m) return;

  await db.transaction(async (tx) => {
    await tx.update(tasks).set({ milestoneId: null }).where(eq(tasks.milestoneId, m.id));
    await tx.delete(milestones).where(where);
  });
  refresh(project.id);
}

// ---------------- MEMBERS ----------------

const UserIdSchema = z.object({ userId: z.string().min(1).max(100) });

export async function addProjectMember(formData: FormData) {
  const { user, project } = await loadManagedProject(formData);
  const parsed = UserIdSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return;
  const { userId } = parsed.data;

  // Only people in the project's group can join it
  const [member] = await db
    .select({ name: users.name })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .where(and(eq(groupMembers.groupId, project.groupId), eq(groupMembers.userId, userId)));
  if (!member || (await isProjectMember(userId, project.id))) return;

  await db.transaction(async (tx) => {
    await tx.insert(projectMembers).values({ projectId: project.id, userId });
    await logActivity({
      actorId: user.id,
      action: `added ${member.name} to the project`,
      entityType: "project",
      entityId: project.id,
      groupId: project.groupId,
      projectId: project.id,
    }, tx);
  });
  refresh(project.id);
}

export async function removeProjectMember(formData: FormData) {
  const { user, project } = await loadManagedProject(formData);
  const parsed = UserIdSchema.safeParse({ userId: formData.get("userId") });
  if (!parsed.success) return;
  const { userId } = parsed.data;

  // The group's supervisor always stays on the project
  const [group] = await db
    .select({ supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(eq(researchGroups.id, project.groupId));
  if (userId === group.supervisorId) return;
  const [member] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId));
  if (!member || !(await isProjectMember(userId, project.id))) return;

  await db.transaction(async (tx) => {
    await removeFromProjects(tx, userId, [project.id]);
    await logActivity({
      actorId: user.id,
      action: `removed ${member.name} from the project`,
      entityType: "project",
      entityId: project.id,
      groupId: project.groupId,
      projectId: project.id,
    }, tx);
  });
  refresh(project.id);
}
