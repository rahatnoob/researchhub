// =============================================================
// QUALITY APPRAISAL, TAXONOMY & SYNTHESIS ACTIONS (Phase 4)
// Enforces tenant membership, review access, and cross-tenant /
// cross-review foreign-key validation on every mutation.
// =============================================================

"use server";

import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  QUALITY_JUDGMENTS,
  STUDY_DESIGN_TYPES,
  SYNTHESIS_APPROACHES,
  literatureReviews,
  reviewStudies,
  reviewQualityAssessments,
  reviewQualityCriteria,
  reviewStudyTaxonomy,
  reviewTaxonomyNodes,
  studyPdfHistory,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import type { FormState } from "@/lib/form-state";
import { flagImpactedFindingsForStudy } from "@/lib/review-impact";
import { defaultQualityCriteriaRows } from "@/lib/review-synthesis";
import { nextSequenceCode } from "@/lib/review-templates";
import { requireReviewAccess } from "@/lib/review-access";
import { validateReviewStudyLink, validateReviewTaxonomyNodeLink } from "@/lib/reviews";

async function loadReview(formData: FormData) {
  return requireReviewAccess(formData, { actionLabel: "modify review synthesis" });
}

function refreshSynthesis(basePath: string, reviewId: string) {
  refreshReviewLayout(basePath, reviewId);
}

// ---------------- QUALITY APPRAISAL CRITERIA (§25) ----------------

