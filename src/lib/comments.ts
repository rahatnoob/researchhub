// =============================================================
// COMMENT PERMISSIONS
// A comment belongs to a task OR a submission (its "target").
// Whoever can view the target may read and post comments; the
// target's managers may also delete anyone's comment.
// =============================================================

import "server-only";
import { and, asc, eq, exists, or } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { groupMembers, researchGroups, tasks, users } from "@/db/schema";
import type { CurrentUser } from "./auth";
import { getProjectAccess } from "./projects";
import { getAuthorIds, getSubmissionAccess } from "./submissions";

export type CommentTarget = { taskId: string } | { submissionId: string };

export type CommentTargetAccess = {
  canView: boolean;
  canModerate: boolean; // may delete anyone's comment
  label: string; // e.g. the task title, used in notification text
  link: string; // the page the thread lives on
  notifyUserIds: (string | null)[]; // who hears about a new comment
  entityType: "task" | "submission";
  entityId: string;
  groupId: string;
  projectId: string | null;
};

// Read the target out of a submitted form (hidden taskId / submissionId field)
export function targetFromForm(formData: FormData): CommentTarget | undefined {
  const taskId = String(formData.get("taskId") ?? "");
  const submissionId = String(formData.get("submissionId") ?? "");
  if (taskId) return { taskId };
  if (submissionId) return { submissionId };
  return undefined;
}

// undefined = the task/submission doesn't exist
export async function getCommentTargetAccess(
  user: CurrentUser,
  target: CommentTarget,
): Promise<CommentTargetAccess | undefined> {
  if ("taskId" in target) {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, target.taskId));
    if (!task) return undefined;
    const access = await getProjectAccess(user, task.projectId);
    if (!access) return undefined;
    const [group] = await db
      .select({ supervisorId: researchGroups.supervisorId })
      .from(researchGroups)
      .where(eq(researchGroups.id, access.project.groupId));
    return {
      canView: access.canView,
      canModerate: access.canManage,
      label: task.title,
      link: `/tasks/${task.id}`,
      // The assignee, the task's creator and the group supervisor
      notifyUserIds: [task.assigneeId, task.createdById, group.supervisorId],
      entityType: "task",
      entityId: task.id,
      groupId: access.project.groupId,
      projectId: access.project.id,
    };
  }
  const access = await getSubmissionAccess(user, target.submissionId);
  if (!access) return undefined;
  const { submission, group } = access;
  return {
    canView: access.canView,
    canModerate: access.isManager,
    label: submission.title,
    link: `/submissions/${submission.id}`,
    // The authors and the group supervisor
    notifyUserIds: [...(await getAuthorIds(submission.id)), group.supervisorId],
    entityType: "submission",
    entityId: submission.id,
    groupId: submission.groupId,
    projectId: submission.projectId,
  };
}

// Everyone who can VIEW things in a group (and so may be @mentioned or
// notified about its tasks and papers): admins, the group's supervisor (who
// must still have the supervisor role) and its members.
// Disabled accounts are left out. Matches canViewProject / canViewSubmission.
export async function groupViewers(groupId: string, tx: DbOrTx = db) {
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      and(
        eq(users.disabled, false),
        or(
          eq(users.role, "admin"),
          and(
            eq(users.role, "supervisor"),
            exists(db.select({ x: researchGroups.id }).from(researchGroups).where(and(eq(researchGroups.id, groupId), eq(researchGroups.supervisorId, users.id)))),
          ),
          exists(db.select({ x: groupMembers.userId }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, users.id)))),
        ),
      ),
    )
    .orderBy(asc(users.name));
}
