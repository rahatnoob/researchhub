// =============================================================
// LIVE UPDATES (server side, tenant-scoped) — a tiny "fingerprint" per scope.
// The browser asks /api/t/[slug]/live; when a fingerprint changes, it refreshes.
// =============================================================

import "server-only";
import { and, count, desc, eq, isNull, max, or } from "drizzle-orm";
import { db } from "@/db";
import {
  activityLogs,
  comments,
  manuscriptVersions,
  notifications,
  reviewAnswers,
  reviewEvidencePackages,
  reviewExistingReviews,
  reviewExtractionValues,
  reviewFindings,
  reviewGaps,
  reviewImportBatches,
  reviewOutcomes,
  reviewProtocolChanges,
  reviewQualityAssessments,
  reviewScreeningVotes,
  reviewSearches,
  reviewStudies,
  reviewTargetVenues,
  reviewTaxonomyNodes,
  tasks,
} from "@/db/schema";
import { canViewTenantGroup } from "./groups";
import { getTenantProjectAccess } from "./projects";
import { getTenantReviewAccess } from "./reviews";
import { getTenantSubmissionAccess } from "./submissions";
import { toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

const SCOPE = /^(notifications|(project|task|submission|group|review):[A-Za-z0-9-]{1,64})$/;
export const MAX_SCOPES = 8;

export function parseScopes(raw: string | null) {
  return [...new Set((raw ?? "").split(","))].filter((s) => SCOPE.test(s)).slice(0, MAX_SCOPES);
}

function hash(values: unknown[]) {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(values)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

async function tenantFingerprint(scope: TenantScope, rawScope: string): Promise<string | null> {
  if (rawScope === "notifications") {
    const visibleToUser = and(
      eq(notifications.userId, scope.userId),
      or(eq(notifications.tenantId, scope.tenantId), isNull(notifications.tenantId)),
    );
    const [[unread], [newest]] = await Promise.all([
      db
        .select({ n: count() })
        .from(notifications)
        .where(and(visibleToUser, eq(notifications.read, false))),
      db
        .select({ id: notifications.id })
        .from(notifications)
        .where(visibleToUser)
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(1),
    ]);
    return hash([unread.n, newest?.id]);
  }

  const [kind, id] = rawScope.split(":");
  if (kind === "project" || kind === "group") {
    if (kind === "project") {
      const access = await getTenantProjectAccess(scope, id);
      if (!access?.canView) return null;
    } else if (!(await canViewTenantGroup(scope, id))) {
      return null;
    }
    const column = kind === "project" ? activityLogs.projectId : activityLogs.groupId;
    const [row] = await db
      .select({ n: count(), at: max(activityLogs.createdAt) })
      .from(activityLogs)
      .where(and(eq(activityLogs.tenantId, scope.tenantId), eq(column, id)));
    return hash([row.n, row.at]);
  }

  if (kind === "task") {
    const [task] = await db
      .select({ projectId: tasks.projectId, updatedAt: tasks.updatedAt })
      .from(tasks)
      .where(eq(tasks.id, id));
    if (!task) return null;
    const access = await getTenantProjectAccess(scope, task.projectId);
    if (!access?.canView) return null;
    const [c] = await db.select({ n: count(), at: max(comments.createdAt) }).from(comments).where(eq(comments.taskId, id));
    return hash([task.updatedAt, c.n, c.at]);
  }

  if (kind === "review") {
    const access = await getTenantReviewAccess(scope, id);
    if (!access?.canView) return null;
    const [[row], [st], [vt], [ext], [out], [gp], [er], [qa], [tx], [tv], [cm], [sr], [ib], [fd], [an], [ep], [pc]] = await Promise.all([
      db
        .select({ n: count(), at: max(activityLogs.createdAt) })
        .from(activityLogs)
        .where(
          and(
            eq(activityLogs.tenantId, scope.tenantId),
            eq(activityLogs.entityType, "review"),
            eq(activityLogs.entityId, id),
          ),
        ),
      db
        .select({ n: count(), at: max(reviewStudies.updatedAt) })
        .from(reviewStudies)
        .where(and(eq(reviewStudies.tenantId, scope.tenantId), eq(reviewStudies.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewScreeningVotes.decidedAt) })
        .from(reviewScreeningVotes)
        .where(and(eq(reviewScreeningVotes.tenantId, scope.tenantId), eq(reviewScreeningVotes.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewExtractionValues.updatedAt) })
        .from(reviewExtractionValues)
        .where(and(eq(reviewExtractionValues.tenantId, scope.tenantId), eq(reviewExtractionValues.reviewId, id))),
      db
        .select({ n: count(), rev: max(reviewOutcomes.revision) })
        .from(reviewOutcomes)
        .where(eq(reviewOutcomes.reviewId, id)),
      db
        .select({ n: count(), at: max(reviewGaps.updatedAt) })
        .from(reviewGaps)
        .where(and(eq(reviewGaps.tenantId, scope.tenantId), eq(reviewGaps.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewExistingReviews.updatedAt) })
        .from(reviewExistingReviews)
        .where(and(eq(reviewExistingReviews.tenantId, scope.tenantId), eq(reviewExistingReviews.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewQualityAssessments.updatedAt) })
        .from(reviewQualityAssessments)
        .where(and(eq(reviewQualityAssessments.tenantId, scope.tenantId), eq(reviewQualityAssessments.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewTaxonomyNodes.createdAt) })
        .from(reviewTaxonomyNodes)
        .where(and(eq(reviewTaxonomyNodes.tenantId, scope.tenantId), eq(reviewTaxonomyNodes.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewTargetVenues.updatedAt) })
        .from(reviewTargetVenues)
        .where(and(eq(reviewTargetVenues.tenantId, scope.tenantId), eq(reviewTargetVenues.reviewId, id))),
      db
        .select({ n: count(), at: max(comments.createdAt) })
        .from(comments)
        .where(eq(comments.reviewId, id)),
      db
        .select({ n: count(), at: max(reviewSearches.searchedAt) })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, scope.tenantId), eq(reviewSearches.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewImportBatches.updatedAt) })
        .from(reviewImportBatches)
        .where(and(eq(reviewImportBatches.tenantId, scope.tenantId), eq(reviewImportBatches.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewFindings.updatedAt), rev: max(reviewFindings.revision) })
        .from(reviewFindings)
        .where(and(eq(reviewFindings.tenantId, scope.tenantId), eq(reviewFindings.reviewId, id))),
      db
        .select({ n: count(), rev: max(reviewAnswers.revision), flagged: max(reviewAnswers.impactFlaggedAt) })
        .from(reviewAnswers)
        .where(eq(reviewAnswers.reviewId, id)),
      db
        .select({ n: count(), at: max(reviewEvidencePackages.createdAt) })
        .from(reviewEvidencePackages)
        .where(and(eq(reviewEvidencePackages.tenantId, scope.tenantId), eq(reviewEvidencePackages.reviewId, id))),
      db
        .select({ n: count(), at: max(reviewProtocolChanges.createdAt) })
        .from(reviewProtocolChanges)
        .where(eq(reviewProtocolChanges.reviewId, id)),
    ]);
    const { review } = access;
    return hash([
      review.updatedAt,
      review.phase,
      review.protocolLockedAt,
      review.topicApprovedAt,
      review.searchesConfirmedAt,
      review.searchesConfirmedSignature,
      review.amendmentReviewedAt,
      review.amendmentReviewedChangeId,
      review.reportingConfirmedAt,
      review.reportingConfirmedSignature,
      row.n,
      row.at,
      st.n,
      st.at,
      vt.n,
      vt.at,
      ext.n,
      ext.at,
      out.n,
      out.rev,
      gp.n,
      gp.at,
      er.n,
      er.at,
      qa.n,
      qa.at,
      tx.n,
      tx.at,
      tv.n,
      tv.at,
      cm.n,
      cm.at,
      sr.n,
      sr.at,
      ib.n,
      ib.at,
      fd.n,
      fd.at,
      fd.rev,
      an.n,
      an.rev,
      an.flagged,
      ep.n,
      ep.at,
      pc.n,
      pc.at,
    ]);
  }

  const access = await getTenantSubmissionAccess(scope, id);
  if (!access?.canView) return null;
  const [[c], [v]] = await Promise.all([
    db.select({ n: count(), at: max(comments.createdAt) }).from(comments).where(eq(comments.submissionId, id)),
    db.select({ latest: max(manuscriptVersions.version) }).from(manuscriptVersions).where(eq(manuscriptVersions.submissionId, id)),
  ]);
  const { submission } = access;
  return hash([submission.updatedAt, submission.status, c.n, c.at, v.latest]);
}

export async function tenantFingerprints(ctx: TenantContext | TenantScope, scopes: string[]) {
  const scope = toTenantScope(ctx);
  const results = await Promise.all(scopes.map(async (s) => [s, await tenantFingerprint(scope, s)] as const));
  return Object.fromEntries(results.filter(([, value]) => value !== null)) as Record<string, string>;
}
