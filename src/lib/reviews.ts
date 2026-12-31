// =============================================================
// SYSTEMATIC REVIEW PERMISSIONS & QUERIES (pure DAL, tenant-scoped)
// No next/* or react imports so Node unit tests can import directly.
//
//   canView       → tenant admin, group supervisor, or group member
//   canContribute → same as canView (group members + managers)
//   canManage     → tenant admin or the group's supervisor
// =============================================================

import "server-only";
import { and, isNotNull, isNull, desc, eq, inArray, or } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import {
  libraryReferences,
  literatureReviews,
  projects,
  researchGroups,
  reviewQualityCriteria,
  reviewStudies,
  reviewTaxonomyNodes,
  submissions,
} from "@/db/schema";
import { viewableTenantGroupIds } from "./projects";
import { getEffectiveGroupPermissions, getTenantGroupsWithPermission } from "./rbac";
import type { ReviewPhase } from "./review-templates";
import { contains } from "./search";
import { toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

export async function getTenantReviewAccess(ctx: TenantContext | TenantScope, reviewId: string) {
  const scope = toTenantScope(ctx);
  const [row] = await db
    .select({
      review: literatureReviews,
      group: {
        id: researchGroups.id,
        name: researchGroups.name,
        supervisorId: researchGroups.supervisorId,
      },
    })
    .from(literatureReviews)
    .innerJoin(researchGroups, eq(literatureReviews.groupId, researchGroups.id))
    .where(
      and(
        eq(literatureReviews.id, reviewId.slice(0, 100)),
        eq(literatureReviews.tenantId, scope.tenantId),
        eq(researchGroups.tenantId, scope.tenantId),
      ),
    );
  if (!row) return undefined;

  const resolved = await getEffectiveGroupPermissions(scope, row.review.groupId, {
    supervisorId: row.group.supervisorId,
  });
  const canView = resolved.exists && resolved.permissions.has("view_group");
  const canManage = canView && resolved.permissions.has("manage_reviews");
  const canContribute = canView && (resolved.permissions.has("contribute_reviews") || canManage);
  const canModerateComments = canView && (resolved.permissions.has("moderate_comments") || canManage);
  const canCreateSubmissions =
    canView && (resolved.permissions.has("create_submissions") || resolved.permissions.has("approve_submissions"));
  return {
    review: row.review,
    group: row.group,
    supervisorId: row.group.supervisorId,
    canView,
    canContribute,
    canManage,
    canModerateComments,
    canCreateSubmissions,
  };
}

export async function listViewableTenantReviews(
  ctx: TenantContext | TenantScope,
  filters?: {
    archived?: boolean;
    phaseGroup?: "exploratory" | "protocol" | "formal" | "completed";
    phase?: ReviewPhase;
    groupId?: string;
    area?: string;
    q?: string;
  },
) {
  const scope = toTenantScope(ctx);
  const groupIds = await viewableTenantGroupIds(scope);
  if (groupIds.length === 0) return [];

  let phaseFilter;
  if (filters?.phase) {
    phaseFilter = eq(literatureReviews.phase, filters.phase);
  } else if (filters?.phaseGroup === "exploratory") {
    phaseFilter = eq(literatureReviews.phase, "exploratory");
  } else if (filters?.phaseGroup === "protocol") {
    phaseFilter = inArray(literatureReviews.phase, ["protocol_draft", "protocol_locked"]);
  } else if (filters?.phaseGroup === "formal") {
    phaseFilter = inArray(literatureReviews.phase, ["searching", "screening", "extraction", "synthesis", "manuscript"]);
  } else if (filters?.phaseGroup === "completed") {
    phaseFilter = eq(literatureReviews.phase, "completed");
  }

  return db
    .select({
      id: literatureReviews.id,
      groupId: literatureReviews.groupId,
      groupName: researchGroups.name,
      title: literatureReviews.title,
      topic: literatureReviews.topic,
      phase: literatureReviews.phase,
      researchArea: literatureReviews.researchArea,
      frameworkType: literatureReviews.frameworkType,
      topicApprovedAt: literatureReviews.topicApprovedAt,
      protocolLockedAt: literatureReviews.protocolLockedAt,
      updatedAt: literatureReviews.updatedAt,
      createdAt: literatureReviews.createdAt,
    })
    .from(literatureReviews)
    .innerJoin(researchGroups, eq(literatureReviews.groupId, researchGroups.id))
    .where(
      and(
        eq(literatureReviews.tenantId, scope.tenantId),
        eq(researchGroups.tenantId, scope.tenantId),
        inArray(literatureReviews.groupId, groupIds),
        filters?.groupId ? eq(literatureReviews.groupId, filters.groupId) : undefined,
        filters?.archived ? isNotNull(literatureReviews.archivedAt) : isNull(literatureReviews.archivedAt),
        phaseFilter,
        filters?.area ? eq(literatureReviews.researchArea, filters.area) : undefined,
        filters?.q
          ? or(contains(literatureReviews.title, filters.q), contains(literatureReviews.topic, filters.q))
          : undefined,
      ),
    )
    .orderBy(desc(literatureReviews.updatedAt));
}

// Groups in this tenant where the user can start a systematic review
// (admin → all tenant groups; supervisor/researcher → groups they lead or belong to)
export async function reviewableTenantGroups(ctx: TenantContext | TenantScope) {
  const scope = toTenantScope(ctx);
  return getTenantGroupsWithPermission(scope, "contribute_reviews");
}

// Verify a linked project belongs to the exact same tenant AND group
export async function validateReviewProjectLink(
  tenantId: string,
  groupId: string,
  projectId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId), eq(projects.groupId, groupId)));
  return !!row;
}

