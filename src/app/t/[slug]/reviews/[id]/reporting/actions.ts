// =============================================================
// REPORTING, EXTERNAL MANUSCRIPT VERSIONS, IMMUTABLE EVIDENCE
// PACKAGES & SUBMISSIONS HANDOFF ACTIONS (Release 7)
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, asc, eq, isNull, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVIDENCE_PACKAGE_KINDS,
  REVIEW_PHASES,
  groupMembers,
  literatureReviews,
  reviewEvidencePackages,
  reviewExternalManuscripts,
  reviewFindings,
  reviewQuestions,
  reviewReportingLocations,
  reviewStudies,
  submissionAuthors,
  submissionReferences,
  submissions,
  tenantMemberships,
  users,
  type EvidencePackageManifest,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { sha256 } from "@/lib/crypto";
import { loadReviewFinalExportReadiness } from "@/lib/export-readiness";
import { loadReviewPipelineProgress } from "@/lib/review-progress-server";
import type { FormState } from "@/lib/form-state";
import { PRISMA_2020_ITEMS } from "@/lib/prisma";
import { requireReviewAccess } from "@/lib/review-access";
import { denyAccess } from "@/lib/security-log";
import { getTenantSubmissionAccess, isTenantVenue } from "@/lib/submissions";

async function loadReview(formData: FormData) {
  return requireReviewAccess(formData, { actionLabel: "modify review reporting" });
}

function refreshReporting(basePath: string, reviewId: string, groupId?: string) {
  refreshReviewLayout(basePath, reviewId, groupId);
  revalidatePath(`${basePath}/submissions`);
}

const OptionalUrl = z.union([
  z.url({ protocol: /^https?$/, error: "Enter a full URL starting with https://" }).max(500),
  z.literal(""),
]);

// ---------------- EXTERNAL MANUSCRIPT VERSIONS ----------------

const RegisterManuscriptSchema = z.object({
  label: z.string().trim().min(3, "Enter a version label (at least 3 characters).").max(160),
  externalUrl: OptionalUrl,
  fileName: z.string().trim().max(200),
  notes: z.string().trim().max(1000),
});

export async function registerExternalManuscript(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = RegisterManuscriptSchema.safeParse({
    label: String(formData.get("label") ?? ""),
    externalUrl: String(formData.get("externalUrl") ?? "").trim(),
    fileName: String(formData.get("fileName") ?? ""),
    notes: String(formData.get("notes") ?? ""),
  });
  if (!parsed.success) {
    return { message: "Please check the manuscript version details.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;

  const created = await db.transaction(async (tx) => {
    const [last] = await tx
      .select({ maxVer: max(reviewExternalManuscripts.versionNumber) })
      .from(reviewExternalManuscripts)
      .where(and(eq(reviewExternalManuscripts.tenantId, ctx.tenant.id), eq(reviewExternalManuscripts.reviewId, review.id)));
    const versionNumber = (last?.maxVer ?? 0) + 1;
    const [row] = await tx
      .insert(reviewExternalManuscripts)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        versionNumber,
        label: d.label,
        externalUrl: d.externalUrl || null,
        fileName: d.fileName || null,
        notes: d.notes || null,
        createdById: ctx.user.id,
      })
      .returning();
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `registered external manuscript v${versionNumber} (${d.label})`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return row;
  });

  refreshReporting(ctx.basePath, review.id);
  return { success: `Registered manuscript v${created.versionNumber} — ${created.label}` };
}

