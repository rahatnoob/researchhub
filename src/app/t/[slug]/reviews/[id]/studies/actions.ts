// =============================================================
// 3-SHEET PAPER TRACKER & TECHNICAL EXTRACTION ACTIONS (Phase 3)
// All actions verify tenant membership, review access, and
// cross-tenant / cross-review foreign keys on the server.
// =============================================================

"use server";
import { sha256 } from "@/lib/crypto";

import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, eq, inArray, isNull, max, ne, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EXTRACTION_FIELD_TYPES,
  EXTRACTION_VALUE_STATUSES,
  REVIEW_DISCOVERY_METHODS,
  REVIEW_READING_STATUSES,
  STUDY_DESIGN_TYPES,
  STUDY_RELEVANCE_LEVELS,
  literatureReviews,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewObservations,
  reviewOutcomes,
  reviewQuestions,
  reviewStudies,
  studyPdfHistory,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { EXTRACTION_TEMPLATES, getExtractionTemplate, slugifyFieldKey, templateFieldRows } from "@/lib/extraction-templates";
import { hasExtractionValueChanged } from "@/lib/extraction-verification";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";
import { requireReviewAccess } from "@/lib/review-access";
import {
  flagImpactedFindingsForExtractionField,
  flagImpactedFindingsForExtractionValue,
  flagImpactedFindingsForOutcome,
  reopenInsufficientAnswersForQuestions,
} from "@/lib/review-impact";
import { validateReviewStudyLink } from "@/lib/reviews";
import { denyAccess } from "@/lib/security-log";
import { researchDestination } from "@/lib/drive-policy";
import { claimDriveFile, registeredDriveFile } from "@/lib/research-drive";
import { isResearchDriveKey, MAX_RESEARCH_UPLOAD } from "@/lib/storage-drive-key";
import { deleteFile, inspectFile, saveFile } from "@/lib/storage";
import { MAX_PDF_BYTES, safeFileName, tenantStudyPdfPrefix } from "@/lib/uploads";

async function loadReview(formData: FormData, opts?: { requireManager?: boolean }) {
  return requireReviewAccess(formData, {
    requireManager: opts?.requireManager,
    actionLabel: opts?.requireManager ? "manage review studies" : "modify review studies",
  });
}

function refreshTracker(basePath: string, reviewId: string) {
  refreshReviewLayout(basePath, reviewId);
}

// ---------------- APPLY EXTRACTION TEMPLATE ----------------

const TEMPLATE_IDS = EXTRACTION_TEMPLATES.map((t) => t.id) as [string, ...string[]];

