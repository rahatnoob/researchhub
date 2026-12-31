// =============================================================
// LANDSCAPE & VERIFICATION MATRICES ACTIONS (Phase 3)
//   • Existing-Review Comparison Matrix (§8 — Review-of-Reviews)
//   • Debate & Research-Gap Verification Matrix (§7 & §15)
// Every action verifies tenant membership, review access, and
// cross-tenant / cross-review study link integrity.
// =============================================================

"use server";

import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EXISTING_REVIEW_TYPES,
  GAP_FORMAL_OUTCOMES,
  GAP_LINK_STANCES,
  GAP_STATUSES,
  GAP_VALIDATION_STAGES,
  OVERLAP_DECISIONS,
  literatureReviews,
  readerEvidence,
  reviewExistingReviews,
  reviewGapLinks,
  reviewStudies,
  reviewGaps,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { DEFAULT_EXISTING_REVIEW_DIMENSIONS } from "@/lib/extraction-templates";
import type { FormState } from "@/lib/form-state";
import { requireReviewAccess } from "@/lib/review-access";
import { validateReviewStudyLink } from "@/lib/reviews";

async function loadReview(formData: FormData) {
  return requireReviewAccess(formData, { actionLabel: "modify review landscape" });
}

function refreshLandscape(basePath: string, reviewId: string) {
  refreshReviewLayout(basePath, reviewId);
}

function optionalYear(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d{4}$/.test(trimmed)) return "invalid";
  const n = Number.parseInt(trimmed, 10);
  if (n < 1900 || n > 2100) return "invalid";
  return n;
}

// ---------------- CONFIGURE REVIEW-OF-REVIEWS MATRIX ----------------

