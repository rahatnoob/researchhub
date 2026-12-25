// =============================================================
// SUBMISSION PERMISSIONS
//   canViewSubmission → admin, the group's supervisor, or any group member
//   managers          → admin, or the group's supervisor
//   authors           → rows in submission_authors
// Every submission page, action and file download checks these.
// =============================================================

import "server-only";
import { and, desc, eq, max } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, manuscriptVersions, researchGroups, reviewDecisions, submissionAuthors, submissions } from "@/db/schema";
import type { CurrentUser } from "./auth";
import { canViewGroup } from "./groups";
import type { PipelineState } from "./pipeline";

export async function canViewSubmission(user: CurrentUser, submission: { groupId: string }) {
  return canViewGroup(user, submission.groupId);
}

// Load a submission with everything the permission checks need.
// undefined = no such submission.
// Two round-trips: the submission with its group, then the user's group
// membership and author row together.
export async function getSubmissionAccess(user: CurrentUser, submissionId: string) {
  const [row] = await db
    .select({
      submission: submissions,
      group: { id: researchGroups.id, name: researchGroups.name, supervisorId: researchGroups.supervisorId },
    })
    .from(submissions)
    .innerJoin(researchGroups, eq(submissions.groupId, researchGroups.id))
    .where(eq(submissions.id, submissionId));
  if (!row) return undefined;
  const { submission, group } = row;
  const isManager = user.role === "admin" || group.supervisorId === user.id;
  const [[member], [author]] = await Promise.all([
    isManager
      ? Promise.resolve([{ userId: user.id }])
      : db
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, user.id))),
    db
      .select({ userId: submissionAuthors.userId })
      .from(submissionAuthors)
      .where(and(eq(submissionAuthors.submissionId, submission.id), eq(submissionAuthors.userId, user.id))),
  ]);
  const canView = isManager || !!member; // same rule as canViewGroup
  const isAuthor = !!author;
  return {
    submission,
    group,
    canView,
    isManager,
    isAuthor,
    canEdit: canView && (isAuthor || isManager), // authors and managers may edit / upload
  };
}

// The facts the pipeline rules need (see src/lib/pipeline.ts)
export async function getPipelineState(submission: typeof submissions.$inferSelect): Promise<PipelineState> {
  const [[v], [lastDecision]] = await Promise.all([
    db
      .select({ latest: max(manuscriptVersions.version) })
      .from(manuscriptVersions)
      .where(eq(manuscriptVersions.submissionId, submission.id)),
    db
      .select({ latestVersion: reviewDecisions.latestVersion })
      .from(reviewDecisions)
      .where(eq(reviewDecisions.submissionId, submission.id))
      .orderBy(desc(reviewDecisions.round))
      .limit(1),
  ]);
  return {
    status: submission.status,
    approved: !!submission.approvedById,
    hasVenue: !!submission.venueId,
    latestVersion: v?.latest ?? 0,
    latestDecisionVersion: lastDecision ? (lastDecision.latestVersion ?? 0) : null,
  };
}

// Everyone listed as an author, in order
export async function getAuthorIds(submissionId: string) {
  const rows = await db
    .select({ userId: submissionAuthors.userId })
    .from(submissionAuthors)
    .where(eq(submissionAuthors.submissionId, submissionId))
    .orderBy(submissionAuthors.authorOrder);
  return rows.map((r) => r.userId);
}