export async function applyExtractionTemplate(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = z.enum(TEMPLATE_IDS).safeParse(String(formData.get("templateId") ?? ""));
  if (!parsed.success) return { message: "Choose a valid extraction template." };
  const tpl = getExtractionTemplate(parsed.data);
  if (!tpl) return { message: "Extraction template not found." };

  const rows = templateFieldRows(ctx.tenant.id, review.id, tpl.id);

  await db.transaction(async (tx) => {
    if (rows.length > 0) {
      const [last] = await tx
        .select({ pos: max(reviewExtractionFields.position) })
        .from(reviewExtractionFields)
        .where(eq(reviewExtractionFields.reviewId, review.id));
      await tx
        .insert(reviewExtractionFields)
        .values(rows.map((row, i) => ({ ...row, position: (last.pos ?? -1) + 1 + i })))
        .onConflictDoNothing();
    }
    await tx
      .update(literatureReviews)
      .set({ extractionTemplate: tpl.id, updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `applied extraction template "${tpl.name}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshTracker(ctx.basePath, review.id);
  return {
    success:
      rows.length > 0
        ? `Applied "${tpl.name}" (${rows.length} fields; existing fields preserved).`
        : `Switched template to "${tpl.name}".`,
  };
}

// ---------------- ADD / DELETE CUSTOM EXTRACTION FIELD ----------------

const AddFieldSchema = z.object({
  label: z.string().trim().min(2, "Field label must be at least 2 characters.").max(100),
  readingPass: z.coerce.number().int().min(1).max(4),
  fieldType: z.enum(EXTRACTION_FIELD_TYPES),
  optionsRaw: z.string().trim().max(1000),
  rqId: z.string().max(100),
  isStarter: z.boolean(),
  isComparisonContext: z.boolean(),
});

export async function addExtractionField(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = AddFieldSchema.safeParse({
    label: String(formData.get("label") ?? ""),
    readingPass: formData.get("readingPass") ?? 2,
    fieldType: String(formData.get("fieldType") ?? "text"),
    optionsRaw: String(formData.get("optionsRaw") ?? ""),
    rqId: String(formData.get("rqId") ?? ""),
    isStarter: formData.get("isStarter") === "1",
    isComparisonContext: formData.get("isComparisonContext") === "1",
  });
  if (!parsed.success) {
    return {
      message: "Please fix the field details.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;

  const options =
    d.fieldType === "select" || d.fieldType === "multi_select"
      ? [
          ...new Set(
            d.optionsRaw
              .split(",")
              .map((s) => s.replace(/;/g, "/").trim())
              .filter(Boolean),
          ),
        ].slice(0, 30)
      : [];
  if ((d.fieldType === "select" || d.fieldType === "multi_select") && options.length === 0) {
    return { message: "Add at least one comma-separated option for select / multi-select fields." };
  }

  let rqId: string | null = null;
  if (d.rqId) {
    const [rq] = await db
      .select({ id: reviewQuestions.id })
      .from(reviewQuestions)
      .where(and(eq(reviewQuestions.id, d.rqId), eq(reviewQuestions.reviewId, review.id)));
    if (!rq) return { message: "Selected research question does not belong to this review." };
    rqId = rq.id;
  }

  const existing = await db
    .select({ key: reviewExtractionFields.key })
    .from(reviewExtractionFields)
    .where(and(eq(reviewExtractionFields.tenantId, ctx.tenant.id), eq(reviewExtractionFields.reviewId, review.id)));
  const [posRow] = await db
    .select({ maxPos: max(reviewExtractionFields.position) })
    .from(reviewExtractionFields)
    .where(and(eq(reviewExtractionFields.tenantId, ctx.tenant.id), eq(reviewExtractionFields.reviewId, review.id)));

  const key = slugifyFieldKey(
    d.label,
    existing.map((e) => e.key),
  );

  await db.transaction(async (tx) => {
    await tx.insert(reviewExtractionFields).values({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      key,
      label: d.label,
      readingPass: d.readingPass,
      fieldType: d.fieldType,
      options,
      isStarter: d.isStarter,
      isComparisonContext: d.isComparisonContext,
      rqId,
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
        action: `added extraction field "${d.label}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshTracker(ctx.basePath, review.id);
  return { success: `Added field "${d.label}"` };
}

export async function updateExtractionField(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (review.protocolLockedAt && !access.canManage) {
    return denyAccess(ctx.user, "edit extraction field on locked protocol", ctx.tenant.id);
  }
  const fieldId = String(formData.get("fieldId") ?? "");
  const parsed = AddFieldSchema.safeParse({
    label: String(formData.get("label") ?? ""),
    readingPass: formData.get("readingPass") ?? 2,
    fieldType: String(formData.get("fieldType") ?? "text"),
    optionsRaw: String(formData.get("optionsRaw") ?? ""),
    rqId: String(formData.get("rqId") ?? ""),
    isStarter: formData.get("isStarter") === "1",
    isComparisonContext: formData.get("isComparisonContext") === "1",
  });
  if (!parsed.success) {
    return {
      message: "Please fix the field details.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;
  const options =
    d.fieldType === "select" || d.fieldType === "multi_select"
      ? [
          ...new Set(
            d.optionsRaw
              .split(",")
              .map((s) => s.replace(/;/g, "/").trim())
              .filter(Boolean),
          ),
        ].slice(0, 30)
      : [];
  if ((d.fieldType === "select" || d.fieldType === "multi_select") && options.length === 0) {
    return { message: "Add at least one comma-separated option for select / multi-select fields." };
  }

  let rqId: string | null = null;
  if (d.rqId) {
    const [rq] = await db
      .select({ id: reviewQuestions.id })
      .from(reviewQuestions)
      .where(and(eq(reviewQuestions.id, d.rqId), eq(reviewQuestions.reviewId, review.id)));
    if (!rq) return { message: "Selected research question does not belong to this review." };
    rqId = rq.id;
  }

  const [updated] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(reviewExtractionFields)
      .set({
        label: d.label,
        readingPass: d.readingPass,
        fieldType: d.fieldType,
        options,
        isStarter: d.isStarter,
        isComparisonContext: d.isComparisonContext,
        rqId,
      })
      .where(
        and(
          eq(reviewExtractionFields.id, fieldId),
          eq(reviewExtractionFields.tenantId, ctx.tenant.id),
          eq(reviewExtractionFields.reviewId, review.id),
        ),
      )
      .returning({ id: reviewExtractionFields.id });
    if (rows.length === 0) return [];
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated extraction field "${d.label}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return rows;
  });
  if (!updated) return { message: "Extraction field not found." };

  refreshTracker(ctx.basePath, review.id);
  return { success: `Updated field "${d.label}"` };
}

export async function deleteExtractionField(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  if (review.protocolLockedAt && !access.canManage) {
    return denyAccess(ctx.user, "delete extraction field on locked protocol", ctx.tenant.id);
  }
  const fieldId = String(formData.get("fieldId") ?? "");

  const deleted = await db.transaction(async (tx) => {
    const [existingField] = await tx
      .select({ id: reviewExtractionFields.id, label: reviewExtractionFields.label })
      .from(reviewExtractionFields)
      .where(
        and(
          eq(reviewExtractionFields.id, fieldId),
          eq(reviewExtractionFields.tenantId, ctx.tenant.id),
          eq(reviewExtractionFields.reviewId, review.id),
        ),
      );
    if (!existingField) return null;

    const [fieldObs, fieldEvs] = await Promise.all([
      tx
        .select({ id: reviewObservations.id })
        .from(reviewObservations)
        .where(and(eq(reviewObservations.reviewId, review.id), eq(reviewObservations.fieldId, existingField.id))),
      tx
        .select({ id: reviewExtractionValues.id })
        .from(reviewExtractionValues)
        .where(
          and(
            eq(reviewExtractionValues.tenantId, ctx.tenant.id),
            eq(reviewExtractionValues.reviewId, review.id),
            eq(reviewExtractionValues.fieldId, existingField.id),
          ),
        ),
    ]);
    const obsIds = fieldObs.map((o) => o.id);
    const evIds = fieldEvs.map((v) => v.id);
    const derivedFilter =
      obsIds.length > 0 && evIds.length > 0
        ? or(inArray(reviewOutcomes.sourceObservationId, obsIds), inArray(reviewOutcomes.replacesExtractionValueId, evIds))
        : obsIds.length > 0
          ? inArray(reviewOutcomes.sourceObservationId, obsIds)
          : evIds.length > 0
            ? inArray(reviewOutcomes.replacesExtractionValueId, evIds)
            : null;
    const derivedOutcomes = derivedFilter
      ? await tx
          .select({ id: reviewOutcomes.id, metric: reviewOutcomes.metric })
          .from(reviewOutcomes)
          .where(and(eq(reviewOutcomes.reviewId, review.id), derivedFilter))
      : [];

    const impact = await flagImpactedFindingsForExtractionField(tx, {
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      fieldId: existingField.id,
      reason: `Extraction field "${existingField.label}" was deleted`,
    });
    const flaggedIds = new Set(impact.flaggedFindingIds);
    for (const out of derivedOutcomes) {
      const outImpact = await flagImpactedFindingsForOutcome(tx, {
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        outcomeId: out.id,
        reason: `Derived measurement "${out.metric}" was removed because extraction field "${existingField.label}" was deleted`,
      });
      for (const fid of outImpact.flaggedFindingIds) flaggedIds.add(fid);
    }
    if (derivedOutcomes.length > 0) {
      await tx
        .delete(reviewOutcomes)
        .where(
          and(
            eq(reviewOutcomes.reviewId, review.id),
            inArray(
              reviewOutcomes.id,
              derivedOutcomes.map((o) => o.id),
            ),
          ),
        );
    }

    const [row] = await tx
      .delete(reviewExtractionFields)
      .where(
        and(
          eq(reviewExtractionFields.id, existingField.id),
          eq(reviewExtractionFields.tenantId, ctx.tenant.id),
          eq(reviewExtractionFields.reviewId, review.id),
        ),
      )
      .returning({ label: reviewExtractionFields.label });
    if (!row) return null;

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed extraction field "${row.label}"${flaggedIds.size > 0 ? ` (${flaggedIds.size} finding${flaggedIds.size === 1 ? "" : "s"} flagged for review)` : ""}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { label: row.label, flaggedCount: flaggedIds.size };
  });
  if (!deleted) return { message: "Extraction field not found." };

  refreshTracker(ctx.basePath, review.id);
  return {
    success:
      deleted.flaggedCount > 0
        ? `Removed field "${deleted.label}" (${deleted.flaggedCount} finding${deleted.flaggedCount === 1 ? "" : "s"} flagged for impact review)`
        : `Removed field "${deleted.label}"`,
  };
}

// ---------------- UPDATE STUDY READING, PROVENANCE & SHEET 3 GAPS ----------------

const StudyMetaSchema = z.object({
  studyId: z.string().min(1).max(100),
  readingStatus: z.enum(REVIEW_READING_STATUSES),
  passCompleted: z.coerce.number().int().min(0).max(4),
  discoveryMethod: z.enum(REVIEW_DISCOVERY_METHODS),
  studyDesign: z.enum(["", ...STUDY_DESIGN_TYPES]),
  seededFromStudyId: z.string().max(100),
  relevance: z.enum(["", ...STUDY_RELEVANCE_LEVELS]),
  relevanceReason: z.string().trim().max(500),
  authorsLimitations: z.string().trim().max(4000),
  futureWork: z.string().trim().max(4000),
  criticalObservation: z.string().trim().max(4000),
  debateEvidence: z.string().trim().max(4000),
  potentialGap: z.string().trim().max(4000),
  abstract: z.string().trim().max(30000),
  supportingPapersNote: z.string().trim().max(2000),
});

export async function updateStudyReadingAndGaps(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = StudyMetaSchema.safeParse({
    studyId: String(formData.get("studyId") ?? ""),
    readingStatus: String(formData.get("readingStatus") ?? "not_screened"),
    passCompleted: formData.get("passCompleted") ?? 0,
    discoveryMethod: String(formData.get("discoveryMethod") ?? "database"),
    studyDesign: String(formData.get("studyDesign") ?? ""),
    seededFromStudyId: String(formData.get("seededFromStudyId") ?? ""),
    relevance: String(formData.get("relevance") ?? ""),
    relevanceReason: String(formData.get("relevanceReason") ?? ""),
    authorsLimitations: String(formData.get("authorsLimitations") ?? ""),
    futureWork: String(formData.get("futureWork") ?? ""),
    criticalObservation: String(formData.get("criticalObservation") ?? ""),
    debateEvidence: String(formData.get("debateEvidence") ?? ""),
    potentialGap: String(formData.get("potentialGap") ?? ""),
    abstract: String(formData.get("abstract") ?? ""),
    supportingPapersNote: String(formData.get("supportingPapersNote") ?? ""),
  });
  if (!parsed.success) {
    return {
      message: "Please check the study reading fields.",
      errors: z.flattenError(parsed.error).fieldErrors,
    };
  }
  const d = parsed.data;

  const [study] = await db
    .select({
      id: reviewStudies.id,
      paperCode: reviewStudies.paperCode,
      pool: reviewStudies.pool,
      finalDecision: reviewStudies.finalDecision,
      rqIds: reviewStudies.rqIds,
    })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, d.studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
    );
  if (!study) return { message: "Study not found in this review." };

  let seededFromStudyId: string | null = null;
  if (d.seededFromStudyId) {
    if (d.seededFromStudyId === study.id) {
      return { message: "A study cannot be seeded from itself." };
    }
    const validSeed = await validateReviewStudyLink(ctx.tenant.id, review.id, d.seededFromStudyId);
    if (!validSeed) return { message: "Selected parent paper does not belong to this review." };
    const lineage = await db
      .select({ id: reviewStudies.id, parent: reviewStudies.seededFromStudyId })
      .from(reviewStudies)
      .where(eq(reviewStudies.reviewId, review.id));
    const seen = new Set([study.id]);
    let ptr: string | null = d.seededFromStudyId;
    while (ptr) {
      if (seen.has(ptr)) return { message: "This source would create a citation cycle." };
      seen.add(ptr);
      ptr = lineage.find((r) => r.id === ptr)?.parent ?? null;
    }
    seededFromStudyId = d.seededFromStudyId;
  }

  const submittedRqs = formData.getAll("rqIds").map((v) => String(v).slice(0, 100));
  let validRqIds: string[] = [];
  if (submittedRqs.length > 0) {
    const allowedRqs = await db
      .select({ id: reviewQuestions.id })
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id));
    const allowedSet = new Set(allowedRqs.map((r) => r.id));
    validRqIds = [...new Set(submittedRqs.filter((id) => allowedSet.has(id)))];
  }

  await db.transaction(async (tx) => {
    await tx
      .update(reviewStudies)
      .set({
        readingStatus: d.readingStatus,
        passCompleted: d.passCompleted,
        discoveryMethod: d.discoveryMethod,
        studyDesign: d.studyDesign === "" ? null : d.studyDesign,
        seededFromStudyId,
        relevance: d.relevance === "" ? null : d.relevance,
        relevanceReason: d.relevanceReason || null,
        authorsLimitations: d.authorsLimitations || null,
        futureWork: d.futureWork || null,
        criticalObservation: d.criticalObservation || null,
        debateEvidence: d.debateEvidence || null,
        potentialGap: d.potentialGap || null,
        abstract: d.abstract || null,
        supportingPapersNote: d.supportingPapersNote || null,
        rqIds: validRqIds,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.reviewId, review.id),
        ),
      );
    const newlyMappedRqIds =
      study.pool === "formal" && study.finalDecision === "included"
        ? validRqIds.filter((qid) => !(study.rqIds ?? []).includes(qid))
        : [];
    if (newlyMappedRqIds.length > 0) {
      await reopenInsufficientAnswersForQuestions(tx, {
        reviewId: review.id,
        questionIds: newlyMappedRqIds,
        reason: `Included study ${study.paperCode} was newly mapped to this research question`,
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
        action: `updated reading & gap notes for ${study.paperCode} (pass ${d.passCompleted}/4)`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshTracker(ctx.basePath, review.id);
  return { success: `Saved reading & gap notes for ${study.paperCode}` };
}

// ---------------- SAVE STUDY TECHNICAL EXTRACTION BATCH (SHEET 2) ----------------

export async function saveStudyExtractionBatch(
  _prev: FormState,
  formData: FormData,
): Promise<FormState & { revisions?: Record<string, number> }> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  const [study] = await db
    .select({ id: reviewStudies.id, pool: reviewStudies.pool, paperCode: reviewStudies.paperCode })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
    );
  if (study?.pool === "formal" && !review.protocolLockedAt)
    return { message: "Lock the protocol before formal extraction." };
  if (!study) return { message: "Study not found in this review." };

  const submittedFieldIds = [
    ...new Set(
      formData
        .getAll("fieldIds")
        .map((v) => String(v).slice(0, 100))
        .filter(Boolean),
    ),
  ];
  if (submittedFieldIds.length === 0) {
    return { message: "No extraction fields submitted." };
  }

  const validFields = await db
    .select({
      id: reviewExtractionFields.id,
      label: reviewExtractionFields.label,
      fieldType: reviewExtractionFields.fieldType,
      options: reviewExtractionFields.options,
    })
    .from(reviewExtractionFields)
    .where(
      and(
        eq(reviewExtractionFields.tenantId, ctx.tenant.id),
        eq(reviewExtractionFields.reviewId, review.id),
        inArray(reviewExtractionFields.id, submittedFieldIds),
      ),
    );
  if (validFields.length === 0) {
    return { message: "No valid extraction fields found for this review." };
  }

  const validPdfVersions = await db
    .select({ id: studyPdfHistory.id })
    .from(studyPdfHistory)
    .where(eq(studyPdfHistory.studyId, study.id));
  const validPdfVersionIds = new Set(validPdfVersions.map((v) => v.id));

  const statusSchema = z.enum(EXTRACTION_VALUE_STATUSES);

  const upserts: {
    tenantId: string;
    reviewId: string;
    studyId: string;
    fieldId: string;
    fieldLabel: string;
    status: "empty" | "extracted" | "nr" | "na";
    value: string | null;
    unit: string | null;
    conditionNote: string | null;
    sourceLocation: string | null;
    pdfVersionId: string | null;
    isPilot: boolean;
    updatedById: string;
    updatedAt: Date;
  }[] = [];

  for (const field of validFields) {
    const rawStatus = String(formData.get(`status__${field.id}`) ?? "empty");
    const statusParsed = statusSchema.safeParse(rawStatus);
    const status = statusParsed.success ? statusParsed.data : "empty";

    const rawValues =
      field.fieldType === "multi_select"
        ? formData
            .getAll(`value__${field.id}`)
            .map((v) => String(v).trim())
            .filter(Boolean)
        : [String(formData.get(`value__${field.id}`) ?? "").trim()].filter(Boolean);

    const joinedValue = field.fieldType === "multi_select" ? rawValues.join("; ") : (rawValues[0] ?? "");

    if (joinedValue.length > 4000) {
      return { message: `"${field.label}" exceeds the 4,000-character limit.` };
    }
    const unitRaw = String(formData.get(`unit__${field.id}`) ?? "").trim();
    const conditionRaw = String(formData.get(`condition__${field.id}`) ?? "").trim();
    const sourceRaw = String(formData.get(`source__${field.id}`) ?? "").trim();
    const pdfVersionRaw = String(formData.get(`pdfVersion__${field.id}`) ?? "").trim();
    if (unitRaw.length > 100) return { message: `Unit for "${field.label}" must be under 100 characters.` };
    if (conditionRaw.length > 500) return { message: `Condition note for "${field.label}" must be under 500 characters.` };
    if (sourceRaw.length > 200) return { message: `Source location for "${field.label}" must be under 200 characters.` };
    if (pdfVersionRaw && !validPdfVersionIds.has(pdfVersionRaw)) {
      return { message: `Selected PDF version for "${field.label}" does not belong to this study.` };
    }

    if (status === "extracted") {
      if (!joinedValue) {
        return {
          message: `"${field.label}" is marked Extracted but has no value. Enter a value or set its status to Empty, NR, or NA.`,
        };
      }
      if (field.fieldType === "select" && field.options.length > 0 && !field.options.includes(joinedValue)) {
        return { message: `Choose a valid option for "${field.label}".` };
      }
      if (field.fieldType === "multi_select" && field.options.length > 0) {
        const invalid = rawValues.find((v) => !field.options.includes(v));
        if (invalid) return { message: `Invalid option "${invalid}" for "${field.label}".` };
      }
      if (field.fieldType === "boolean" && !["Yes", "No"].includes(joinedValue)) {
        return { message: `"${field.label}" must be Yes or No.` };
      }
      if (field.fieldType === "number_unit" && !/\d/.test(joinedValue)) {
        return { message: `"${field.label}" is a numeric field and must include a number (or mark NR/NA).` };
      }
    }

    const isPilot = status !== "empty" && formData.get(`pilot__${field.id}`) === "1";

    // Honesty semantics (§14 & Principle #9): NR/NA/empty never keep stale extracted values/units
    const storeValue = status === "extracted" ? joinedValue || null : null;
    const storeUnit = status === "extracted" ? unitRaw || null : null;
    const storeCondition = status === "extracted" ? conditionRaw || null : null;
    const storeSource = status === "empty" ? null : sourceRaw || null;
    const storePdfVersion = status === "empty" ? null : pdfVersionRaw || null;

    upserts.push({
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      studyId: study.id,
      fieldId: field.id,
      fieldLabel: field.label,
      status,
      value: storeValue,
      unit: storeUnit,
      conditionNote: storeCondition,
      sourceLocation: storeSource,
      pdfVersionId: storePdfVersion,
      isPilot,
      updatedById: ctx.user.id,
      updatedAt: new Date(),
    });
  }

  const saved = await db.transaction(async (tx) => {
    const prior = await tx
      .select()
      .from(reviewExtractionValues)
      .where(and(eq(reviewExtractionValues.reviewId, review.id), eq(reviewExtractionValues.studyId, study.id)));
    const priorByField = new Map(prior.map((p) => [p.fieldId, p]));
    if (
      upserts.some(
        (item) =>
          Number(formData.get("revision__" + item.fieldId) ?? -1) !==
          (priorByField.get(item.fieldId)?.revision ?? 0),
      )
    )
      return { ok: false as const, error: "A teammate changed an extraction value. Copy your draft and reload to compare.", revisions: {} as Record<string, number>, flaggedCount: 0 };

    const nextRevisions: Record<string, number> = {};
    const pendingWrites: {
      row: (typeof upserts)[number];
      priorRow: (typeof prior)[number] | undefined;
      materialChanged: boolean;
    }[] = [];
    for (const row of upserts) {
      const priorRow = priorByField.get(row.fieldId);
      if (!priorRow && row.status === "empty") {
        nextRevisions[row.fieldId] = 0;
        continue;
      }
      const materialChanged = priorRow ? hasExtractionValueChanged(priorRow, row) : true;
      if (priorRow && !materialChanged && priorRow.isPilot === row.isPilot) {
        nextRevisions[row.fieldId] = priorRow.revision;
        continue;
      }
      if (priorRow?.supersededAt) {
        return {
          ok: false as const,
          error: `"${row.fieldLabel}" was superseded by condition-specific measurements and is read-only. Edit the replacement rows in Repeated outcomes and excerpts instead.`,
          revisions: {} as Record<string, number>,
          flaggedCount: 0,
        };
      }
      pendingWrites.push({ row, priorRow, materialChanged });
    }

    let changedCount = 0;
    let flaggedCount = 0;
    for (const { row, priorRow, materialChanged } of pendingWrites) {
      const nextRev = priorRow ? priorRow.revision + 1 : 1;
      const { fieldLabel, ...dbRow } = row;
      await tx
        .insert(reviewExtractionValues)
        .values({ ...dbRow, revision: nextRev })
        .onConflictDoUpdate({
          target: [reviewExtractionValues.studyId, reviewExtractionValues.fieldId],
          set: {
            revision: nextRev,
            status: dbRow.status,
            value: dbRow.value,
            unit: dbRow.unit,
            conditionNote: dbRow.conditionNote,
            sourceLocation: dbRow.sourceLocation,
            pdfVersionId: dbRow.pdfVersionId,
            isPilot: dbRow.isPilot,
            ...(materialChanged
              ? {
                  verificationStatus: "unverified" as const,
                  verifiedById: null,
                  verifiedAt: null,
                  verificationNote: null,
                }
              : {}),
            updatedById: dbRow.updatedById,
            updatedAt: dbRow.updatedAt,
          },
        });
      nextRevisions[row.fieldId] = nextRev;
      changedCount += 1;

      if (priorRow && materialChanged) {
        const impact = await flagImpactedFindingsForExtractionValue(tx, {
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          extractionValueId: priorRow.id,
          reason: `${study.paperCode} · ${fieldLabel} amended (rev ${priorRow.revision} → rev ${nextRev})`,
        });
        flaggedCount += impact.flaggedFindingIds.length;
      }
    }

    if (changedCount > 0) {
      await tx
        .update(reviewStudies)
        .set({ updatedAt: new Date() })
        .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
      await tx
        .update(literatureReviews)
        .set({ updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: `updated extraction data for ${study.paperCode} (${changedCount} field${changedCount === 1 ? "" : "s"})${flaggedCount > 0 ? ` — ${flaggedCount} finding${flaggedCount === 1 ? "" : "s"} flagged for impact review` : ""}`,
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
    }
    return { ok: true as const, revisions: nextRevisions, flaggedCount };
  });
  if (!saved.ok) return { message: saved.error };
  refreshTracker(ctx.basePath, review.id);
  return {
    success:
      saved.flaggedCount > 0
        ? `Saved extraction data for ${study.paperCode} (${saved.flaggedCount} finding${saved.flaggedCount === 1 ? "" : "s"} flagged for impact review)`
        : `Saved extraction data for ${study.paperCode}`,
    revisions: saved.revisions,
  };
}

// ---------------- QUICK INLINE CELL EDITING (SHEETS 1, 2, 3) ----------------

export async function quickSaveExtractionCell(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");
  const fieldId = String(formData.get("fieldId") ?? "");

  const [[study], [field]] = await Promise.all([
    db
      .select({ id: reviewStudies.id, pool: reviewStudies.pool, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(
        and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
      ),
    db
      .select({
        id: reviewExtractionFields.id,
        label: reviewExtractionFields.label,
        fieldType: reviewExtractionFields.fieldType,
        options: reviewExtractionFields.options,
      })
      .from(reviewExtractionFields)
      .where(
        and(
          eq(reviewExtractionFields.id, fieldId),
          eq(reviewExtractionFields.tenantId, ctx.tenant.id),
          eq(reviewExtractionFields.reviewId, review.id),
        ),
      ),
  ]);
  if (study?.pool === "formal" && !review.protocolLockedAt)
    return { message: "Lock the protocol before formal extraction." };
  if (!study) return { message: "Study not found in this review." };
  if (!field) return { message: "Extraction field not found in this review." };

  const statusParsed = z.enum(EXTRACTION_VALUE_STATUSES).safeParse(String(formData.get("status") ?? "empty"));
  const rawValues =
    field.fieldType === "multi_select"
      ? formData
          .getAll("value")
          .map((v) => String(v).trim())
          .filter(Boolean)
      : [String(formData.get("value") ?? "").trim()].filter(Boolean);
  const joinedValue = field.fieldType === "multi_select" ? rawValues.join("; ") : (rawValues[0] ?? "");

  // If user typed a value while status was still empty, auto-promote to extracted
  let status = statusParsed.success ? statusParsed.data : "empty";
  if (status === "empty" && joinedValue) status = "extracted";

  if (joinedValue.length > 4000) return { message: `"${field.label}" exceeds the 4,000-character limit.` };
  const unitRaw = String(formData.get("unit") ?? "").trim();
  const conditionRaw = String(formData.get("conditionNote") ?? "").trim();
  const sourceRaw = String(formData.get("sourceLocation") ?? "").trim();
  if (unitRaw.length > 100) return { message: "Unit must be under 100 characters." };
  if (conditionRaw.length > 500) return { message: "Condition note must be under 500 characters." };
  if (sourceRaw.length > 200) return { message: "Source location must be under 200 characters." };

  if (status === "extracted") {
    if (!joinedValue) {
      return { message: `Enter a value for "${field.label}" or mark it NR / NA / Empty.` };
    }
    if (field.fieldType === "select" && field.options.length > 0 && !field.options.includes(joinedValue)) {
      return { message: `Choose a valid option for "${field.label}".` };
    }
    if (field.fieldType === "multi_select" && field.options.length > 0) {
      const invalid = rawValues.find((v) => !field.options.includes(v));
      if (invalid) return { message: `Invalid option "${invalid}" for "${field.label}".` };
    }
    if (field.fieldType === "boolean" && !["Yes", "No"].includes(joinedValue)) {
      return { message: `"${field.label}" must be Yes or No.` };
    }
    if (field.fieldType === "number_unit" && !/\d/.test(joinedValue)) {
      return { message: `"${field.label}" is a numeric field and must include a number (or mark NR/NA).` };
    }
  }

  const isPilot = status !== "empty" && formData.get("isPilot") === "1";
  const pdfVersionRaw = String(formData.get("pdfVersionId") ?? "").trim();
  let pdfVersionId: string | null = null;
  if (pdfVersionRaw && status !== "empty") {
    const [pv] = await db
      .select({ id: studyPdfHistory.id })
      .from(studyPdfHistory)
      .where(and(eq(studyPdfHistory.id, pdfVersionRaw), eq(studyPdfHistory.studyId, study.id)));
    if (!pv) return { message: "Selected PDF version does not belong to this study." };
    pdfVersionId = pv.id;
  }
  const now = new Date();
  const row = {
    tenantId: ctx.tenant.id,
    reviewId: review.id,
    studyId: study.id,
    fieldId: field.id,
    status,
    value: status === "extracted" ? joinedValue || null : null,
    unit: status === "extracted" ? unitRaw || null : null,
    conditionNote: status === "extracted" ? conditionRaw || null : null,
    sourceLocation: status === "empty" ? null : sourceRaw || null,
    pdfVersionId,
    isPilot,
    updatedById: ctx.user.id,
    updatedAt: now,
  };

  const saved = await db.transaction(async (tx) => {
    const prior = await tx
      .select()
      .from(reviewExtractionValues)
      .where(and(eq(reviewExtractionValues.reviewId, review.id), eq(reviewExtractionValues.studyId, study.id)));
    const priorRow = prior.find((p) => p.fieldId === row.fieldId);
    if (priorRow?.supersededAt) {
      return {
        ok: false as const,
        error: `"${field.label}" was superseded by condition-specific measurements and is read-only. Edit the replacement rows in Repeated outcomes and excerpts instead.`,
        flaggedCount: 0,
      };
    }
    if (Number(formData.get("revision") ?? -1) !== (priorRow?.revision ?? 0))
      return { ok: false as const, error: "A teammate changed an extraction value. Copy your draft and reload to compare.", flaggedCount: 0 };
    const materialChanged = priorRow ? hasExtractionValueChanged(priorRow, row) : true;
    const nextRev = priorRow ? priorRow.revision + 1 : 1;
    await tx
      .insert(reviewExtractionValues)
      .values({ ...row, revision: nextRev })
      .onConflictDoUpdate({
        target: [reviewExtractionValues.studyId, reviewExtractionValues.fieldId],
        set: {
          revision: nextRev,
          status: row.status,
          value: row.value,
          unit: row.unit,
          conditionNote: row.conditionNote,
          sourceLocation: row.sourceLocation,
          pdfVersionId: row.pdfVersionId,
          isPilot: row.isPilot,
          ...(materialChanged
            ? {
                verificationStatus: "unverified" as const,
                verifiedById: null,
                verifiedAt: null,
                verificationNote: null,
              }
            : {}),
          updatedById: row.updatedById,
          updatedAt: row.updatedAt,
        },
      });
    let flaggedCount = 0;
    if (priorRow && materialChanged) {
      const impact = await flagImpactedFindingsForExtractionValue(tx, {
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        extractionValueId: priorRow.id,
        reason: `${study.paperCode} · ${field.label} amended (rev ${priorRow.revision} → rev ${nextRev})`,
      });
      flaggedCount = impact.flaggedFindingIds.length;
    }
    await tx
      .update(reviewStudies)
      .set({ updatedAt: now })
      .where(and(eq(reviewStudies.id, study.id), eq(reviewStudies.tenantId, ctx.tenant.id)));
    await tx
      .update(literatureReviews)
      .set({ updatedAt: now })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    return { ok: true as const, flaggedCount };
  });
  if (!saved.ok) return { message: saved.error };
  refreshTracker(ctx.basePath, review.id);
  return {
    success:
      saved.flaggedCount > 0
        ? `Saved "${field.label}" for ${study.paperCode} (${saved.flaggedCount} finding${saved.flaggedCount === 1 ? "" : "s"} flagged for impact review)`
        : `Saved "${field.label}" for ${study.paperCode}`,
  };
}

const INLINE_NOTE_FIELDS = [
  "authorsLimitations",
  "futureWork",
  "criticalObservation",
  "debateEvidence",
  "potentialGap",
  "supportingPapersNote",
  "relevanceReason",
] as const;

export async function quickUpdateStudyInline(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");
  const field = String(formData.get("field") ?? "");
  const value = String(formData.get("value") ?? "").trim();

  const [study] = await db
    .select({
      id: reviewStudies.id,
      paperCode: reviewStudies.paperCode,
      pool: reviewStudies.pool,
      finalDecision: reviewStudies.finalDecision,
      rqIds: reviewStudies.rqIds,
    })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
    );
  if (!study) return { message: "Study not found in this review." };

  const patch: Partial<typeof reviewStudies.$inferInsert> = { updatedAt: new Date() };
  if (field === "readingStatus") {
    const parsed = z.enum(REVIEW_READING_STATUSES).safeParse(value);
    if (!parsed.success) return { message: "Invalid reading status." };
    patch.readingStatus = parsed.data;
  } else if (field === "passCompleted") {
    const parsed = z.coerce.number().int().min(0).max(4).safeParse(value);
    if (!parsed.success) return { message: "Pass completed must be between 0 and 4." };
    patch.passCompleted = parsed.data;
  } else if (field === "relevance") {
    const parsed = z.enum(["", ...STUDY_RELEVANCE_LEVELS]).safeParse(value);
    if (!parsed.success) return { message: "Invalid relevance level." };
    patch.relevance = parsed.data === "" ? null : parsed.data;
  } else if (field === "studyDesign") {
    const parsed = z.enum(["", ...STUDY_DESIGN_TYPES]).safeParse(value);
    if (!parsed.success) return { message: "Invalid study design." };
    patch.studyDesign = parsed.data === "" ? null : parsed.data;
  } else if ((INLINE_NOTE_FIELDS as readonly string[]).includes(field)) {
    const maxLen = field === "relevanceReason" ? 500 : field === "supportingPapersNote" ? 2000 : 4000;
    if (value.length > maxLen) return { message: `Note must be under ${maxLen} characters.` };
    patch[field as (typeof INLINE_NOTE_FIELDS)[number]] = value || null;
  } else {
    return { message: "Unsupported inline field." };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(reviewStudies)
      .set(patch)
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.reviewId, review.id),
        ),
      );
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
  });

  refreshTracker(ctx.basePath, review.id);
  return { success: `Updated ${study.paperCode}` };
}

// ---------------- PRIVATE STUDY PDF UPLOAD / DELETE (Phase 5) ----------------

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

export async function uploadStudyPdf(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  const [study] = await db
    .select({
      id: reviewStudies.id,
      paperCode: reviewStudies.paperCode,
      pdfFilePath: reviewStudies.pdfFilePath,
      pdfFileName: reviewStudies.pdfFileName,
      pdfUploadedAt: reviewStudies.pdfUploadedAt,
      pdfUploadedById: reviewStudies.pdfUploadedById,
      fullTextStatus: reviewStudies.fullTextStatus,
    })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
    );
  if (!study) return { message: "Study not found in this review." };
  if (study.pdfFilePath && study.pdfUploadedById && study.pdfUploadedById !== ctx.user.id && !access.canManage) {
    return denyAccess(ctx.user, "replace study pdf", ctx.tenant.id);
  }

  const limit = await rateLimit("upload", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };

  const rawFile = formData.get("file");
  const pathname = String(formData.get("pathname") ?? "");
  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, review.groupId);
  if (destination.type === "unavailable") return { message: destination.message };
  const connectionId = destination.type === "drive" ? destination.connection.id : undefined;
  const prefix = tenantStudyPdfPrefix(ctx.tenant.id, review.id);
  let key: string;
  let displayName: string;
  if (connectionId) {
    if (!pathname.startsWith(prefix + study.id + "/") || !isResearchDriveKey(pathname) ||
        !(await registeredDriveFile(pathname, ctx.user.id, connectionId))) {
      return { message: "Choose a PDF to upload to Google Drive." };
    }
    const info = await inspectFile(pathname, PDF_MAGIC.length);
    if (!info || info.size > MAX_RESEARCH_UPLOAD || !PDF_MAGIC.every((byte, i) => info.firstBytes[i] === byte)) {
      return { message: "Only valid PDF files up to 95 MiB are accepted." };
    }
    key = pathname;
    displayName = String(formData.get("fileName") ?? "");
  } else {
    if (!(rawFile instanceof File) || rawFile.size === 0) return { message: "Choose a PDF file to upload." };
    if (rawFile.size > MAX_PDF_BYTES) return { message: "PDF files must be 20 MB or smaller." };
    const bytes = new Uint8Array(await rawFile.arrayBuffer());
    if (!PDF_MAGIC.every((byte, i) => bytes[i] === byte)) return { message: "Only valid PDF files are accepted." };
    displayName = rawFile.name;
    key = `${prefix}${study.id}-${crypto.randomUUID()}-${safeFileName(displayName)}.pdf`;
    await saveFile(key, bytes, "application/pdf");
  }
  displayName = displayName.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200) || "study.pdf";

  try {
    const saved = await db.transaction(async (tx) => {
      if (connectionId) {
        const current = await researchDestination(ctx.user.id, ctx.tenant.id, review.groupId, tx);
        if (current.type !== "drive" || current.connection.id !== connectionId) return false;
      }
      const [studyUpdate] = await tx
        .update(reviewStudies)
        .set({
          pdfFileName: displayName,
          pdfFilePath: key,
          pdfUploadedById: ctx.user.id,
          pdfUploadedAt: new Date(),
          ...(study.fullTextStatus === "unknown" || study.fullTextStatus === "sought"
            ? { fullTextStatus: "retrieved" as const }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(reviewStudies.id, study.id),
            eq(reviewStudies.tenantId, ctx.tenant.id),
            eq(reviewStudies.reviewId, review.id),
            study.pdfFilePath ? eq(reviewStudies.pdfFilePath, study.pdfFilePath) : isNull(reviewStudies.pdfFilePath),
          ),
        ).returning({ id: reviewStudies.id });
      if (!studyUpdate) return false;
      if (study.pdfFilePath && study.pdfFilePath !== key) {
        await tx.insert(studyPdfHistory).values({
          id: sha256(study.pdfFilePath), studyId: study.id, path: study.pdfFilePath,
          name: study.pdfFileName ?? "study.pdf", createdAt: study.pdfUploadedAt ?? new Date(),
        });
      }
      if (connectionId && !(await claimDriveFile(tx, key, ctx.user.id, connectionId))) {
        throw new Error("The Drive upload was already attached.");
      }
      await tx
        .update(literatureReviews)
        .set({ updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: `uploaded PDF for ${study.paperCode}`,
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
      return true;
    });
    if (!saved) {
      if (!connectionId) await deleteFile(key);
      return { message: "The study or storage settings changed. Reload before uploading." };
    }
  } catch (err) {
    if (!connectionId) await deleteFile(key).catch(() => {});
    throw err;
  }

  refreshTracker(ctx.basePath, review.id);
  return { success: `Uploaded PDF for ${study.paperCode}` };
}

export async function deleteStudyPdf(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "");

  const [study] = await db
    .select({
      id: reviewStudies.id,
      paperCode: reviewStudies.paperCode,
      pdfFilePath: reviewStudies.pdfFilePath,
      pdfUploadedById: reviewStudies.pdfUploadedById,
      fullTextStatus: reviewStudies.fullTextStatus,
      finalDecision: reviewStudies.finalDecision,
    })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
    );
  if (!study) return { message: "Study not found." };
  if (study.pdfUploadedById !== ctx.user.id && !access.canManage) {
    return denyAccess(ctx.user, "delete study pdf", ctx.tenant.id);
  }

  const deleted = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(reviewStudies)
      .set({
        pdfFileName: null,
        pdfFilePath: null,
        pdfUploadedById: null,
        pdfUploadedAt: null,
        ...(study.fullTextStatus === "retrieved" && study.finalDecision === "pending"
          ? { fullTextStatus: "sought" as const }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(reviewStudies.id, study.id),
          eq(reviewStudies.tenantId, ctx.tenant.id),
          eq(reviewStudies.reviewId, review.id),
          study.pdfFilePath ? eq(reviewStudies.pdfFilePath, study.pdfFilePath) : isNull(reviewStudies.pdfFilePath),
        ),
      ).returning({ id: reviewStudies.id });
    if (!updated) return false;
    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `removed PDF for ${study.paperCode}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return true;
  });
  if (!deleted) return { message: "The PDF changed. Reload before removing it." };

  if (study.pdfFilePath) await deleteFile(study.pdfFilePath).catch(() => {});

  refreshTracker(ctx.basePath, review.id);
  return { success: `Removed PDF for ${study.paperCode}` };
}

// ---------------- RELEASE 6: PILOT GRADUATION & VERIFICATION MODES ----------------

export async function graduatePilotExtraction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "").trim();

  const updated = await db.transaction(async (tx) => {
    const where = and(
      eq(reviewExtractionValues.tenantId, ctx.tenant.id),
      eq(reviewExtractionValues.reviewId, review.id),
      eq(reviewExtractionValues.isPilot, true),
      studyId ? eq(reviewExtractionValues.studyId, studyId) : undefined,
    );
    const rows = await tx
      .update(reviewExtractionValues)
      .set({ isPilot: false, updatedAt: new Date() })
      .where(where)
      .returning({ id: reviewExtractionValues.id });
    const obsWhere = and(
      eq(reviewObservations.reviewId, review.id),
      eq(reviewObservations.isPilot, true),
      studyId ? eq(reviewObservations.studyId, studyId) : undefined,
    );
    const obsRows = await tx
      .update(reviewObservations)
      .set({ isPilot: false })
      .where(obsWhere)
      .returning({ id: reviewObservations.id });
    if (rows.length > 0 || obsRows.length > 0) {
      await tx
        .update(literatureReviews)
        .set({ updatedAt: new Date() })
        .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: `graduated ${rows.length} pilot extraction value${rows.length === 1 ? "" : "s"}${obsRows.length > 0 ? ` and ${obsRows.length} observation${obsRows.length === 1 ? "" : "s"}` : ""} to formal extraction`,
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
    }
    return rows.length + obsRows.length;
  });

  if (updated === 0) return { message: "No pilot extraction values found to graduate." };
  refreshTracker(ctx.basePath, review.id);
  return { success: `Graduated ${updated} pilot extraction value${updated === 1 ? "" : "s"} to formal` };
}

export async function verifyExtractionValue(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "").trim();
  const valueId = String(formData.get("valueId") ?? "").trim();
  const decision = String(formData.get("decision") ?? "").trim();
  const note = String(formData.get("verificationNote") ?? "")
    .trim()
    .slice(0, 500);

  if (decision !== "verified" && decision !== "needs_revision") {
    return { message: "Choose a valid verification status." };
  }
  const rawExpectedRev = String(formData.get("expectedRevision") ?? "").trim();
  const expectedRevision = /^\d+$/.test(rawExpectedRev) ? Number.parseInt(rawExpectedRev, 10) : NaN;
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
    return { message: "Missing revision check. Reload the page and inspect the latest value before verifying." };
  }

  const outcome = await db.transaction(async (tx): Promise<{ ok: true } | { ok: false; message: string }> => {
    const updated = await tx
      .update(reviewExtractionValues)
      .set({
        verificationStatus: decision,
        verifiedById: ctx.user.id,
        verifiedAt: new Date(),
        verificationNote: note || null,
      })
      .where(
        and(
          eq(reviewExtractionValues.id, valueId),
          eq(reviewExtractionValues.tenantId, ctx.tenant.id),
          eq(reviewExtractionValues.reviewId, review.id),
          eq(reviewExtractionValues.studyId, studyId),
          eq(reviewExtractionValues.revision, expectedRevision),
          ne(reviewExtractionValues.status, "empty"),
          isNull(reviewExtractionValues.supersededAt),
          or(isNull(reviewExtractionValues.updatedById), ne(reviewExtractionValues.updatedById, ctx.user.id)),
        ),
      )
      .returning({ id: reviewExtractionValues.id });

    if (updated.length === 0) {
      const [current] = await tx
        .select({
          status: reviewExtractionValues.status,
          updatedById: reviewExtractionValues.updatedById,
          revision: reviewExtractionValues.revision,
          supersededAt: reviewExtractionValues.supersededAt,
        })
        .from(reviewExtractionValues)
        .where(
          and(
            eq(reviewExtractionValues.id, valueId),
            eq(reviewExtractionValues.tenantId, ctx.tenant.id),
            eq(reviewExtractionValues.reviewId, review.id),
            eq(reviewExtractionValues.studyId, studyId),
          ),
        );
      if (!current) return { ok: false, message: "Extraction value not found." };
      if (current.status === "empty") return { ok: false, message: "Cannot verify an empty cell." };
      if (current.supersededAt) {
        return {
          ok: false,
          message: "Cannot verify a superseded extraction value. Review the replacement measurements in Repeated outcomes and excerpts instead.",
        };
      }
      if (current.updatedById && current.updatedById === ctx.user.id) {
        return { ok: false, message: "A second reviewer must verify values you extracted." };
      }
      if (current.revision !== expectedRevision) {
        return {
          ok: false,
          message: `This value changed from rev ${expectedRevision} to rev ${current.revision}. Reload and review the latest revision before verifying.`,
        };
      }
      return { ok: false, message: "Could not verify value. Reload and try again." };
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action:
          decision === "verified"
            ? `verified extraction rev ${expectedRevision} as second reviewer`
            : `flagged extraction rev ${expectedRevision} as needing revision`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true };
  });

  if (!outcome.ok) return { message: outcome.message };

  refreshTracker(ctx.basePath, review.id);
  return { success: decision === "verified" ? "Value verified" : "Flagged for revision" };
}

export async function verifyStudyExtractions(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "").trim();
  const rawExpected = String(formData.get("expectedRevisions") ?? "").trim();

  const expectedRevisions: Record<string, number> = {};
  if (!rawExpected) {
    return { message: "Missing revision snapshot. Reload the study and review all values before batch verifying." };
  }
  try {
    const parsed = JSON.parse(rawExpected) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { message: "Invalid revision snapshot." };
    }
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
        return { message: "Invalid revision snapshot entry." };
      }
      expectedRevisions[k] = v;
    }
  } catch {
    return { message: "Invalid revision snapshot." };
  }
  const expectedEntries = Object.entries(expectedRevisions);
  if (expectedEntries.length === 0) {
    return { message: "No values are eligible for verification by you (values you extracted need another reviewer)." };
  }

  const [study] = await db
    .select({
      id: reviewStudies.id,
      paperCode: reviewStudies.paperCode,
      pool: reviewStudies.pool,
      finalDecision: reviewStudies.finalDecision,
      rqIds: reviewStudies.rqIds,
    })
    .from(reviewStudies)
    .where(
      and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
    );
  if (!study) return { message: "Study not found." };

  const staleError =
    "One or more extraction values changed since you opened this study — reload and review the latest revisions before batch verifying.";
  const result = await db
    .transaction(async (tx) => {
      for (const [id, rev] of expectedEntries) {
        const updated = await tx
          .update(reviewExtractionValues)
          .set({
            verificationStatus: "verified",
            verifiedById: ctx.user.id,
            verifiedAt: new Date(),
            verificationNote: "Batch verified by second reviewer",
          })
          .where(
            and(
              eq(reviewExtractionValues.id, id),
              eq(reviewExtractionValues.tenantId, ctx.tenant.id),
              eq(reviewExtractionValues.reviewId, review.id),
              eq(reviewExtractionValues.studyId, study.id),
              eq(reviewExtractionValues.revision, rev),
              ne(reviewExtractionValues.status, "empty"),
              ne(reviewExtractionValues.verificationStatus, "verified"),
              isNull(reviewExtractionValues.supersededAt),
              or(isNull(reviewExtractionValues.updatedById), ne(reviewExtractionValues.updatedById, ctx.user.id)),
            ),
          )
          .returning({ id: reviewExtractionValues.id });
        if (updated.length === 0) {
          throw new Error("STALE_OR_INELIGIBLE");
        }
      }
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: `verified ${expectedEntries.length} extracted value${expectedEntries.length === 1 ? "" : "s"} for ${study.paperCode}`,
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );
      return { ok: true as const };
    })
    .catch((err: unknown) => {
      if (err instanceof Error && err.message === "STALE_OR_INELIGIBLE") {
        return { ok: false as const, message: staleError };
      }
      throw err;
    });

  if (!result.ok) return { message: result.message };

  refreshTracker(ctx.basePath, review.id);
  return { success: `Verified ${expectedEntries.length} value${expectedEntries.length === 1 ? "" : "s"} for ${study.paperCode}` };
}

export async function submitIndependentExtraction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "").trim();
  const fieldId = String(formData.get("fieldId") ?? "").trim();
  const value = String(formData.get("value") ?? "").trim();
  const unit = String(formData.get("unit") ?? "").trim();
  const conditionNote = String(formData.get("conditionNote") ?? "").trim();
  const sourceLocation = String(formData.get("sourceLocation") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();
  const pdfVersionRaw = String(formData.get("pdfVersionId") ?? "").trim();
  const isPilot = formData.get("isPilot") === "1";

  if (!value || value.length > 4000) return { message: "Enter an independent extracted value (up to 4,000 chars)." };
  if (unit.length > 100) return { message: "Unit must be under 100 characters." };
  if (conditionNote.length > 500) return { message: "Experimental condition must be under 500 characters." };
  if (sourceLocation.length > 200) return { message: "Source location must be under 200 characters." };
  if (note.length > 1000) return { message: "Note must be under 1,000 characters." };

  const [[study], [field]] = await Promise.all([
    db
      .select({ id: reviewStudies.id, pool: reviewStudies.pool, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(
        and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
      ),
    db
      .select({ id: reviewExtractionFields.id, label: reviewExtractionFields.label })
      .from(reviewExtractionFields)
      .where(
        and(
          eq(reviewExtractionFields.id, fieldId),
          eq(reviewExtractionFields.tenantId, ctx.tenant.id),
          eq(reviewExtractionFields.reviewId, review.id),
        ),
      ),
  ]);
  if (!study) return { message: "Study not found in this review." };
  if (study.pool === "formal" && !review.protocolLockedAt) return { message: "Lock the protocol before formal extraction." };
  if (!field) return { message: "Extraction field not found." };

  let pdfVersionId: string | null = null;
  if (pdfVersionRaw) {
    const [pv] = await db
      .select({ id: studyPdfHistory.id })
      .from(studyPdfHistory)
      .where(and(eq(studyPdfHistory.id, pdfVersionRaw), eq(studyPdfHistory.studyId, study.id)));
    if (!pv) return { message: "Selected PDF version does not belong to this study." };
    pdfVersionId = pv.id;
  }

  const outcome = await db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(reviewObservations)
      .where(and(eq(reviewObservations.studyId, study.id), eq(reviewObservations.fieldId, field.id)));
    if (existing.length >= 2 || existing.some((o) => o.reviewerId === ctx.user.id)) {
      return { ok: false as const, err: "This independent extraction response is already recorded." };
    }
    await tx.insert(reviewObservations).values({
      reviewId: review.id,
      studyId: study.id,
      reviewerId: ctx.user.id,
      fieldId: field.id,
      value,
      note: note || sourceLocation || conditionNote || "",
      unit: unit || null,
      conditionNote: conditionNote || null,
      sourceLocation: sourceLocation || null,
      pdfVersionId,
      isPilot,
    });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `submitted independent extraction for ${study.paperCode} · ${field.label}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true as const };
  });

  if (!outcome.ok) return { message: outcome.err };
  refreshTracker(ctx.basePath, review.id);
  return { success: `Independent extraction recorded for ${field.label}` };
}