export async function updateExistingReviewMatrixConfig(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const rawDims = String(formData.get("dimensionsRaw") ?? "");
  const dims = [
    ...new Set(
      rawDims
        .split(/[\n,]/)
        .map((s) => s.trim().slice(0, 80))
        .filter(Boolean),
    ),
  ].slice(0, 10);
  if (dims.length === 0) {
    return { message: "Add at least one comparison dimension column." };
  }

  const current = review.existingReviewDimensions.length
    ? review.existingReviewDimensions
    : DEFAULT_EXISTING_REVIEW_DIMENSIONS;
  const removed = current.filter((d) => !dims.includes(d));
  const added = dims.filter((d) => !current.includes(d));
  if (removed.length && (added.length !== 1 || removed.length !== 1))
    return { message: "Rename one dimension at a time to preserve existing matrix entries." };
  const proposedCoverageNote = String(formData.get("proposedCoverageNote") ?? "")
    .trim()
    .slice(0, 100);
  const proposedCells: Record<string, string> = {};
  for (const dim of dims) {
    const rawVal = String(
      formData.get(`proposed__${dim}`) ??
        (removed.length && dim === added[0] ? formData.get(`proposed__${removed[0]}`) : null) ??
        "Undecided",
    )
      .trim()
      .slice(0, 60);
    proposedCells[dim] = rawVal || "Undecided";
  }

  await db.transaction(async (tx) => {
    if (removed.length) {
      const rows = await tx.select().from(reviewExistingReviews).where(eq(reviewExistingReviews.reviewId, review.id));
      for (const r of rows) {
        const cells = { ...r.matrixCells };
        if (Object.hasOwn(cells, removed[0])) {
          const value = cells[removed[0]];
          delete cells[removed[0]];
          await tx
            .update(reviewExistingReviews)
            .set({ matrixCells: { ...cells, [added[0]]: value } })
            .where(eq(reviewExistingReviews.id, r.id));
        }
      }
    }
    await tx
      .update(literatureReviews)
      .set({
        existingReviewDimensions: dims,
        proposedCoverageNote: proposedCoverageNote || null,
        proposedDimensionCells: proposedCells,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: "updated existing-review comparison matrix columns",
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Matrix columns updated" };
}

// ---------------- SAVE / DELETE EXISTING REVIEW ----------------

const ExistingReviewSchema = z.object({
  existingReviewId: z.string().max(100),
  studyId: z.string().max(100),
  title: z.string().trim().min(3, "Enter the review title.").max(300),
  authorsYear: z.string().trim().min(2, "Enter authors and year.").max(120),
  reviewType: z.enum(EXISTING_REVIEW_TYPES),
  databasesSearched: z.string().trim().max(500),
  criteriaSummary: z.string().trim().max(1000),
  limitations: z.string().trim().max(1500),
  overlapDecision: z.enum(OVERLAP_DECISIONS),
});

export async function saveExistingReview(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = ExistingReviewSchema.safeParse({
    existingReviewId: String(formData.get("existingReviewId") ?? ""),
    studyId: String(formData.get("studyId") ?? ""),
    title: String(formData.get("title") ?? ""),
    authorsYear: String(formData.get("authorsYear") ?? ""),
    reviewType: String(formData.get("reviewType") ?? "unverified"),
    databasesSearched: String(formData.get("databasesSearched") ?? ""),
    criteriaSummary: String(formData.get("criteriaSummary") ?? ""),
    limitations: String(formData.get("limitations") ?? ""),
    overlapDecision: String(formData.get("overlapDecision") ?? "not_assessed"),
  });
  if (!parsed.success) {
    return {
      message: "Please fix the existing-review fields.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;

  const publicationYear = optionalYear(String(formData.get("publicationYear") ?? ""));
  const coverageStartYear = optionalYear(String(formData.get("coverageStartYear") ?? ""));
  const coverageEndYear = optionalYear(String(formData.get("coverageEndYear") ?? ""));
  if (publicationYear === "invalid" || coverageStartYear === "invalid" || coverageEndYear === "invalid") {
    return { message: "Years must be 4-digit numbers between 1900 and 2100." };
  }
  if (coverageStartYear !== null && coverageEndYear !== null && coverageEndYear < coverageStartYear) {
    return { message: "Coverage end year cannot be before coverage start year." };
  }

  let studyId: string | null = null;
  if (d.studyId) {
    const valid = await validateReviewStudyLink(ctx.tenant.id, review.id, d.studyId);
    if (!valid) return { message: "Linked study does not belong to this review." };
    studyId = d.studyId;
  }

  const dimensions =
    review.existingReviewDimensions.length > 0 ? review.existingReviewDimensions : DEFAULT_EXISTING_REVIEW_DIMENSIONS;
  const matrixCells: Record<string, string> = {};
  dimensions.forEach((dim, idx) => {
    const val = String(formData.get(`dim__${idx}`) ?? "")
      .trim()
      .slice(0, 80);
    if (val) matrixCells[dim] = val;
  });

  await db.transaction(async (tx) => {
    if (d.existingReviewId) {
      await tx
        .update(reviewExistingReviews)
        .set({
          studyId,
          title: d.title,
          authorsYear: d.authorsYear,
          reviewType: d.reviewType,
          publicationYear,
          coverageStartYear,
          coverageEndYear,
          databasesSearched: d.databasesSearched || null,
          criteriaSummary: d.criteriaSummary || null,
          limitations: d.limitations || null,
          overlapDecision: d.overlapDecision,
          matrixCells,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(reviewExistingReviews.id, d.existingReviewId),
            eq(reviewExistingReviews.tenantId, ctx.tenant.id),
            eq(reviewExistingReviews.reviewId, review.id),
          ),
        );
    } else {
      await tx.insert(reviewExistingReviews).values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        studyId,
        title: d.title,
        authorsYear: d.authorsYear,
        reviewType: d.reviewType,
        publicationYear,
        coverageStartYear,
        coverageEndYear,
        databasesSearched: d.databasesSearched || null,
        criteriaSummary: d.criteriaSummary || null,
        limitations: d.limitations || null,
        overlapDecision: d.overlapDecision,
        matrixCells,
        createdById: ctx.user.id,
      });
    }
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `${d.existingReviewId ? "updated" : "added"} existing review "${d.authorsYear}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: d.existingReviewId ? `Updated ${d.authorsYear}` : `Added ${d.authorsYear} to comparison matrix` };
}

export async function deleteExistingReview(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const existingReviewId = String(formData.get("existingReviewId") ?? "");

  const [deleted] = await db
    .delete(reviewExistingReviews)
    .where(
      and(
        eq(reviewExistingReviews.id, existingReviewId),
        eq(reviewExistingReviews.tenantId, ctx.tenant.id),
        eq(reviewExistingReviews.reviewId, review.id),
      ),
    )
    .returning({ authorsYear: reviewExistingReviews.authorsYear });
  if (!deleted) return { message: "Existing review not found." };

  await db
    .update(literatureReviews)
    .set({ updatedAt: new Date() })
    .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

  refreshLandscape(ctx.basePath, review.id);
  return { success: `Removed ${deleted.authorsYear}` };
}

// ---------------- RESEARCH GAPS & VERIFICATION LINKS ----------------

const GapSchema = z.object({
  title: z.string().trim().min(3, "Gap title must be at least 3 characters.").max(200),
  cautiousFormulation: z.string().trim().max(1500),
  debateSignal: z.string().trim().max(100),
  previousReviewsChecked: z.string().trim().max(1000),
  importanceNote: z.string().trim().max(1000),
  scopeNote: z.string().trim().max(1000),
  unresolvedQuestions: z.string().trim().max(1000),
  directionId: z.string().trim().max(100),
  validationStage: z.enum(GAP_VALIDATION_STAGES),
  status: z.enum(GAP_STATUSES),
});

export async function createResearchGap(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = GapSchema.safeParse({
    title: String(formData.get("title") ?? ""),
    cautiousFormulation: String(formData.get("cautiousFormulation") ?? ""),
    debateSignal: String(formData.get("debateSignal") ?? ""),
    previousReviewsChecked: String(formData.get("previousReviewsChecked") ?? ""),
    importanceNote: String(formData.get("importanceNote") ?? ""),
    scopeNote: String(formData.get("scopeNote") ?? ""),
    unresolvedQuestions: String(formData.get("unresolvedQuestions") ?? ""),
    directionId: String(formData.get("directionId") ?? ""),
    validationStage: String(formData.get("validationStage") ?? "exploratory"),
    status: String(formData.get("status") ?? "candidate"),
  });
  if (!parsed.success) {
    return {
      message: "Please fix the research gap details.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;
  if (d.status === "verified" || d.status === "formally_assessed") {
    return { message: "First link supporting studies before marking a gap verified or formally assessed." };
  }
  if (d.status === "justified" && !d.previousReviewsChecked) {
    return { message: "Link evidence or note previous reviews checked before marking a gap justified for research." };
  }
  await db.transaction(async (tx) => {
    await tx.insert(reviewGaps).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      title: d.title,
      cautiousFormulation: d.cautiousFormulation || null,
      debateSignal: d.debateSignal || null,
      previousReviewsChecked: d.previousReviewsChecked || null,
      importanceNote: d.importanceNote || null,
      scopeNote: d.scopeNote || null,
      unresolvedQuestions: d.unresolvedQuestions || null,
      directionId: d.directionId || null,
      validationStage: d.validationStage,
      status: d.status,
      createdById: ctx.user.id,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added candidate research gap "${d.title.slice(0, 60)}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Research gap added" };
}

export async function updateResearchGapStatus(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const gapId = String(formData.get("gapId") ?? "");
  const statusParsed = z.enum(GAP_STATUSES).safeParse(String(formData.get("status") ?? ""));
  if (!statusParsed.success) return { message: "Choose a valid gap status." };
  const rawOutcome = String(formData.get("formalOutcome") ?? "").trim();
  const outcomeParsed = rawOutcome ? z.enum(GAP_FORMAL_OUTCOMES).safeParse(rawOutcome) : null;
  if (outcomeParsed && !outcomeParsed.success) return { message: "Choose a valid formal assessment outcome." };

  const [existingGap] = await db
    .select()
    .from(reviewGaps)
    .where(and(eq(reviewGaps.id, gapId), eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, review.id)));
  if (!existingGap) return { message: "Research gap not found." };

  const allLinks = await db
    .select({
      stance: reviewGapLinks.stance,
      pool: reviewStudies.pool,
      finalDecision: reviewStudies.finalDecision,
    })
    .from(reviewGapLinks)
    .innerJoin(reviewStudies, eq(reviewStudies.id, reviewGapLinks.studyId))
    .where(
      and(
        eq(reviewGapLinks.reviewId, review.id),
        eq(reviewGapLinks.gapId, gapId),
        eq(reviewStudies.reviewId, review.id),
      ),
    );
  const formalIncluded = allLinks.filter((l) => l.pool === "formal" && l.finalDecision === "included");
  const formalIncludedSupports = formalIncluded.filter((l) => l.stance === "supports");

  if (statusParsed.data === "justified") {
    if (allLinks.length === 0 && !existingGap.previousReviewsChecked?.trim()) {
      return {
        message: "Link at least one exploratory paper or document previous reviews checked before marking Justified for research.",
      };
    }
  }

  if (statusParsed.data === "verified") {
    if (formalIncludedSupports.length < 2) {
      return { message: "Verification requires at least two included supporting studies." };
    }
  }

  let nextStage = existingGap.validationStage;
  let nextOutcome = existingGap.formalOutcome;
  if (statusParsed.data === "formally_assessed") {
    if (!outcomeParsed?.success) {
      return { message: "Choose a formal outcome (Supported, Partially supported, Inconclusive, or Refuted)." };
    }
    if (formalIncluded.length < 1) {
      return { message: "Formal validation requires at least one formally included study linked to this gap." };
    }
    if (outcomeParsed.data === "supported" && formalIncludedSupports.length < 2) {
      return { message: "A 'Supported' formal outcome requires at least two formally included supporting studies." };
    }
    nextStage = "formal";
    nextOutcome = outcomeParsed.data;
  } else if (statusParsed.data === "verified") {
    nextStage = "formal";
    nextOutcome = "supported";
  } else if (["candidate", "under_investigation", "justified"].includes(statusParsed.data)) {
    nextStage = "exploratory";
  }

  await db
    .update(reviewGaps)
    .set({
      status: statusParsed.data,
      validationStage: nextStage,
      formalOutcome: nextOutcome,
      updatedAt: new Date(),
    })
    .where(and(eq(reviewGaps.id, gapId), eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, review.id)));
  await db
    .update(literatureReviews)
    .set({ updatedAt: new Date() })
    .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Gap status updated" };
}

const UpdateGapSchema = z.object({
  title: z.string().trim().min(3, "Gap title must be at least 3 characters.").max(200),
  cautiousFormulation: z.string().trim().max(1500),
  debateSignal: z.string().trim().max(100),
  previousReviewsChecked: z.string().trim().max(1000),
  importanceNote: z.string().trim().max(1000),
  scopeNote: z.string().trim().max(1000),
  unresolvedQuestions: z.string().trim().max(1000),
});

export async function updateResearchGap(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const gapId = String(formData.get("gapId") ?? "");

  const parsed = UpdateGapSchema.safeParse({
    title: String(formData.get("title") ?? ""),
    cautiousFormulation: String(formData.get("cautiousFormulation") ?? ""),
    debateSignal: String(formData.get("debateSignal") ?? ""),
    previousReviewsChecked: String(formData.get("previousReviewsChecked") ?? ""),
    importanceNote: String(formData.get("importanceNote") ?? ""),
    scopeNote: String(formData.get("scopeNote") ?? ""),
    unresolvedQuestions: String(formData.get("unresolvedQuestions") ?? ""),
  });
  if (!parsed.success) {
    return {
      message: "Please fix the research gap details.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;

  const [updated] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(reviewGaps)
      .set({
        title: d.title,
        cautiousFormulation: d.cautiousFormulation || null,
        debateSignal: d.debateSignal || null,
        previousReviewsChecked: d.previousReviewsChecked || null,
        importanceNote: d.importanceNote || null,
        scopeNote: d.scopeNote || null,
        unresolvedQuestions: d.unresolvedQuestions || null,
        updatedAt: new Date(),
      })
      .where(and(eq(reviewGaps.id, gapId), eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, review.id)))
      .returning({ id: reviewGaps.id });
    if (rows.length === 0) return [];
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated research gap "${d.title.slice(0, 60)}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return rows;
  });
  if (!updated) return { message: "Research gap not found." };

  refreshLandscape(ctx.basePath, review.id);
  return { success: `Updated gap "${d.title}"` };
}

export async function deleteResearchGap(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const gapId = String(formData.get("gapId") ?? "");

  const [deleted] = await db
    .delete(reviewGaps)
    .where(and(eq(reviewGaps.id, gapId), eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, review.id)))
    .returning({ title: reviewGaps.title });
  if (!deleted) return { message: "Research gap not found." };

  await db
    .update(literatureReviews)
    .set({ updatedAt: new Date() })
    .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Research gap removed" };
}

const GapLinkSchema = z.object({
  gapId: z.string().min(1).max(100),
  studyId: z.string().min(1, "Select a study.").max(100),
  stance: z.enum(GAP_LINK_STANCES),
  note: z.string().trim().max(500),
});

export async function addGapStudyLink(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = GapLinkSchema.safeParse({
    gapId: String(formData.get("gapId") ?? ""),
    studyId: String(formData.get("studyId") ?? ""),
    stance: String(formData.get("stance") ?? "supports"),
    note: String(formData.get("note") ?? ""),
  });
  if (!parsed.success) return { message: "Select a valid study and stance." };
  const d = parsed.data;

  const [[gap], validStudy] = await Promise.all([
    db
      .select({ id: reviewGaps.id })
      .from(reviewGaps)
      .where(and(eq(reviewGaps.id, d.gapId), eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, review.id))),
    validateReviewStudyLink(ctx.tenant.id, review.id, d.studyId),
  ]);
  if (!gap) return { message: "Research gap not found." };
  if (!validStudy) return { message: "Selected study does not belong to this review." };
  const [study] = await db.select().from(reviewStudies).where(eq(reviewStudies.id, d.studyId));
  if (!study || study.finalDecision.startsWith("excluded"))
    return { message: "Excluded studies cannot be linked as gap evidence. Exploratory and formal non-excluded studies are allowed." };
  await db.transaction(async (tx) => {
    await tx
      .insert(reviewGapLinks)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        gapId: gap.id,
        studyId: d.studyId,
        stance: d.stance,
        note: d.note || null,
      })
      .onConflictDoUpdate({
        target: [reviewGapLinks.gapId, reviewGapLinks.studyId, reviewGapLinks.stance],
        set: { note: d.note || null },
      });
    await tx
      .update(reviewGaps)
      .set({ updatedAt: new Date() })
      .where(and(eq(reviewGaps.id, gap.id), eq(reviewGaps.tenantId, ctx.tenant.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Study linked to research gap" };
}

export async function removeGapStudyLink(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const linkId = String(formData.get("linkId") ?? "");

  const [deleted] = await db
    .delete(reviewGapLinks)
    .where(
      and(eq(reviewGapLinks.id, linkId), eq(reviewGapLinks.tenantId, ctx.tenant.id), eq(reviewGapLinks.reviewId, review.id)),
    )
    .returning({ gapId: reviewGapLinks.gapId });
  if (!deleted) return { message: "Evidence link not found." };

  const [gap] = await db
    .select({ id: reviewGaps.id, status: reviewGaps.status, formalOutcome: reviewGaps.formalOutcome })
    .from(reviewGaps)
    .where(and(eq(reviewGaps.id, deleted.gapId), eq(reviewGaps.tenantId, ctx.tenant.id)));
  if (gap && (gap.status === "verified" || gap.status === "formally_assessed")) {
    const remainingFormal = await db
      .select({ stance: reviewGapLinks.stance })
      .from(reviewGapLinks)
      .innerJoin(reviewStudies, eq(reviewStudies.id, reviewGapLinks.studyId))
      .where(
        and(
          eq(reviewGapLinks.gapId, gap.id),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.finalDecision, "included"),
        ),
      );
    const formalSupports = remainingFormal.filter((l) => l.stance === "supports").length;
    if (
      (gap.status === "verified" && formalSupports < 2) ||
      (gap.status === "formally_assessed" && remainingFormal.length === 0) ||
      (gap.status === "formally_assessed" && gap.formalOutcome === "supported" && formalSupports < 2)
    ) {
      await db
        .update(reviewGaps)
        .set({ status: "under_investigation", validationStage: "exploratory", updatedAt: new Date() })
        .where(and(eq(reviewGaps.id, gap.id), eq(reviewGaps.tenantId, ctx.tenant.id)));
    }
  }

  refreshLandscape(ctx.basePath, review.id);
  return { success: "Evidence link removed" };
}

// Propose a candidate gap strictly from explicitly shared readerEvidence (NEVER private readerNotes).
export async function proposeGapFromSharedEvidence(fd: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(fd);
  const { review } = access;
  const evidenceId = String(fd.get("evidenceId") ?? "");
  const directionId = String(fd.get("directionId") ?? "").trim() || null;

  const [ev] = await db
    .select({
      id: readerEvidence.id,
      studyId: readerEvidence.studyId,
      page: readerEvidence.page,
      quote: readerEvidence.quote,
      body: readerEvidence.body,
      paperCode: reviewStudies.paperCode,
    })
    .from(readerEvidence)
    .innerJoin(reviewStudies, eq(readerEvidence.studyId, reviewStudies.id))
    .where(
      and(
        eq(readerEvidence.id, evidenceId),
        eq(readerEvidence.tenantId, ctx.tenant.id),
        eq(readerEvidence.groupId, review.groupId),
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.tenantId, ctx.tenant.id),
      ),
    );
  if (!ev) return { message: "Shared evidence item not found in this review." };

  const noteText = (ev.body || ev.quote || "").trim();
  const title = `${ev.paperCode} (p.${ev.page}) · ${noteText.slice(0, 120) || "Candidate gap from shared evidence"}`;

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(reviewGaps)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        directionId,
        title: title.slice(0, 200),
        cautiousFormulation: noteText.slice(0, 1500) || null,
        sourceEvidenceId: ev.id,
        validationStage: "exploratory",
        status: "candidate",
        createdById: ctx.user.id,
      })
      .returning({ id: reviewGaps.id });

    await tx
      .insert(reviewGapLinks)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        gapId: created.id,
        studyId: ev.studyId,
        stance: "supports",
        note: `Proposed from shared reader evidence (p.${ev.page})`,
      })
      .onConflictDoNothing();
  });

  refreshLandscape(ctx.basePath, review.id);
  return { success: `Candidate gap proposed from ${ev.paperCode}` };
}

export async function promoteNote(fd: FormData): Promise<FormState> {
  const {
    ctx,
    access: { review },
  } = await loadReview(fd);
  const [st] = await db
    .select()
    .from(reviewStudies)
    .where(
      and(
        eq(reviewStudies.reviewId, review.id),
        eq(reviewStudies.tenantId, ctx.tenant.id),
        eq(reviewStudies.id, String(fd.get("studyId"))),
      ),
    );
  const note = st?.potentialGap || st?.debateEvidence;
  if (!note) return { message: "No source note found." };
  await db
    .insert(reviewGaps)
    .values({
      reviewId: review.id,
      tenantId: ctx.tenant.id,
      createdById: ctx.user.id,
      title: st.paperCode + " · " + note.slice(0, 140),
      cautiousFormulation: note,
      debateSignal: st.debateEvidence,
    });
  refreshLandscape(ctx.basePath, review.id);
  return { success: "Candidate created from " + st.paperCode };
}
