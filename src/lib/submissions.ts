// =============================================================
// SUBMISSION PERMISSIONS
//   canViewSubmission → admin, the group's supervisor, or any group member
//   managers          → admin, or the group's supervisor
//   authors           → rows in submission_authors
// Every submission page, action and file download checks these.
// =============================================================

import "server-only";
import { and, desc, eq, inArray, max } from "drizzle-orm";
import { db } from "@/db";
import {
  manuscriptVersions,
  researchGroups,
  reviewDecisions,
  submissionAuthors,
  submissions,
  tenantMemberships,
  users,
  venues,
} from "@/db/schema";
import { canViewTenantGroup } from "./groups";
import type { PipelineState } from "./pipeline";
import { getEffectiveGroupPermissions } from "./rbac";
import { toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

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

// =============================================================
// MULTI-TENANT SUBMISSION HELPERS
// =============================================================

export async function canViewTenantSubmission(
  ctx: TenantContext | TenantScope,
  submission: { groupId: string; tenantId?: string | null },
) {
  const scope = toTenantScope(ctx);
  if (submission.tenantId !== undefined && submission.tenantId !== scope.tenantId) return false;
  return canViewTenantGroup(scope, submission.groupId);
}

export async function getTenantSubmissionAccess(ctx: TenantContext | TenantScope, submissionId: string) {
  const scope = toTenantScope(ctx);
  const [row] = await db
    .select({
      submission: submissions,
      group: { id: researchGroups.id, name: researchGroups.name, supervisorId: researchGroups.supervisorId },
    })
    .from(submissions)
    .innerJoin(researchGroups, eq(submissions.groupId, researchGroups.id))
    .where(
      and(
        eq(submissions.id, submissionId),
        eq(submissions.tenantId, scope.tenantId),
        eq(researchGroups.tenantId, scope.tenantId),
      ),
    );
  if (!row) return undefined;
  const { submission, group } = row;
  const [resolved, [author]] = await Promise.all([
    getEffectiveGroupPermissions(scope, group.id, { supervisorId: group.supervisorId }),
    db
      .select({ userId: submissionAuthors.userId })
      .from(submissionAuthors)
      .where(and(eq(submissionAuthors.submissionId, submission.id), eq(submissionAuthors.userId, scope.userId))),
  ]);
  const canView = resolved.exists && resolved.permissions.has("view_group");
  const isManager = canView && resolved.permissions.has("approve_submissions");
  const canModerateComments = canView && (resolved.permissions.has("moderate_comments") || isManager);
  const isAuthor = !!author;
  return {
    submission,
    group,
    canView,
    isManager,
    canModerateComments,
    isAuthor,
    canEdit: canView && (isAuthor || isManager),
  };
}

export async function isTenantVenue(tenantId: string, venueId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: venues.id })
    .from(venues)
    .where(and(eq(venues.id, venueId), eq(venues.tenantId, tenantId)));
  return !!row;
}

export async function filterValidTenantUsers(tenantId: string, userIds: string[]): Promise<string[]> {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (unique.length === 0) return [];
  const rows = await db
    .select({ userId: tenantMemberships.userId })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        inArray(tenantMemberships.userId, unique),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    );
  const valid = new Set(rows.map((r) => r.userId));
  return unique.filter((id) => valid.has(id));
}