export async function loadDefaultQualityCriteria(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const rows = defaultQualityCriteriaRows(ctx.tenant.id, review.id);

  await db.transaction(async (tx) => {
    await tx.insert(reviewQualityCriteria).values(rows).onConflictDoNothing();
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: "loaded §25 default quality criteria (QA1–QA8)",
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshSynthesis(ctx.basePath, review.id);
  return { success: "Loaded default quality criteria (QA1–QA8)" };
}

const CriterionSchema = z.object({
  code: z.string().trim().max(20),
  question: z.string().trim().min(5, "Enter the appraisal question.").max(300),
  guidance: z.string().trim().max(500),
});

export async function addQualityCriterion(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = CriterionSchema.safeParse({
    code: String(formData.get("code") ?? ""),
    question: String(formData.get("question") ?? ""),
    guidance: String(formData.get("guidance") ?? ""),
  });
  if (!parsed.success) {
    return { message: "Please check the criterion fields.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;
  const validDesignSet = new Set<string>(STUDY_DESIGN_TYPES);
  const applicableDesigns = [
    ...new Set(
      formData
        .getAll("applicableDesigns")
        .map((v) => String(v).trim())
        .filter((v) => validDesignSet.has(v)),
    ),
  ];

  const outcome = await db.transaction(async (tx) => {
    const existing = await tx
      .select({ code: reviewQualityCriteria.code, position: reviewQualityCriteria.position })
      .from(reviewQualityCriteria)
      .where(and(eq(reviewQualityCriteria.tenantId, ctx.tenant.id), eq(reviewQualityCriteria.reviewId, review.id)));
    const nextPos = existing.reduce((acc, item) => Math.max(acc, item.position + 1), 0);
    const taken = new Set(existing.map((item) => item.code.toLowerCase()));
    const code = d.code || nextSequenceCode("QA", existing);
    if (taken.has(code.toLowerCase())) {
      return {
        message: `Quality criterion code "${code}" already exists.`,
        errors: { code: ["This code is already in use."] },
      };
    }

    await tx.insert(reviewQualityCriteria).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      code,
      question: d.question,
      guidance: d.guidance || null,
      applicableDesigns,
      position: nextPos,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    return { success: `Added quality criterion ${code}` };
  });

  if (outcome.success) refreshSynthesis(ctx.basePath, review.id);
  return outcome;
}

export async function updateQualityCriterion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const criterionId = String(formData.get("criterionId") ?? "");
  const question = String(formData.get("question") ?? "").trim();
  const guidance = String(formData.get("guidance") ?? "").trim().slice(0, 500);
  const allowedDesigns = new Set<string>(STUDY_DESIGN_TYPES);
  const applicableDesigns = [
    ...new Set(
      formData
        .getAll("applicableDesigns")
        .map((v) => String(v).trim())
        .filter((v) => allowedDesigns.has(v)),
    ),
  ];

  if (question.length < 5 || question.length > 500) {
    return { message: "Enter a criterion question between 5 and 500 characters." };
  }

  const [updated] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(reviewQualityCriteria)
      .set({
        question,
        guidance: guidance || null,
        applicableDesigns,
      })
      .where(
        and(
          eq(reviewQualityCriteria.id, criterionId),
          eq(reviewQualityCriteria.tenantId, ctx.tenant.id),
          eq(reviewQualityCriteria.reviewId, review.id),
        ),
      )
      .returning({ code: reviewQualityCriteria.code });
    if (rows.length === 0) return [];
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated quality criterion ${rows[0].code}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return rows;
  });
  if (!updated) return { message: "Criterion not found." };

  refreshSynthesis(ctx.basePath, review.id);
  return { success: `Updated ${updated.code}` };
}

export async function deleteQualityCriterion(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const criterionId = String(formData.get("criterionId") ?? "");

  const [deleted] = await db
    .delete(reviewQualityCriteria)
    .where(
      and(
        eq(reviewQualityCriteria.id, criterionId),
        eq(reviewQualityCriteria.tenantId, ctx.tenant.id),
        eq(reviewQualityCriteria.reviewId, review.id),
      ),
    )
    .returning({ code: reviewQualityCriteria.code });
  if (!deleted) return { message: "Criterion not found." };

  refreshSynthesis(ctx.basePath, review.id);
  return { success: `Removed ${deleted.code}` };
}

export async function updateStudyDesign(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "").trim();
  const rawDesign = String(formData.get("studyDesign") ?? "").trim();

  const parsedDesign = z.enum(["", ...STUDY_DESIGN_TYPES]).safeParse(rawDesign);
  if (!parsedDesign.success) return { message: "Choose a valid study design." };

  const [study] = await db
    .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
    );
  if (!study) return { message: "Study not found in this review." };

  await db.transaction(async (tx) => {
    await tx
      .update(reviewStudies)
      .set({ studyDesign: parsedDesign.data === "" ? null : parsedDesign.data, updatedAt: new Date() })
      .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `set study design for ${study.paperCode} to ${parsedDesign.data || "unspecified"}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshSynthesis(ctx.basePath, review.id);
  return { success: `Updated study design for ${study.paperCode}` };
}

export async function saveStudyQualityBatch(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  if (!(await validateReviewStudyLink(ctx.tenant.id, review.id, studyId))) {
    return { message: "Study not found in this review." };
  }

  const [study] = await db.select().from(reviewStudies).where(eq(reviewStudies.id, studyId));
  if (study?.pool === "formal" && !review.protocolLockedAt) return { message: "Lock the protocol before formal appraisal." };
  const submittedIds = [
    ...new Set(
      formData
        .getAll("criterionIds")
        .map((v) => String(v).slice(0, 100))
        .filter(Boolean),
    ),
  ];
  if (submittedIds.length === 0) return { message: "No quality criteria submitted." };

  const validCriteria = await db
    .select({ id: reviewQualityCriteria.id, code: reviewQualityCriteria.code })
    .from(reviewQualityCriteria)
    .where(
      and(
        eq(reviewQualityCriteria.tenantId, ctx.tenant.id),
        eq(reviewQualityCriteria.reviewId, review.id),
        inArray(reviewQualityCriteria.id, submittedIds),
      ),
    );
  if (validCriteria.length === 0) return { message: "No valid quality criteria found." };

  const validPdfVersions = await db
    .select({ id: studyPdfHistory.id })
    .from(studyPdfHistory)
    .where(eq(studyPdfHistory.studyId, studyId));
  const validPdfVersionIds = new Set(validPdfVersions.map((v) => v.id));

  const judgmentSchema = z.enum(QUALITY_JUDGMENTS);
  const upserts: {
    tenantId: string;
    reviewId: string;
    studyId: string;
    criterionId: string;
    code: string;
    judgment: (typeof QUALITY_JUDGMENTS)[number];
    note: string | null;
    evidenceLocation: string | null;
    pdfVersionId: string | null;
    assessedById: string;
    updatedAt: Date;
  }[] = [];
  const clearedIds: string[] = [];

  for (const c of validCriteria) {
    const raw = String(formData.get(`judgment__${c.id}`) ?? "").trim();
    if (!raw || raw === "unassessed") {
      clearedIds.push(c.id);
      continue;
    }
    const parsed = judgmentSchema.safeParse(raw);
    if (!parsed.success) {
      return { message: "Choose a valid quality judgment." };
    }
    const pvRaw = String(formData.get(`pdfVersion__${c.id}`) ?? "").trim();
    upserts.push({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId,
      criterionId: c.id,
      code: c.code,
      judgment: parsed.data,
      note:
        String(formData.get(`note__${c.id}`) ?? "")
          .trim()
          .slice(0, 500) || null,
      evidenceLocation:
        String(formData.get(`evidence__${c.id}`) ?? "")
          .trim()
          .slice(0, 300) || null,
      pdfVersionId: pvRaw && validPdfVersionIds.has(pvRaw) ? pvRaw : null,
      assessedById: ctx.user.id,
      updatedAt: new Date(),
    });
  }

  let flaggedCount = 0;
  await db.transaction(async (tx) => {
    const prior = await tx
      .select({ criterionId: reviewQualityAssessments.criterionId, judgment: reviewQualityAssessments.judgment })
      .from(reviewQualityAssessments)
      .where(
        and(
          eq(reviewQualityAssessments.tenantId, ctx.tenant.id),
          eq(reviewQualityAssessments.reviewId, review.id),
          eq(reviewQualityAssessments.studyId, studyId),
        ),
      );
    const priorByCrit = new Map(prior.map((p) => [p.criterionId, p.judgment]));
    const changedCodes: string[] = [];
    for (const row of upserts) {
      const prevJ = priorByCrit.get(row.criterionId);
      if (prevJ && prevJ !== row.judgment) changedCodes.push(row.code);
    }
    for (const cid of clearedIds) {
      if (priorByCrit.has(cid)) {
        const crit = validCriteria.find((vc) => vc.id === cid);
        if (crit) changedCodes.push(crit.code);
      }
    }

    if (clearedIds.length > 0) {
      await tx
        .delete(reviewQualityAssessments)
        .where(
          and(
            eq(reviewQualityAssessments.tenantId, ctx.tenant.id),
            eq(reviewQualityAssessments.reviewId, review.id),
            eq(reviewQualityAssessments.studyId, studyId),
            inArray(reviewQualityAssessments.criterionId, clearedIds),
          ),
        );
    }
    for (const row of upserts) {
      const { code: _code, ...dbRow } = row;
      void _code;
      await tx
        .insert(reviewQualityAssessments)
        .values(dbRow)
        .onConflictDoUpdate({
          target: [reviewQualityAssessments.studyId, reviewQualityAssessments.criterionId],
          set: {
            judgment: dbRow.judgment,
            note: dbRow.note,
            evidenceLocation: dbRow.evidenceLocation,
            pdfVersionId: dbRow.pdfVersionId,
            assessedById: dbRow.assessedById,
            updatedAt: dbRow.updatedAt,
          },
        });
    }
    if (changedCodes.length > 0 && study) {
      const impact = await flagImpactedFindingsForStudy(tx, {
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        studyId,
        reason: `${study.paperCode} quality assessment changed (${changedCodes.join(", ")})`,
      });
      flaggedCount = impact.flaggedFindingIds.length;
    }
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated quality appraisal (${upserts.length} scored)${flaggedCount > 0 ? ` — ${flaggedCount} finding${flaggedCount === 1 ? "" : "s"} flagged for impact review` : ""}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshSynthesis(ctx.basePath, review.id);
  return {
    success:
      flaggedCount > 0
        ? `Quality appraisal saved (${flaggedCount} finding${flaggedCount === 1 ? "" : "s"} flagged for impact review)`
        : "Quality appraisal saved",
  };
}

// ---------------- INTERACTIVE TAXONOMY (§26) ----------------

const TaxonomyNodeSchema = z.object({
  name: z.string().trim().min(2, "Category name must be at least 2 characters.").max(120),
  description: z.string().trim().max(500),
  parentId: z.string().max(100),
});

export async function createTaxonomyNode(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = TaxonomyNodeSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    parentId: String(formData.get("parentId") ?? ""),
  });
  if (!parsed.success) {
    return { message: "Please fix the category details.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;

  let parentId: string | null = null;
  if (d.parentId) {
    if (!(await validateReviewTaxonomyNodeLink(ctx.tenant.id, review.id, d.parentId))) {
      return { message: "Parent category does not belong to this review." };
    }
    parentId = d.parentId;
  }

  const [posRow] = await db
    .select({ maxPos: max(reviewTaxonomyNodes.position) })
    .from(reviewTaxonomyNodes)
    .where(and(eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id), eq(reviewTaxonomyNodes.reviewId, review.id)));

  await db.transaction(async (tx) => {
    await tx.insert(reviewTaxonomyNodes).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      parentId,
      name: d.name,
      description: d.description || null,
      position: (posRow?.maxPos ?? -1) + 1,
    });
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added taxonomy category "${d.name}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshSynthesis(ctx.basePath, review.id);
  return { success: `Added category "${d.name}"` };
}

export async function updateTaxonomyNode(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const nodeId = String(formData.get("nodeId") ?? "");

  const parsed = TaxonomyNodeSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    parentId: String(formData.get("parentId") ?? ""),
  });
  if (!parsed.success) {
    return { message: "Please fix the category details.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;

  const allNodes = await db
    .select({ id: reviewTaxonomyNodes.id, parentId: reviewTaxonomyNodes.parentId })
    .from(reviewTaxonomyNodes)
    .where(and(eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id), eq(reviewTaxonomyNodes.reviewId, review.id)));
  const byId = new Map(allNodes.map((n) => [n.id, n]));
  if (!byId.has(nodeId)) return { message: "Category not found." };

  let parentId: string | null = null;
  if (d.parentId) {
    if (d.parentId === nodeId) return { message: "A category cannot be its own parent." };
    if (!byId.has(d.parentId)) return { message: "Parent category does not belong to this review." };
    // Reject cycles by walking ancestors of the proposed parent
    let cursor: string | null = d.parentId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      if (cursor === nodeId) return { message: "Moving a category under one of its descendants is not allowed." };
      seen.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    parentId = d.parentId;
  }

  await db.transaction(async (tx) => {
    await tx
      .update(reviewTaxonomyNodes)
      .set({
        name: d.name,
        description: d.description || null,
        parentId,
      })
      .where(
        and(
          eq(reviewTaxonomyNodes.id, nodeId),
          eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id),
          eq(reviewTaxonomyNodes.reviewId, review.id),
        ),
      );
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated taxonomy category "${d.name}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshSynthesis(ctx.basePath, review.id);
  return { success: `Updated category "${d.name}"` };
}

export async function deleteTaxonomyNode(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const nodeId = String(formData.get("nodeId") ?? "");

  const [node] = await db
    .select()
    .from(reviewTaxonomyNodes)
    .where(
      and(
        eq(reviewTaxonomyNodes.id, nodeId),
        eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id),
        eq(reviewTaxonomyNodes.reviewId, review.id),
      ),
    );
  if (!node) return { message: "Category not found." };

  await db.transaction(async (tx) => {
    // Re-parent direct children so we never orphan nested categories
    await tx
      .update(reviewTaxonomyNodes)
      .set({ parentId: node.parentId })
      .where(
        and(
          eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id),
          eq(reviewTaxonomyNodes.reviewId, review.id),
          eq(reviewTaxonomyNodes.parentId, node.id),
        ),
      );
    await tx
      .delete(reviewTaxonomyNodes)
      .where(
        and(
          eq(reviewTaxonomyNodes.id, node.id),
          eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id),
          eq(reviewTaxonomyNodes.reviewId, review.id),
        ),
      );
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
  });

  refreshSynthesis(ctx.basePath, review.id);
  return { success: `Removed category "${node.name}"` };
}

export async function saveStudyTaxonomy(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  if (!(await validateReviewStudyLink(ctx.tenant.id, review.id, studyId))) {
    return { message: "Study not found in this review." };
  }

  const [study] = await db.select().from(reviewStudies).where(eq(reviewStudies.id, studyId));
  if (study?.pool === "formal" && !review.protocolLockedAt) return { message: "Lock the protocol before formal appraisal." };
  const submittedIds = [
    ...new Set(
      formData
        .getAll("nodeIds")
        .map((v) => String(v).slice(0, 100))
        .filter(Boolean),
    ),
  ];
  const validNodes = submittedIds.length
    ? await db
        .select({ id: reviewTaxonomyNodes.id })
        .from(reviewTaxonomyNodes)
        .where(
          and(
            eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id),
            eq(reviewTaxonomyNodes.reviewId, review.id),
            inArray(reviewTaxonomyNodes.id, submittedIds),
          ),
        )
    : [];

  await db.transaction(async (tx) => {
    await tx
      .delete(reviewStudyTaxonomy)
      .where(
        and(
          eq(reviewStudyTaxonomy.tenantId, ctx.tenant.id),
          eq(reviewStudyTaxonomy.reviewId, review.id),
          eq(reviewStudyTaxonomy.studyId, studyId),
        ),
      );
    if (validNodes.length > 0) {
      await tx.insert(reviewStudyTaxonomy).values(
        validNodes.map((n) => ({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          studyId,
          nodeId: n.id,
        })),
      );
    }
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
  });

  refreshSynthesis(ctx.basePath, review.id);
  return { success: "Taxonomy assignments saved" };
}

// ---------------- SYNTHESIS APPROACH (§26 & PRINCIPLE #11) ----------------

export async function saveSynthesisApproach(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const approachParsed = z.enum(SYNTHESIS_APPROACHES).safeParse(String(formData.get("synthesisApproach") ?? "narrative"));
  if (!approachParsed.success) return { message: "Choose a valid synthesis approach." };
  const rationale = String(formData.get("synthesisRationale") ?? "")
    .trim()
    .slice(0, 2000);

  await db.transaction(async (tx) => {
    await tx
      .update(literatureReviews)
      .set({
        synthesisApproach: approachParsed.data,
        synthesisRationale: rationale || null,
        updatedAt: new Date(),
      })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `set synthesis approach to ${approachParsed.data.replace(/_/g, " ")}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshSynthesis(ctx.basePath, review.id);
  return { success: "Synthesis approach saved" };
}