// Verify a linked submission belongs to the exact same tenant AND group
export async function validateReviewSubmissionLink(
  tenantId: string,
  groupId: string,
  submissionId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: submissions.id })
    .from(submissions)
    .where(and(eq(submissions.id, submissionId), eq(submissions.tenantId, tenantId), eq(submissions.groupId, groupId)));
  return !!row;
}

// Verify a linked library reference belongs to the exact same tenant AND group
export async function validateReviewReferenceLink(
  tenantId: string,
  groupId: string,
  referenceId: string,
  database: DbOrTx = db,
): Promise<boolean> {
  const [row] = await database
    .select({ id: libraryReferences.id })
    .from(libraryReferences)
    .where(
      and(
        eq(libraryReferences.id, referenceId),
        eq(libraryReferences.tenantId, tenantId),
        eq(libraryReferences.groupId, groupId),
      ),
    );
  return !!row;
}

// Verify a linked study belongs to the exact same tenant AND review
export async function validateReviewStudyLink(
  tenantId: string,
  reviewId: string,
  studyId: string,
  database: DbOrTx = db,
): Promise<boolean> {
  const [row] = await database
    .select({ id: reviewStudies.id })
    .from(reviewStudies)
    .where(
      and(
        eq(reviewStudies.id, studyId),
        eq(reviewStudies.tenantId, tenantId),
        eq(reviewStudies.reviewId, reviewId),
      ),
    );
  return !!row;
}

// Verify a linked quality criterion belongs to the exact same tenant AND review
export async function validateReviewQualityCriterionLink(
  tenantId: string,
  reviewId: string,
  criterionId: string,
  database: DbOrTx = db,
): Promise<boolean> {
  const [row] = await database
    .select({ id: reviewQualityCriteria.id })
    .from(reviewQualityCriteria)
    .where(
      and(
        eq(reviewQualityCriteria.id, criterionId),
        eq(reviewQualityCriteria.tenantId, tenantId),
        eq(reviewQualityCriteria.reviewId, reviewId),
      ),
    );
  return !!row;
}

// Verify a linked taxonomy node belongs to the exact same tenant AND review
export async function validateReviewTaxonomyNodeLink(
  tenantId: string,
  reviewId: string,
  nodeId: string,
  database: DbOrTx = db,
): Promise<boolean> {
  const [row] = await database
    .select({ id: reviewTaxonomyNodes.id })
    .from(reviewTaxonomyNodes)
    .where(
      and(
        eq(reviewTaxonomyNodes.id, nodeId),
        eq(reviewTaxonomyNodes.tenantId, tenantId),
        eq(reviewTaxonomyNodes.reviewId, reviewId),
      ),
    );
  return !!row;
}

// Allocate sequential paper codes (P001, P002, ...) inside a review
export async function nextPaperCodes(
  reviewId: string,
  countNeeded: number,
  database: DbOrTx = db,
): Promise<string[]> {
  if (countNeeded <= 0) return [];
  const rows = await database
    .select({ paperCode: reviewStudies.paperCode })
    .from(reviewStudies)
    .where(eq(reviewStudies.reviewId, reviewId));
  let maxNum = 0;
  for (const r of rows) {
    const m = /^P(\d+)$/i.exec(r.paperCode);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return Array.from({ length: countNeeded }, (_, i) => `P${String(maxNum + i + 1).padStart(3, "0")}`);
}