export async function updateExternalManuscript(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const externalManuscriptId = String(formData.get("externalManuscriptId") ?? "").trim();

  const parsed = RegisterManuscriptSchema.safeParse({
    label: String(formData.get("label") ?? ""),
    externalUrl: String(formData.get("externalUrl") ?? "").trim(),
    fileName: String(formData.get("fileName") ?? ""),
    notes: String(formData.get("notes") ?? ""),
  });
  if (!parsed.success) {
    return { message: "Please check the manuscript version details.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;

  const [existingMs] = await db
    .select()
    .from(reviewExternalManuscripts)
    .where(
      and(
        eq(reviewExternalManuscripts.id, externalManuscriptId),
        eq(reviewExternalManuscripts.tenantId, ctx.tenant.id),
        eq(reviewExternalManuscripts.reviewId, review.id),
      ),
    );
  if (!existingMs) return { message: "External manuscript version not found." };

  const nextUrl = d.externalUrl || null;
  const nextFile = d.fileName || null;
  const docIdentityChanged = nextUrl !== existingMs.externalUrl || nextFile !== existingMs.fileName;
  if (docIdentityChanged) {
    const confirmedLocs = await db
      .select({ id: reviewReportingLocations.id })
      .from(reviewReportingLocations)
      .where(
        and(
          eq(reviewReportingLocations.tenantId, ctx.tenant.id),
          eq(reviewReportingLocations.reviewId, review.id),
          eq(reviewReportingLocations.externalManuscriptId, existingMs.id),
          eq(reviewReportingLocations.confirmed, true),
        ),
      )
      .limit(1);
    const replacingPopulatedDoc =
      (existingMs.externalUrl !== null && nextUrl !== existingMs.externalUrl) ||
      (existingMs.fileName !== null && nextFile !== existingMs.fileName);
    if (confirmedLocs.length > 0 || replacingPopulatedDoc) {
      return {
        message:
          "To replace the manuscript file or URL, register a new manuscript version (vN+1) so existing PRISMA confirmations stay pinned to the original document.",
      };
    }
  }

  const [updated] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(reviewExternalManuscripts)
      .set({
        label: d.label,
        externalUrl: d.externalUrl || null,
        fileName: d.fileName || null,
        notes: d.notes || null,
      })
      .where(
        and(
          eq(reviewExternalManuscripts.id, externalManuscriptId),
          eq(reviewExternalManuscripts.tenantId, ctx.tenant.id),
          eq(reviewExternalManuscripts.reviewId, review.id),
        ),
      )
      .returning({ versionNumber: reviewExternalManuscripts.versionNumber });
    if (rows.length === 0) return [];
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated external manuscript v${rows[0].versionNumber} (${d.label})`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return rows;
  });
  if (!updated) return { message: "External manuscript version not found." };

  refreshReporting(ctx.basePath, review.id);
  return { success: `Updated manuscript v${updated.versionNumber} — ${d.label}` };
}

export async function deleteExternalManuscript(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const externalManuscriptId = String(formData.get("externalManuscriptId") ?? "").trim();

  const [ms] = await db
    .select({ id: reviewExternalManuscripts.id, versionNumber: reviewExternalManuscripts.versionNumber, label: reviewExternalManuscripts.label })
    .from(reviewExternalManuscripts)
    .where(
      and(
        eq(reviewExternalManuscripts.id, externalManuscriptId),
        eq(reviewExternalManuscripts.tenantId, ctx.tenant.id),
        eq(reviewExternalManuscripts.reviewId, review.id),
      ),
    );
  if (!ms) return { message: "External manuscript version not found." };

  const linkedPackages = await db
    .select({ id: reviewEvidencePackages.id })
    .from(reviewEvidencePackages)
    .where(
      and(
        eq(reviewEvidencePackages.tenantId, ctx.tenant.id),
        eq(reviewEvidencePackages.reviewId, review.id),
        eq(reviewEvidencePackages.externalManuscriptId, ms.id),
      ),
    )
    .limit(1);
  if (linkedPackages.length > 0) {
    return {
      message: `Cannot delete manuscript v${ms.versionNumber} because an immutable evidence package references it.`,
    };
  }

  await db.transaction(async (tx) => {
    if (review.handoffManuscriptId === ms.id) {
      await tx
        .update(literatureReviews)
        .set({ handoffManuscriptId: null, updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    } else {
      await tx
        .update(literatureReviews)
        .set({ updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    }
    await tx
      .delete(reviewExternalManuscripts)
      .where(
        and(
          eq(reviewExternalManuscripts.id, ms.id),
          eq(reviewExternalManuscripts.tenantId, ctx.tenant.id),
          eq(reviewExternalManuscripts.reviewId, review.id),
        ),
      );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted external manuscript v${ms.versionNumber} (${ms.label})`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReporting(ctx.basePath, review.id);
  return { success: `Deleted manuscript v${ms.versionNumber}` };
}

// ---------------- VERSION-SCOPED PRISMA REPORTING LOCATIONS ----------------

const PRISMA_KEYS = new Set(PRISMA_2020_ITEMS.map((i) => i.key));

export async function saveReportingLocation(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const externalManuscriptId = String(formData.get("externalManuscriptId") ?? "").trim();
  const itemKey = String(formData.get("itemKey") ?? "").trim();
  const location = String(formData.get("location") ?? "").trim().slice(0, 300);
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  const confirmed = formData.get("confirmed") === "1";

  if (!PRISMA_KEYS.has(itemKey)) return { message: "Unknown PRISMA 2020 item." };

  const [ms] = await db
    .select({ id: reviewExternalManuscripts.id, versionNumber: reviewExternalManuscripts.versionNumber })
    .from(reviewExternalManuscripts)
    .where(
      and(
        eq(reviewExternalManuscripts.id, externalManuscriptId),
        eq(reviewExternalManuscripts.tenantId, ctx.tenant.id),
        eq(reviewExternalManuscripts.reviewId, review.id),
      ),
    );
  if (!ms) return { message: "Select a valid external manuscript version." };

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .insert(reviewReportingLocations)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        externalManuscriptId: ms.id,
        itemKey,
        location: location || null,
        confirmed,
        note: note || null,
        confirmedById: confirmed ? ctx.user.id : null,
        confirmedAt: confirmed ? now : null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [reviewReportingLocations.externalManuscriptId, reviewReportingLocations.itemKey],
        set: {
          location: location || null,
          confirmed,
          note: note || null,
          confirmedById: confirmed ? ctx.user.id : null,
          confirmedAt: confirmed ? now : null,
          updatedAt: now,
        },
      });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `${confirmed ? "confirmed" : "saved"} PRISMA ${itemKey} location on manuscript v${ms.versionNumber}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReporting(ctx.basePath, review.id);
  return { success: confirmed ? `Confirmed ${itemKey} on v${ms.versionNumber}` : `Saved ${itemKey} location on v${ms.versionNumber}` };
}

// ---------------- IMMUTABLE EVIDENCE PACKAGES ----------------

export async function createEvidencePackage(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const kindParsed = z.enum(EVIDENCE_PACKAGE_KINDS).safeParse(String(formData.get("kind") ?? "draft"));
  if (!kindParsed.success) return { message: "Choose Draft or Final package kind." };
  const kind = kindParsed.data;
  const label = String(formData.get("label") ?? "").trim().slice(0, 160);
  const externalManuscriptId = String(formData.get("externalManuscriptId") ?? "").trim();

  if (label.length < 3) return { message: "Enter a package label (at least 3 characters)." };

  const evalRes = await loadReviewFinalExportReadiness(ctx.tenant.id, review);
  if (kind === "final" && !evalRes.readiness.canExportFinal) {
    return {
      message: `Cannot create final evidence package: ${evalRes.readiness.blockers.map((b) => b.message).join(" ")}`,
    };
  }

  let linkedMs: typeof reviewExternalManuscripts.$inferSelect | null = null;
  if (externalManuscriptId) {
    const [row] = await db
      .select()
      .from(reviewExternalManuscripts)
      .where(
        and(
          eq(reviewExternalManuscripts.id, externalManuscriptId),
          eq(reviewExternalManuscripts.tenantId, ctx.tenant.id),
          eq(reviewExternalManuscripts.reviewId, review.id),
        ),
      );
    if (!row) return { message: "Selected external manuscript version not found." };
    linkedMs = row;
  }

  const [findingsRows, questionsRows, reportingRows] = await Promise.all([
    db
      .select({
        id: reviewFindings.id,
        questionId: reviewFindings.questionId,
        title: reviewFindings.title,
        revision: reviewFindings.revision,
        impactStatus: reviewFindings.impactStatus,
      })
      .from(reviewFindings)
      .where(and(eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id))),
    db.select({ id: reviewQuestions.id, code: reviewQuestions.code }).from(reviewQuestions).where(eq(reviewQuestions.reviewId, review.id)),
    linkedMs
      ? db
          .select({
            itemKey: reviewReportingLocations.itemKey,
            location: reviewReportingLocations.location,
            confirmed: reviewReportingLocations.confirmed,
          })
          .from(reviewReportingLocations)
          .where(
            and(
              eq(reviewReportingLocations.tenantId, ctx.tenant.id),
              eq(reviewReportingLocations.reviewId, review.id),
              eq(reviewReportingLocations.externalManuscriptId, linkedMs.id),
            ),
          )
      : Promise.resolve([]),
  ]);

  const qCodeById = new Map(questionsRows.map((q) => [q.id, q.code]));
  const manifest: EvidencePackageManifest = {
    schemaVersion: 1,
    kind,
    label,
    generatedAt: new Date().toISOString(),
    reviewId: review.id,
    reviewTitle: review.title,
    protocolLockedAt: review.protocolLockedAt ? review.protocolLockedAt.toISOString() : null,
    protocolAmendmentsCount: evalRes.protocolAmendmentsCount,
    protocolCoreComplete: evalRes.protocolReadiness.canLock,
    externalManuscript: linkedMs
      ? {
          id: linkedMs.id,
          versionNumber: linkedMs.versionNumber,
          label: linkedMs.label,
          externalUrl: linkedMs.externalUrl,
          fileName: linkedMs.fileName,
        }
      : null,
    submissionId: review.submissionId,
    prismaReconciled: evalRes.prismaReconciliation.reconciled,
    prismaExceptionNote: review.prismaExceptionNote,
    prismaExceptionSignature: review.prismaExceptionSignature,
    prismaCounts: evalRes.prismaCounts as unknown as Record<string, unknown>,
    counts: {
      totalStudies: evalRes.counts.totalStudies,
      formalStudies: evalRes.counts.formalStudies,
      includedStudies: evalRes.counts.includedStudies,
      excludedTA: evalRes.counts.excludedTA,
      excludedFT: evalRes.counts.excludedFT,
      findings: evalRes.counts.findings,
      answers: evalRes.counts.answers,
      confirmedPrismaItems: reportingRows.filter((r) => r.confirmed).length,
    },
    findingsSummary: findingsRows.map((f) => ({
      id: f.id,
      questionCode: qCodeById.get(f.questionId) ?? "RQ",
      title: f.title,
      revision: f.revision,
      impactStatus: f.impactStatus,
    })),
    reportingLocations: reportingRows,
  };

  const digest = sha256(JSON.stringify(manifest));

  const progressData = await loadReviewPipelineProgress(ctx.tenant.id, review.id, ctx.user.id);
  const created = await db.transaction(async (tx) => {
    const [last] = await tx
      .select({ maxNum: max(reviewEvidencePackages.packageNumber) })
      .from(reviewEvidencePackages)
      .where(and(eq(reviewEvidencePackages.tenantId, ctx.tenant.id), eq(reviewEvidencePackages.reviewId, review.id)));
    const packageNumber = (last?.maxNum ?? 0) + 1;
    const [pkg] = await tx
      .insert(reviewEvidencePackages)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        packageNumber,
        kind,
        label,
        externalManuscriptId: linkedMs?.id ?? null,
        submissionId: review.submissionId,
        protocolRevision: evalRes.protocolAmendmentsCount,
        includedCount: evalRes.counts.includedStudies,
        findingsCount: evalRes.counts.findings,
        digest,
        manifest,
        createdById: ctx.user.id,
      })
      .returning();
    if (kind === "final" && progressData) {
      await tx
        .update(literatureReviews)
        .set({
          reportingConfirmedAt: new Date(),
          reportingConfirmedById: ctx.user.id,
          reportingConfirmedSignature: progressData.liveReportingSignature,
          updatedAt: new Date(),
        })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `created ${kind} evidence package #${packageNumber} (${label})`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return pkg;
  });

  refreshReporting(ctx.basePath, review.id);
  return { success: `Archived ${kind} evidence package #${created.packageNumber} (sha256:${created.digest.slice(0, 10)})` };
}

