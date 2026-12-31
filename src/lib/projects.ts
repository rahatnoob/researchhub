// =============================================================
// PROJECT PERMISSIONS
// Every project/task page and server action asks these functions,
// on the server, whether the user may see or change something.
//
//   canViewProject   → admin, the group's supervisor, or any group member
//   canManageProject → admin, or the group's supervisor
//   isProjectMember  → has a row in project_members
// =============================================================

import "server-only";
import { and, eq, inArray, ne, or } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { groupMembers, projectMembers, projects, researchGroups, tasks } from "@/db/schema";
import type { CurrentUser } from "./auth";
import { canManageGroup } from "./groups";

type ProjectLike = { id: string; groupId: string };

export async function canManageProject(user: CurrentUser, project: ProjectLike) {
  if (user.role === "admin") return true;
  const [group] = await db
    .select({ supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(eq(researchGroups.id, project.groupId));
  return !!group && canManageGroup(user, group);
}

export async function canViewProject(user: CurrentUser, project: ProjectLike) {
  if (await canManageProject(user, project)) return true;
  const [m] = await db
    .select({ userId: groupMembers.userId })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, project.groupId), eq(groupMembers.userId, user.id)));
  return !!m;
}

export async function isProjectMember(userId: string, projectId: string) {
  const [m] = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
  return !!m;
}

// Load a project with everything a permission check needs.
// Returns undefined for an unknown id.
// Two round-trips in total: the project with its group's supervisor, then
// the user's group and project memberships together.
export async function getProjectAccess(user: CurrentUser, projectId: string) {
  const [row] = await db
    .select({ project: projects, supervisorId: researchGroups.supervisorId })
    .from(projects)
    .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
    .where(eq(projects.id, projectId));
  if (!row) return undefined;
  const { project } = row;
  const canManage = canManageGroup(user, row);
  const [[groupMember], [projectMember]] = await Promise.all([
    canManage
      ? Promise.resolve([{ userId: user.id }])
      : db
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(and(eq(groupMembers.groupId, project.groupId), eq(groupMembers.userId, user.id))),
    db
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, project.id), eq(projectMembers.userId, user.id))),
  ]);
  return { project, canView: canManage || !!groupMember, canManage, isMember: !!projectMember };
}

// Ids of the groups whose projects this user may view (null = all, for admins)
export async function viewableGroupIds(user: CurrentUser): Promise<string[] | null> {
  if (user.role === "admin") return null;
  const memberOf = db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, user.id));
  const rows = await db
    .select({ id: researchGroups.id })
    .from(researchGroups)
    .where(or(user.role === "supervisor" ? eq(researchGroups.supervisorId, user.id) : undefined, inArray(researchGroups.id, memberOf)));
  return rows.map((r) => r.id);
}

// Groups this user manages (admin → all groups), for "New project"
export async function managedGroups(user: CurrentUser) {
  if (user.role !== "admin" && user.role !== "supervisor") return []; // researchers manage no groups
  return db
    .select({ id: researchGroups.id, name: researchGroups.name, supervisorId: researchGroups.supervisorId })
    .from(researchGroups)
    .where(user.role === "admin" ? undefined : eq(researchGroups.supervisorId, user.id))
    .orderBy(researchGroups.name);
}

// Take someone off one or more projects. Their tasks that aren't Done
// become unassigned, so nobody is left "owning" work they can't see.
// Done tasks keep their name, as a record of who did the work.
export async function removeFromProjects(tx: Tx, userId: string, projectIds: string[]) {
  if (projectIds.length === 0) return;
  await tx
    .delete(projectMembers)
    .where(and(eq(projectMembers.userId, userId), inArray(projectMembers.projectId, projectIds)));
  await tx
    .update(tasks)
    .set({ assigneeId: null })
    .where(and(eq(tasks.assigneeId, userId), inArray(tasks.projectId, projectIds), ne(tasks.status, "done")));
}
