// =============================================================
// COMMENT PERMISSIONS
// A comment belongs to a task OR a submission (its "target").
// Whoever can view the target may read and post comments; the
// target's managers may also delete anyone's comment.
// =============================================================

import "server-only";
import { and, asc, eq, exists, or } from "drizzle-orm";
import { db } from "@/db";
import {
  groupMembers,
  libraryReferences,
  researchGroups,
  reviewStudies,
  tasks,
  tenantMemberships,
  users,
} from "@/db/schema";
import { getTenantProjectAccess } from "./projects";
import { getTenantReviewAccess } from "./reviews";
import { getAuthorIds, getTenantSubmissionAccess } from "./submissions";
import { tenantPath, toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

export type CommentTarget =
  | { taskId: string }
  | { submissionId: string }
  | { reviewId: string }
  | { reviewStudyId: string };

export type CommentTargetAccess = {
  canView: boolean;
  canModerate: boolean; // may delete anyone's comment
  label: string; // e.g. the task title, used in notification text
  link: string; // the page the thread lives on
  notifyUserIds: (string | null)[]; // who hears about a new comment
  entityType: "task" | "submission" | "review";
  entityId: string;
  groupId: string;
  projectId: string | null;
};

// Read the target out of a submitted form (hidden taskId / submissionId / reviewId / reviewStudyId field)
export function targetFromForm(formData: FormData): CommentTarget | undefined {
  const taskId = String(formData.get("taskId") ?? "");
  const submissionId = String(formData.get("submissionId") ?? "");
  const reviewId = String(formData.get("reviewId") ?? "");
  const reviewStudyId = String(formData.get("reviewStudyId") ?? "");
  if (taskId) return { taskId };
  if (submissionId) return { submissionId };
  if (reviewId) return { reviewId };
  if (reviewStudyId) return { reviewStudyId };
  return undefined;
}

// =============================================================
// MULTI-TENANT COMMENT HELPERS
// =============================================================

export async function getTenantCommentTargetAccess(
  ctx: TenantContext | TenantScope,
  target: CommentTarget,
): Promise<CommentTargetAccess | undefined> {
  const scope = toTenantScope(ctx);
  const prefix = (path: string) => (scope.tenantSlug ? tenantPath(scope.tenantSlug, path) : path);

  if ("taskId" in target) {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, target.taskId));
    if (!task) return undefined;
    const access = await getTenantProjectAccess(scope, task.projectId);
    if (!access) return undefined;
    return {
      canView: access.canView,
      canModerate: access.canModerateComments,
      label: task.title,
      link: prefix(`/tasks/${task.id}`),
      notifyUserIds: [task.assigneeId, task.createdById, access.supervisorId],
      entityType: "task",
      entityId: task.id,
      groupId: access.project.groupId,
      projectId: access.project.id,
    };
  }

  if ("reviewId" in target) {
    const access = await getTenantReviewAccess(scope, target.reviewId);
    if (!access) return undefined;
    const { review } = access;
    return {
      canView: access.canView,
      canModerate: access.canModerateComments,
      label: review.title,
      link: prefix(`/reviews/${review.id}`),
      notifyUserIds: [review.createdById, access.supervisorId],
      entityType: "review",
      entityId: review.id,
      groupId: review.groupId,
      projectId: review.projectId,
    };
  }

  if ("reviewStudyId" in target) {
    const [study] = await db
      .select({
        id: reviewStudies.id,
        reviewId: reviewStudies.reviewId,
        paperCode: reviewStudies.paperCode,
        addedById: reviewStudies.addedById,
        title: libraryReferences.title,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.id, target.reviewStudyId), eq(reviewStudies.tenantId, scope.tenantId)));
    if (!study) return undefined;
    const access = await getTenantReviewAccess(scope, study.reviewId);
    if (!access) return undefined;
    const { review } = access;
    return {
      canView: access.canView,
      canModerate: access.canModerateComments,
      label: `${study.paperCode}: ${study.title}`,
      link: prefix(`/reviews/${review.id}/studies?study=${study.id}`),
      notifyUserIds: [study.addedById, review.createdById, access.supervisorId],
      entityType: "review",
      entityId: review.id,
      groupId: review.groupId,
      projectId: review.projectId,
    };
  }

  const access = await getTenantSubmissionAccess(scope, target.submissionId);
  if (!access) return undefined;
  const { submission, group } = access;
  return {
    canView: access.canView,
    canModerate: access.canModerateComments,
    label: submission.title,
    link: prefix(`/submissions/${submission.id}`),
    notifyUserIds: [...(await getAuthorIds(submission.id)), group.supervisorId],
    entityType: "submission",
    entityId: submission.id,
    groupId: submission.groupId,
    projectId: submission.projectId,
  };
}

// Everyone in THIS tenant who can view items in a group (active tenant admins,
// the group's supervisor, and its members). Returns [] if group is outside tenantId.
export async function tenantGroupViewers(tenantId: string, groupId: string) {
  const [group] = await db
    .select({ id: researchGroups.id })
    .from(researchGroups)
    .where(and(eq(researchGroups.id, groupId), eq(researchGroups.tenantId, tenantId)));
  if (!group) return [];

  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(
      tenantMemberships,
      and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.userId, users.id), eq(tenantMemberships.disabled, false)),
    )
    .where(
      and(
        eq(users.disabled, false),
        or(
          eq(tenantMemberships.role, "admin"),
          exists(
            db
              .select({ x: researchGroups.id })
              .from(researchGroups)
              .where(
                and(
                  eq(researchGroups.id, groupId),
                  eq(researchGroups.tenantId, tenantId),
                  eq(researchGroups.supervisorId, users.id),
                ),
              ),
          ),
          exists(
            db
              .select({ x: groupMembers.userId })
              .from(groupMembers)
              .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, users.id))),
          ),
        ),
      ),
    )
    .orderBy(asc(users.name));
}
