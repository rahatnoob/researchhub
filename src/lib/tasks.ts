// Loading a task with what its permission checks need.
// (Kept out of the "use server" files: everything exported from those
// becomes callable from the browser.)
import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { researchGroups, tasks } from "@/db/schema";
import type { CurrentUser } from "./auth";
import { getProjectAccess } from "./projects";

export async function loadTaskAccess(user: CurrentUser, taskId: string) {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId.slice(0, 100)));
  if (!task) return undefined;
  const access = await getProjectAccess(user, task.projectId);
  if (!access) return undefined;
  const [group] = await db.select({ supervisorId: researchGroups.supervisorId }).from(researchGroups).where(eq(researchGroups.id, access.project.groupId));
  return {
    task,
    ...access,
    supervisorId: group.supervisorId,
    // Checklist: the assignee, the creator and managers may change it
    canEditChecklist: access.canView && (access.canManage || task.assigneeId === user.id || task.createdById === user.id),
    // Attachments: anyone on the project (members) or managers may add files
    canAttach: access.canView && (access.canManage || access.isMember || task.assigneeId === user.id),
  };
}