export async function confirmReportingReady(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const evalRes = await loadReviewFinalExportReadiness(ctx.tenant.id, review);
  if (!evalRes.readiness.canExportFinal) {
    return {
      message: `Resolve ${evalRes.readiness.blockers.length} final-export blocker${evalRes.readiness.blockers.length === 1 ? "" : "s"} before confirming reporting complete.`,
    };
  }
  const progressData = await loadReviewPipelineProgress(ctx.tenant.id, review.id, ctx.user.id);
  if (!progressData) return { message: "Review not found." };
  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        reportingConfirmedAt: new Date(),
        reportingConfirmedById: ctx.user.id,
        reportingConfirmedSignature: progressData.liveReportingSignature,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `confirmed reporting & PRISMA complete for review ${review.title}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });
  refreshReporting(ctx.basePath, review.id);
  return { success: "Reporting & PRISMA confirmed complete" };
}

// ---------------- SCREEN 20: EXTERNAL MANUSCRIPT HANDOFF TO SUBMISSIONS ----------------

export async function handoffExternalManuscriptToSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const externalManuscriptId = String(formData.get("externalManuscriptId") ?? "").trim();
  const rawVenueId = String(formData.get("venueId") ?? "").trim();

  let linkedMs: { id: string; versionNumber: number; label: string } | null = null;
  if (externalManuscriptId) {
    const [row] = await db
      .select({
        id: reviewExternalManuscripts.id,
        versionNumber: reviewExternalManuscripts.versionNumber,
        label: reviewExternalManuscripts.label,
      })
      .from(reviewExternalManuscripts)
      .where(
        and(
          eq(reviewExternalManuscripts.id, externalManuscriptId),
          eq(reviewExternalManuscripts.tenantId, ctx.tenant.id),
          eq(reviewExternalManuscripts.reviewId, review.id),
        ),
      );
    if (!row) return { message: "Selected external manuscript version not found." };
    linkedMs = row;
  }

  // Case A: Already linked submission — record new handoff revision WITHOUT creating a second submission
  // and WITHOUT overwriting any existing evidence package.
  if (review.submissionId) {
    const subAccess = await getTenantSubmissionAccess(ctx, review.submissionId);
    if (!subAccess?.canView) return denyAccess(ctx.user, "update review submission handoff", ctx.tenant.id);
    if (!access.canManage && !access.canContribute) {
      return denyAccess(ctx.user, "update review submission handoff", ctx.tenant.id);
    }

    await db.transaction(async (tx) => {
      await tx
        .update(literatureReviews)
        .set({ handoffManuscriptId: linkedMs?.id ?? null, updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: linkedMs
            ? `updated submission handoff pointer to manuscript v${linkedMs.versionNumber} (${linkedMs.label})`
            : "cleared submission handoff manuscript pointer",
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
    });

    refreshReporting(ctx.basePath, review.id, review.groupId);
    revalidatePath(`${ctx.basePath}/submissions/${review.submissionId}`);
    return {
      success: linkedMs
        ? `Recorded handoff to existing submission for v${linkedMs.versionNumber} (earlier evidence packages preserved).`
        : "Updated submission handoff pointer.",
    };
  }

  // Case B: Not yet promoted — create linked drafting submission once
  if (!access.canCreateSubmissions && !access.canManage) {
    return denyAccess(ctx.user, "promote review to submission", ctx.tenant.id);
  }
  if (!review.protocolLockedAt) return { message: "Lock the protocol before promoting to Submissions." };
  const abstract = review.manuscriptDraft?.abstract || review.objective || review.topic;
  if (abstract.length > 5000 || review.title.length > 300) {
    return { message: "Shorten the title to 300 characters and abstract to 5,000 before promotion." };
  }

  let venueId: string | null = null;
  if (rawVenueId) {
    if (!(await isTenantVenue(ctx.tenant.id, rawVenueId))) {
      return { message: "Selected venue does not belong to this workspace." };
    }
    venueId = rawVenueId;
  }

  const created = await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select({ submissionId: literatureReviews.submissionId, phase: literatureReviews.phase })
      .from(literatureReviews)
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    if (!fresh || fresh.submissionId) return null;

    const activeMembers = await tx
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .innerJoin(
        tenantMemberships,
        and(
          eq(tenantMemberships.tenantId, ctx.tenant.id),
          eq(tenantMemberships.userId, groupMembers.userId),
          eq(tenantMemberships.disabled, false),
        ),
      )
      .innerJoin(users, and(eq(users.id, groupMembers.userId), eq(users.disabled, false)))
      .where(eq(groupMembers.groupId, review.groupId));
    const authorIds = [ctx.user.id, ...activeMembers.map((m) => m.userId).filter((id) => id !== ctx.user.id)];

    const [sub] = await tx
      .insert(submissions)
      .values({
        tenantId: ctx.tenant.id,
        groupId: review.groupId,
        projectId: review.projectId,
        venueId,
        title: review.title,
        abstract,
        status: "drafting",
        researchArea: review.researchArea,
        correspondingAuthorId: ctx.user.id,
      })
      .returning();

    const manuscriptIdx = REVIEW_PHASES.indexOf("manuscript");
    const currentIdx = REVIEW_PHASES.indexOf(fresh.phase);
    const nextPhase = currentIdx < manuscriptIdx ? ("manuscript" as const) : fresh.phase;

    const [linked] = await tx
      .update(literatureReviews)
      .set({
        submissionId: sub.id,
        handoffManuscriptId: linkedMs?.id ?? null,
        phase: nextPhase,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(literatureReviews.id, review.id),
          eq(literatureReviews.tenantId, ctx.tenant.id),
          isNull(literatureReviews.submissionId),
        ),
      )
      .returning({ id: literatureReviews.id });

    if (!linked) {
      await tx.delete(submissions).where(eq(submissions.id, sub.id));
      return null;
    }

    await tx.insert(submissionAuthors).values(
      authorIds.map((userId, idx) => ({
        submissionId: sub.id,
        userId,
        authorOrder: idx + 1,
      })),
    );

    const includedStudies = await tx
      .select({ referenceId: reviewStudies.referenceId })
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.reviewId, review.id),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.finalDecision, "included"),
        ),
      )
      .orderBy(asc(reviewStudies.paperCode));

    if (includedStudies.length > 0) {
      await tx
        .insert(submissionReferences)
        .values(includedStudies.map((s) => ({ submissionId: sub.id, referenceId: s.referenceId })))
        .onConflictDoNothing();
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `handed off review${linkedMs ? ` (v${linkedMs.versionNumber})` : ""} to paper submission`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );

    return { id: sub.id, refCount: includedStudies.length };
  });

  if (!created) return { message: "This review is already linked to a paper submission." };
  refreshReporting(ctx.basePath, review.id, review.groupId);
  return {
    success: `Created linked paper submission (${created.refCount} included reference${created.refCount === 1 ? "" : "s"} copied${linkedMs ? `, manuscript v${linkedMs.versionNumber}` : ""}).`,
  };
}

// ---------------- PRISMA RECONCILIATION EXCEPTION NOTE (Medium #7) ----------------

export async function savePrismaExceptionNote(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const note = String(formData.get("prismaExceptionNote") ?? "").trim().slice(0, 1000);
  if (note && note.length < 10) {
    return { message: "Document a clear explanation (at least 10 characters), or leave blank to clear." };
  }

  const evalReadiness = await loadReviewFinalExportReadiness(ctx.tenant.id, review);
  const nextSignature = note ? evalReadiness.prismaDiscrepancySignature || null : null;

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        prismaExceptionNote: note || null,
        prismaExceptionSignature: nextSignature,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: note ? "documented a PRISMA reconciliation exception" : "cleared PRISMA reconciliation exception",
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshReporting(ctx.basePath, review.id);
  return { success: note ? "PRISMA reconciliation exception saved" : "PRISMA reconciliation exception cleared" };
}