export async function reconcileDualExtraction(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const studyId = String(formData.get("studyId") ?? "").trim();
  const fieldId = String(formData.get("fieldId") ?? "").trim();
  const disposition = String(formData.get("disposition") ?? "").trim();

  if (disposition !== "agreed" && disposition !== "reconciled" && disposition !== "kept_both_conditions") {
    return { message: "Choose a valid reconciliation disposition." };
  }

  const [[study], [field]] = await Promise.all([
    db
      .select({ id: reviewStudies.id, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(
        and(eq(reviewStudies.id, studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)),
      ),
    db
      .select({ id: reviewExtractionFields.id, label: reviewExtractionFields.label })
      .from(reviewExtractionFields)
      .where(
        and(
          eq(reviewExtractionFields.id, fieldId),
          eq(reviewExtractionFields.tenantId, ctx.tenant.id),
          eq(reviewExtractionFields.reviewId, review.id),
        ),
      ),
  ]);
  if (!study || !field) return { message: "Study or extraction field not found." };

  const statusParsed = z.enum(["extracted", "nr", "na"]).safeParse(String(formData.get("status") ?? "extracted"));
  const canonicalStatus = statusParsed.success ? statusParsed.data : "extracted";
  const value = String(formData.get("value") ?? "").trim();
  const unit = String(formData.get("unit") ?? "").trim();
  const conditionNote = String(formData.get("conditionNote") ?? "").trim();
  const sourceLocation = String(formData.get("sourceLocation") ?? "").trim();
  const pdfVersionRaw = String(formData.get("pdfVersionId") ?? "").trim();

  if (disposition !== "kept_both_conditions" && canonicalStatus === "extracted" && !value) {
    return { message: "Enter the agreed canonical value (or mark NR/NA)." };
  }

  class AlreadyReconciledError extends Error {}
  let outcome: { ok: true; flaggedCount: number } | { ok: false; err: string };
  try {
    outcome = await db.transaction(async (tx) => {
      const pair = await tx
        .select()
        .from(reviewObservations)
        .where(
          and(
            eq(reviewObservations.reviewId, review.id),
            eq(reviewObservations.studyId, study.id),
            eq(reviewObservations.fieldId, field.id),
          ),
        );
      if (new Set(pair.map((p) => p.reviewerId)).size < 2) {
        return { ok: false as const, err: "Wait for both independent reviewers before reconciling." };
      }
      if (pair.every((p) => Boolean(p.reconciledAt))) {
        return { ok: false as const, err: "Dual extraction for this field has already been reconciled." };
      }

      const now = new Date();
      // Atomically claim the pending pair FIRST so sequential retries or concurrent
      // sessions cannot insert duplicate condition-specific outcomes or overwrite values.
      const claimed = await tx
        .update(reviewObservations)
        .set({
          reconciledAt: now,
          reconciledById: ctx.user.id,
          reconciliationDisposition: disposition,
        })
        .where(
          and(
            eq(reviewObservations.reviewId, review.id),
            eq(reviewObservations.studyId, study.id),
            eq(reviewObservations.fieldId, field.id),
            isNull(reviewObservations.reconciledAt),
          ),
        )
        .returning({ id: reviewObservations.id });
      if (claimed.length !== pair.length) {
        throw new AlreadyReconciledError();
      }

      let flaggedCount = 0;

      if (disposition === "kept_both_conditions") {
        const [priorRow] = await tx
          .select()
          .from(reviewExtractionValues)
          .where(and(eq(reviewExtractionValues.studyId, study.id), eq(reviewExtractionValues.fieldId, field.id)));
        const hasNonEmptyPrior = Boolean(priorRow && priorRow.status !== "empty");

        for (const obs of pair) {
          await tx.insert(reviewOutcomes).values({
            reviewId: review.id,
            studyId: study.id,
            metric: field.label.slice(0, 150),
            value: obs.value.slice(0, 500),
            unit: (obs.unit ?? "").slice(0, 100),
            conditionNote: (obs.conditionNote ?? "").slice(0, 500),
            quote: (obs.note ?? "").slice(0, 4000),
            page: (obs.sourceLocation ?? "").slice(0, 40),
            sourceObservationId: obs.id,
            replacesExtractionValueId: hasNonEmptyPrior && priorRow ? priorRow.id : null,
            replacesExtractionRevision: hasNonEmptyPrior && priorRow ? priorRow.revision : null,
          });
        }
        if (hasNonEmptyPrior && priorRow) {
          const nextRev = priorRow.revision + 1;
          await tx
            .update(reviewExtractionValues)
            .set({
              revision: nextRev,
              supersededAt: now,
              verificationStatus: "unverified",
              verifiedById: null,
              verifiedAt: null,
              verificationNote: "Superseded by condition-specific dual measurements (kept in Outcomes)",
              updatedById: ctx.user.id,
              updatedAt: now,
            })
            .where(eq(reviewExtractionValues.id, priorRow.id));
          const impact = await flagImpactedFindingsForExtractionValue(tx, {
            tenantId: ctx.tenant.id,
            reviewId: review.id,
            extractionValueId: priorRow.id,
            reason: `${study.paperCode} · ${field.label} was superseded by condition-specific dual outcomes — update finding citations to the kept outcomes`,
          });
          flaggedCount = impact.flaggedFindingIds.length;
        }
      } else {
        const [priorRow] = await tx
          .select()
          .from(reviewExtractionValues)
          .where(and(eq(reviewExtractionValues.studyId, study.id), eq(reviewExtractionValues.fieldId, field.id)));

        let pdfVersionId: string | null = null;
        if (pdfVersionRaw) {
          const [pv] = await tx
            .select({ id: studyPdfHistory.id })
            .from(studyPdfHistory)
            .where(and(eq(studyPdfHistory.id, pdfVersionRaw), eq(studyPdfHistory.studyId, study.id)));
          if (pv) pdfVersionId = pv.id;
        }

        const nextRow = {
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          studyId: study.id,
          fieldId: field.id,
          status: canonicalStatus,
          value: canonicalStatus === "extracted" ? value : null,
          unit: canonicalStatus === "extracted" ? unit || null : null,
          conditionNote: canonicalStatus === "extracted" ? conditionNote || null : null,
          sourceLocation: sourceLocation || null,
          pdfVersionId,
          isPilot: pair.some((p) => p.isPilot),
          verificationStatus: "verified" as const,
          verifiedById: ctx.user.id,
          verifiedAt: now,
          verificationNote:
            disposition === "agreed"
              ? "Agreed by dual independent extraction"
              : "Reconciled from dual independent extraction",
          supersededAt: null,
          updatedById: ctx.user.id,
          updatedAt: now,
        };
        const materialChanged = priorRow ? hasExtractionValueChanged(priorRow, nextRow) : true;
        const nextRev = priorRow ? priorRow.revision + 1 : 1;

        await tx
          .insert(reviewExtractionValues)
          .values({ ...nextRow, revision: nextRev })
          .onConflictDoUpdate({
            target: [reviewExtractionValues.studyId, reviewExtractionValues.fieldId],
            set: {
              revision: nextRev,
              status: nextRow.status,
              value: nextRow.value,
              unit: nextRow.unit,
              conditionNote: nextRow.conditionNote,
              sourceLocation: nextRow.sourceLocation,
              pdfVersionId: nextRow.pdfVersionId,
              isPilot: nextRow.isPilot,
              verificationStatus: nextRow.verificationStatus,
              verifiedById: nextRow.verifiedById,
              verifiedAt: nextRow.verifiedAt,
              verificationNote: nextRow.verificationNote,
              supersededAt: null,
              updatedById: nextRow.updatedById,
              updatedAt: nextRow.updatedAt,
            },
          });

        if (priorRow && materialChanged) {
          const impact = await flagImpactedFindingsForExtractionValue(tx, {
            tenantId: ctx.tenant.id,
            reviewId: review.id,
            extractionValueId: priorRow.id,
            reason: `${study.paperCode} · ${field.label} reconciled (rev ${priorRow.revision} → rev ${nextRev})`,
          });
          flaggedCount = impact.flaggedFindingIds.length;
        }
      }

      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action:
            disposition === "kept_both_conditions"
              ? `kept both condition-specific measurements for ${study.paperCode} · ${field.label}`
              : `reconciled dual extraction for ${study.paperCode} · ${field.label} (${disposition})`,
          entityType: "review",
          entityId: review.id,
          groupId: review.groupId,
        },
        tx,
      );

      return { ok: true as const, flaggedCount };
    });
  } catch (err) {
    if (err instanceof AlreadyReconciledError) {
      outcome = { ok: false, err: "Dual extraction for this field has already been reconciled." };
    } else {
      throw err;
    }
  }

  if (!outcome.ok) return { message: outcome.err };
  refreshTracker(ctx.basePath, review.id);
  return {
    success:
      disposition === "kept_both_conditions"
        ? outcome.flaggedCount > 0
          ? `Saved both condition-specific measurements for ${field.label} (${outcome.flaggedCount} finding${outcome.flaggedCount === 1 ? "" : "s"} flagged for impact review)`
          : `Saved both condition-specific measurements for ${field.label}`
        : outcome.flaggedCount > 0
          ? `Reconciled ${field.label} (${outcome.flaggedCount} finding${outcome.flaggedCount === 1 ? "" : "s"} flagged for impact review)`
          : `Reconciled and verified ${field.label}`,
  };
}
