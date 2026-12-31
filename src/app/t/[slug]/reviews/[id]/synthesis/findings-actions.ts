// =============================================================
// STRUCTURED FINDINGS & IMPACT REVIEW ACTIONS (Release 6)
// Supports one-to-many findings per RQ linked to revisioned
// extraction values / outcomes / studies, plus independent
// per-finding impact confirmation (confirming Finding A leaves
// Finding B needing review).
// =============================================================

"use server";

import { refreshReviewLayout } from "@/lib/review-revalidate";
import { and, eq, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  FINDING_SOURCE_STANCES,
  literatureReviews,
  reviewAnswers,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewFindingSources,
  reviewObservations,
  reviewOutcomes,
  reviewQuestions,
  reviewStudies,
} from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { formatExtractionCell } from "@/lib/extraction-templates";
import {
  evaluateExtractionEvidenceEligibility,
  isDualObservationPairReconciled,
  isOrphanedMeasurementCitation,
  isOutcomeEligibleForFinalEvidence,
} from "@/lib/extraction-verification";
import type { FormState } from "@/lib/form-state";
import { requireReviewAccess } from "@/lib/review-access";
import { flagFindingNeedsReview } from "@/lib/review-impact";

async function loadReview(formData: FormData) {
  return requireReviewAccess(formData, { actionLabel: "modify synthesis findings" });
}

function refreshFindings(basePath: string, reviewId: string) {
  refreshReviewLayout(basePath, reviewId);
}

function snapshotExtractionValue(ev: {
  status: "empty" | "extracted" | "nr" | "na";
  value: string | null;
  unit: string | null;
  conditionNote: string | null;
  sourceLocation: string | null;
}): string {
  const formatted = formatExtractionCell(ev);
  if (formatted) return formatted.slice(0, 400);
  if (ev.status === "nr") return "NR (Not reported)";
  if (ev.status === "na") return "NA (Not applicable)";
  return "Empty";
}

function snapshotOutcome(o: { metric: string; value: string; unit: string; conditionNote: string }): string {
  return `${o.metric}: ${o.value}${o.unit ? ` ${o.unit}` : ""}${o.conditionNote ? ` [${o.conditionNote}]` : ""}`.slice(0, 400);
}

const CreateFindingSchema = z.object({
  questionId: z.string().min(1).max(100),
  title: z.string().trim().min(3, "Finding title must be at least 3 characters.").max(200),
  statement: z.string().trim().min(5, "Enter the finding statement.").max(4000),
  conditionsNote: z.string().trim().max(1000),
  qualityConcernsNote: z.string().trim().max(1000),
  confidenceLevel: z.string().trim().max(100),
  confidenceRationale: z.string().trim().max(1000),
  sourceStance: z.enum(FINDING_SOURCE_STANCES),
});

export async function createFinding(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;

  const parsed = CreateFindingSchema.safeParse({
    questionId: String(formData.get("questionId") ?? ""),
    title: String(formData.get("title") ?? ""),
    statement: String(formData.get("statement") ?? ""),
    conditionsNote: String(formData.get("conditionsNote") ?? ""),
    qualityConcernsNote: String(formData.get("qualityConcernsNote") ?? ""),
    confidenceLevel: String(formData.get("confidenceLevel") ?? ""),
    confidenceRationale: String(formData.get("confidenceRationale") ?? ""),
    sourceStance: String(formData.get("sourceStance") ?? "supporting"),
  });
  if (!parsed.success) {
    return { message: "Please check the finding details.", errors: z.flattenError(parsed.error).fieldErrors };
  }
  const d = parsed.data;

  const [rq] = await db
    .select({ id: reviewQuestions.id, code: reviewQuestions.code })
    .from(reviewQuestions)
    .where(and(eq(reviewQuestions.id, d.questionId), eq(reviewQuestions.reviewId, review.id)));
  if (!rq) return { message: "Selected research question does not belong to this review." };

  const extValIds = [...new Set(formData.getAll("extractionValueIds").map((v) => String(v).trim()).filter(Boolean))];
  const outcomeIds = [...new Set(formData.getAll("outcomeIds").map((v) => String(v).trim()).filter(Boolean))];
  const studyIds = [...new Set(formData.getAll("studyIds").map((v) => String(v).trim()).filter(Boolean))];

  // Validate evidence eligibility BEFORE inserting the finding (High #2)
  const [allStudies, allObs] = await Promise.all([
    db
      .select({ id: reviewStudies.id, pool: reviewStudies.pool, finalDecision: reviewStudies.finalDecision, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id))),
    review.extractionVerificationMode === "dual_independent" || outcomeIds.length > 0
      ? db
          .select({
            id: reviewObservations.id,
            studyId: reviewObservations.studyId,
            fieldId: reviewObservations.fieldId,
            reviewerId: reviewObservations.reviewerId,
            isPilot: reviewObservations.isPilot,
            reconciledAt: reviewObservations.reconciledAt,
          })
          .from(reviewObservations)
          .where(eq(reviewObservations.reviewId, review.id))
      : Promise.resolve([]),
  ]);
  const studyMap = new Map(allStudies.map((st) => [st.id, st]));
  const obsById = new Map(allObs.map((o) => [o.id, o]));
  const obsByStudyField = new Map<
    string,
    { reviewerId: string; isPilot: boolean; reconciledAt: Date | null }[]
  >();
  for (const o of allObs) {
    if (!o.fieldId) continue;
    const k = `${o.studyId}:${o.fieldId}`;
    const arr = obsByStudyField.get(k) ?? [];
    arr.push(o);
    obsByStudyField.set(k, arr);
  }
  const hasReconciledDualPair = (sid: string, fid: string) =>
    isDualObservationPairReconciled(obsByStudyField.get(`${sid}:${fid}`) ?? []);

  if (extValIds.length > 0) {
    const preEvRows = await db
      .select()
      .from(reviewExtractionValues)
      .where(
        and(
          eq(reviewExtractionValues.tenantId, ctx.tenant.id),
          eq(reviewExtractionValues.reviewId, review.id),
          inArray(reviewExtractionValues.id, extValIds),
        ),
      );
    for (const ev of preEvRows) {
      const st = studyMap.get(ev.studyId);
      if (!st) return { message: "Cited extraction value belongs to an invalid study." };
      const elig = evaluateExtractionEvidenceEligibility(
        review.extractionVerificationMode,
        st,
        ev,
        { hasReconciledPair: hasReconciledDualPair(ev.studyId, ev.fieldId) },
      );
      if (!elig.eligible) {
        return { message: `Cannot cite ${st.paperCode}: ${elig.reason}` };
      }
    }
  }
  if (outcomeIds.length > 0) {
    const preOutcomes = await db
      .select()
      .from(reviewOutcomes)
      .where(and(eq(reviewOutcomes.reviewId, review.id), inArray(reviewOutcomes.id, outcomeIds)));
    for (const out of preOutcomes) {
      const st = studyMap.get(out.studyId);
      if (!st) return { message: "Cited measurement belongs to an invalid study." };
      const srcObs = out.sourceObservationId ? obsById.get(out.sourceObservationId) : null;
      const elig = isOutcomeEligibleForFinalEvidence(st, out, srcObs);
      if (!elig.eligible) {
        return { message: `Cannot cite ${st.paperCode} · ${out.metric}: ${elig.reason}` };
      }
    }
  }
  for (const sid of studyIds) {
    const st = studyMap.get(sid);
    if (!st) return { message: "Cited study does not belong to this review." };
    if (st.pool !== "formal" || st.finalDecision !== "included") {
      return { message: `Cannot cite ${st.paperCode}: only formally included studies can enter synthesis findings.` };
    }
  }

  await db.transaction(async (tx) => {
    const [posRow] = await tx
      .select({ maxPos: max(reviewFindings.position) })
      .from(reviewFindings)
      .where(and(eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id), eq(reviewFindings.questionId, rq.id)));

    const [created] = await tx
      .insert(reviewFindings)
      .values({
        tenantId: ctx.tenant.id,
        reviewId: review.id,
        questionId: rq.id,
        title: d.title,
        statement: d.statement,
        conditionsNote: d.conditionsNote || null,
        qualityConcernsNote: d.qualityConcernsNote || null,
        confidenceLevel: d.confidenceLevel || null,
        confidenceRationale: d.confidenceRationale || null,
        position: (posRow?.maxPos ?? -1) + 1,
        createdById: ctx.user.id,
      })
      .returning({ id: reviewFindings.id });

    const coveredStudyIds = new Set<string>();
    if (extValIds.length > 0) {
      const evRows = await tx
        .select()
        .from(reviewExtractionValues)
        .where(
          and(
            eq(reviewExtractionValues.tenantId, ctx.tenant.id),
            eq(reviewExtractionValues.reviewId, review.id),
            inArray(reviewExtractionValues.id, extValIds),
          ),
        );
      for (const ev of evRows) {
        coveredStudyIds.add(ev.studyId);
        await tx.insert(reviewFindingSources).values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          findingId: created.id,
          studyId: ev.studyId,
          extractionValueId: ev.id,
          citedRevision: ev.revision,
          citedValueSnapshot: snapshotExtractionValue(ev),
          stance: d.sourceStance,
          pdfVersionId: ev.pdfVersionId,
          sourceLocation: ev.sourceLocation,
        });
      }
    }

    if (outcomeIds.length > 0) {
      const outRows = await tx
        .select()
        .from(reviewOutcomes)
        .where(and(eq(reviewOutcomes.reviewId, review.id), inArray(reviewOutcomes.id, outcomeIds)));
      for (const out of outRows) {
        coveredStudyIds.add(out.studyId);
        await tx.insert(reviewFindingSources).values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          findingId: created.id,
          studyId: out.studyId,
          outcomeId: out.id,
          citedRevision: out.revision,
          citedValueSnapshot: snapshotOutcome(out),
          stance: d.sourceStance,
          sourceLocation: out.page || null,
        });
      }
    }

    const extraStudyIds = studyIds.filter((sid) => !coveredStudyIds.has(sid));
    if (extraStudyIds.length > 0) {
      const validStudies = await tx
        .select({ id: reviewStudies.id })
        .from(reviewStudies)
        .where(
          and(
            eq(reviewStudies.tenantId, ctx.tenant.id),
            eq(reviewStudies.reviewId, review.id),
            inArray(reviewStudies.id, extraStudyIds),
          ),
        );
      for (const st of validStudies) {
        await tx.insert(reviewFindingSources).values({
          tenantId: ctx.tenant.id,
          reviewId: review.id,
          findingId: created.id,
          studyId: st.id,
          stance: d.sourceStance,
        });
      }
    }

    await tx
      .update(literatureReviews)
      .set({ updatedAt: new Date() })
      .where(and(eq(literatureReviews.id, review.id), eq(literatureReviews.tenantId, ctx.tenant.id)));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `added finding "${d.title}" under ${rq.code}`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
  });

  refreshFindings(ctx.basePath, review.id);
  return { success: `Added finding "${d.title}"` };
}

export async function addFindingSource(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();
  const studyId = String(formData.get("studyId") ?? "").trim();
  const extractionValueId = String(formData.get("extractionValueId") ?? "").trim();
  const outcomeId = String(formData.get("outcomeId") ?? "").trim();
  const stanceParsed = z.enum(FINDING_SOURCE_STANCES).safeParse(String(formData.get("stance") ?? "supporting"));
  const note = String(formData.get("note") ?? "").trim().slice(0, 500);
  const stance = stanceParsed.success ? stanceParsed.data : "supporting";

  const [finding] = await db
    .select({ id: reviewFindings.id, title: reviewFindings.title })
    .from(reviewFindings)
    .where(and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)));
  if (!finding) return { message: "Finding not found." };

  let targetStudyId = studyId;
  let citedRevision: number | null = null;
  let citedValueSnapshot: string | null = null;
  let pdfVersionId: string | null = null;
  let sourceLocation: string | null = null;
  let resolvedEvId: string | null = null;
  let resolvedOutcomeId: string | null = null;

  if (extractionValueId) {
    const [ev] = await db
      .select()
      .from(reviewExtractionValues)
      .where(
        and(
          eq(reviewExtractionValues.id, extractionValueId),
          eq(reviewExtractionValues.tenantId, ctx.tenant.id),
          eq(reviewExtractionValues.reviewId, review.id),
        ),
      );
    if (!ev) return { message: "Selected extraction value not found." };
    const [evStudy] = await db
      .select({ id: reviewStudies.id, pool: reviewStudies.pool, finalDecision: reviewStudies.finalDecision, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.id, ev.studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));
    if (!evStudy) return { message: "Study not found in this review." };
    let hasReconciledPair = false;
    if (review.extractionVerificationMode === "dual_independent") {
      const obs = await db
        .select({
          reviewerId: reviewObservations.reviewerId,
          isPilot: reviewObservations.isPilot,
          reconciledAt: reviewObservations.reconciledAt,
        })
        .from(reviewObservations)
        .where(
          and(
            eq(reviewObservations.reviewId, review.id),
            eq(reviewObservations.studyId, ev.studyId),
            eq(reviewObservations.fieldId, ev.fieldId),
          ),
        );
      hasReconciledPair = isDualObservationPairReconciled(obs);
    }
    const elig = evaluateExtractionEvidenceEligibility(review.extractionVerificationMode, evStudy, ev, {
      hasReconciledPair,
    });
    if (!elig.eligible) {
      return { message: `Cannot cite ${evStudy.paperCode}: ${elig.reason}` };
    }
    targetStudyId = ev.studyId;
    resolvedEvId = ev.id;
    citedRevision = ev.revision;
    citedValueSnapshot = snapshotExtractionValue(ev);
    pdfVersionId = ev.pdfVersionId;
    sourceLocation = ev.sourceLocation;
  } else if (outcomeId) {
    const [out] = await db
      .select()
      .from(reviewOutcomes)
      .where(and(eq(reviewOutcomes.id, outcomeId), eq(reviewOutcomes.reviewId, review.id)));
    if (!out) return { message: "Selected condition-specific outcome not found." };
    const [outStudy] = await db
      .select({ id: reviewStudies.id, pool: reviewStudies.pool, finalDecision: reviewStudies.finalDecision, paperCode: reviewStudies.paperCode })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.id, out.studyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));
    if (!outStudy) return { message: "Study not found in this review." };
    const [srcObs] = out.sourceObservationId
      ? await db
          .select({ isPilot: reviewObservations.isPilot })
          .from(reviewObservations)
          .where(and(eq(reviewObservations.id, out.sourceObservationId), eq(reviewObservations.reviewId, review.id)))
      : [];
    const elig = isOutcomeEligibleForFinalEvidence(outStudy, out, srcObs ?? null);
    if (!elig.eligible) {
      return { message: `Cannot cite ${outStudy.paperCode} · ${out.metric}: ${elig.reason}` };
    }
    targetStudyId = out.studyId;
    resolvedOutcomeId = out.id;
    citedRevision = out.revision;
    citedValueSnapshot = snapshotOutcome(out);
    sourceLocation = out.page || null;
  }

  if (!targetStudyId) return { message: "Choose a study, extraction value, or condition-specific outcome to link." };
  const [st] = await db
    .select({ id: reviewStudies.id, pool: reviewStudies.pool, finalDecision: reviewStudies.finalDecision, paperCode: reviewStudies.paperCode })
    .from(reviewStudies)
    .where(and(eq(reviewStudies.id, targetStudyId), eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)));
  if (!st) return { message: "Study not found in this review." };
  if (st.pool !== "formal" || st.finalDecision !== "included") {
    return { message: `Cannot cite ${st.paperCode}: only formally included studies can enter synthesis findings.` };
  }

  await db.insert(reviewFindingSources).values({
    tenantId: ctx.tenant.id,
    reviewId: review.id,
    findingId: finding.id,
    studyId: st.id,
    extractionValueId: resolvedEvId,
    outcomeId: resolvedOutcomeId,
    citedRevision,
    citedValueSnapshot,
    stance,
    pdfVersionId,
    sourceLocation,
    note: note || null,
  });

  refreshFindings(ctx.basePath, review.id);
  return { success: `Linked source to "${finding.title}"` };
}

export async function removeFindingSource(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  const deleted = await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(reviewFindingSources)
      .where(
        and(
          eq(reviewFindingSources.id, sourceId),
          eq(reviewFindingSources.tenantId, ctx.tenant.id),
          eq(reviewFindingSources.reviewId, review.id),
        ),
      )
      .returning({ id: reviewFindingSources.id, findingId: reviewFindingSources.findingId });
    if (!row) return null;
    await flagFindingNeedsReview(tx, {
      tenantId: ctx.tenant.id,
      reviewId: review.id,
      findingId: row.findingId,
      reason: "A cited evidence source was removed — confirm or replace this citation.",
    });
    return row;
  });
  if (!deleted) return { message: "Source link not found." };

  refreshFindings(ctx.basePath, review.id);
  return { success: "Removed source link (finding flagged for impact review)" };
}

async function syncFindingSourceSnapshots(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  tenantId: string,
  reviewId: string,
  findingId: string,
) {
  const sources = await tx
    .select()
    .from(reviewFindingSources)
    .where(
      and(
        eq(reviewFindingSources.tenantId, tenantId),
        eq(reviewFindingSources.reviewId, reviewId),
        eq(reviewFindingSources.findingId, findingId),
      ),
    );
  for (const src of sources) {
    if (src.extractionValueId) {
      const [ev] = await tx
        .select()
        .from(reviewExtractionValues)
        .where(
          and(
            eq(reviewExtractionValues.id, src.extractionValueId),
            eq(reviewExtractionValues.tenantId, tenantId),
            eq(reviewExtractionValues.reviewId, reviewId),
          ),
        );
      if (ev) {
        await tx
          .update(reviewFindingSources)
          .set({
            citedRevision: ev.revision,
            citedValueSnapshot: snapshotExtractionValue(ev),
            pdfVersionId: ev.pdfVersionId,
            sourceLocation: ev.sourceLocation,
          })
          .where(eq(reviewFindingSources.id, src.id));
      }
    } else if (src.outcomeId) {
      const [out] = await tx
        .select()
        .from(reviewOutcomes)
        .where(and(eq(reviewOutcomes.id, src.outcomeId), eq(reviewOutcomes.reviewId, reviewId)));
      if (out) {
        await tx
          .update(reviewFindingSources)
          .set({
            citedRevision: out.revision,
            citedValueSnapshot: snapshotOutcome(out),
          })
          .where(eq(reviewFindingSources.id, src.id));
      }
    }
  }
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function validateFindingSourcesForImpactClear(
  tx: DbTx,
  tenantId: string,
  review: { id: string; extractionVerificationMode: "single" | "second_reviewer" | "dual_independent" },
  findingId: string,
): Promise<string | null> {
  const sources = await tx
    .select()
    .from(reviewFindingSources)
    .where(
      and(
        eq(reviewFindingSources.tenantId, tenantId),
        eq(reviewFindingSources.reviewId, review.id),
        eq(reviewFindingSources.findingId, findingId),
      ),
    );
  if (sources.length === 0) {
    return "Link at least one eligible evidence source before confirming this finding.";
  }

  const [allStudies, allEv, allOutcomes, allObs] = await Promise.all([
    tx
      .select({
        id: reviewStudies.id,
        pool: reviewStudies.pool,
        finalDecision: reviewStudies.finalDecision,
        paperCode: reviewStudies.paperCode,
      })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.tenantId, tenantId), eq(reviewStudies.reviewId, review.id))),
    tx
      .select()
      .from(reviewExtractionValues)
      .where(and(eq(reviewExtractionValues.tenantId, tenantId), eq(reviewExtractionValues.reviewId, review.id))),
    tx.select().from(reviewOutcomes).where(eq(reviewOutcomes.reviewId, review.id)),
    tx
      .select({
        id: reviewObservations.id,
        studyId: reviewObservations.studyId,
        fieldId: reviewObservations.fieldId,
        reviewerId: reviewObservations.reviewerId,
        isPilot: reviewObservations.isPilot,
        reconciledAt: reviewObservations.reconciledAt,
      })
      .from(reviewObservations)
      .where(eq(reviewObservations.reviewId, review.id)),
  ]);

  const studyMap = new Map(allStudies.map((s) => [s.id, s]));
  const evMap = new Map(allEv.map((v) => [v.id, v]));
  const outMap = new Map(allOutcomes.map((o) => [o.id, o]));
  const obsById = new Map(allObs.map((o) => [o.id, o]));
  const obsByStudyField = new Map<string, { reviewerId: string; isPilot: boolean; reconciledAt: Date | null }[]>();
  for (const o of allObs) {
    if (!o.fieldId) continue;
    const k = `${o.studyId}:${o.fieldId}`;
    const list = obsByStudyField.get(k) ?? [];
    list.push(o);
    obsByStudyField.set(k, list);
  }

  for (const src of sources) {
    if (isOrphanedMeasurementCitation(src)) {
      return "Cannot confirm finding while it references a deleted measurement or extraction value. Unlink the deleted citation and link replacement evidence first.";
    }
    const st = studyMap.get(src.studyId);
    if (!st || st.pool !== "formal" || st.finalDecision !== "included") {
      return `Cannot confirm finding while it cites non-included study${st ? ` ${st.paperCode}` : ""}. Unlink the obsolete citation first.`;
    }
    if (src.extractionValueId) {
      const ev = evMap.get(src.extractionValueId);
      if (!ev) {
        return `Cannot confirm finding while it references a removed extraction value (${st.paperCode}). Unlink the obsolete citation first.`;
      }
      if (ev.supersededAt) {
        return `Cannot confirm finding while it still cites superseded value (${st.paperCode}). Unlink the obsolete citation and link the replacement condition-specific outcome(s) first.`;
      }
      const elig = evaluateExtractionEvidenceEligibility(review.extractionVerificationMode, st, ev, {
        hasReconciledPair: isDualObservationPairReconciled(obsByStudyField.get(`${ev.studyId}:${ev.fieldId}`) ?? []),
      });
      if (!elig.eligible) {
        return `Cannot confirm finding while it cites ineligible evidence (${st.paperCode}): ${elig.reason}`;
      }
    } else if (src.outcomeId) {
      const out = outMap.get(src.outcomeId);
      if (!out) {
        return `Cannot confirm finding while it references a removed measurement (${st.paperCode}). Unlink the obsolete citation first.`;
      }
      const srcObs = out.sourceObservationId ? obsById.get(out.sourceObservationId) : null;
      const elig = isOutcomeEligibleForFinalEvidence(st, out, srcObs);
      if (!elig.eligible) {
        return `Cannot confirm finding while it cites ineligible evidence (${st.paperCode} · ${out.metric}): ${elig.reason}`;
      }
    }
  }
  return null;
}

export async function updateFinding(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const statement = String(formData.get("statement") ?? "").trim();
  const conditionsNote = String(formData.get("conditionsNote") ?? "").trim();
  const qualityConcernsNote = String(formData.get("qualityConcernsNote") ?? "").trim();
  const confidenceLevel = String(formData.get("confidenceLevel") ?? "").trim();
  const confidenceRationale = String(formData.get("confidenceRationale") ?? "").trim();
  const markImpactReviewed = formData.get("markImpactReviewed") === "1";
  const impactReviewNote = String(formData.get("impactReviewNote") ?? "").trim().slice(0, 500);

  if (title.length < 3 || title.length > 200) return { message: "Title must be 3–200 characters." };
  if (statement.length < 5 || statement.length > 4000) return { message: "Statement must be 5–4,000 characters." };

  const updated = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(reviewFindings)
      .where(
        and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)),
      );
    if (!existing) return { ok: false as const, err: "Finding not found." };
    if (markImpactReviewed) {
      const err = await validateFindingSourcesForImpactClear(tx, ctx.tenant.id, review, existing.id);
      if (err) return { ok: false as const, err };
    }
    const now = new Date();
    await tx
      .update(reviewFindings)
      .set({
        title,
        statement,
        conditionsNote: conditionsNote || null,
        qualityConcernsNote: qualityConcernsNote || null,
        confidenceLevel: confidenceLevel || null,
        confidenceRationale: confidenceRationale || null,
        revision: existing.revision + 1,
        updatedAt: now,
        ...(markImpactReviewed
          ? {
              impactStatus: "current" as const,
              impactReviewedById: ctx.user.id,
              impactReviewedAt: now,
              impactReviewNote: impactReviewNote || "Revised after upstream change",
            }
          : {}),
      })
      .where(eq(reviewFindings.id, existing.id));

    if (markImpactReviewed) {
      await syncFindingSourceSnapshots(tx, ctx.tenant.id, review.id, existing.id);
    }

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: markImpactReviewed
          ? `revised and cleared impact review for finding "${title}"`
          : `updated finding "${title}"`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true as const, existing };
  });

  if (!updated.ok) return { message: updated.err };
  refreshFindings(ctx.basePath, review.id);
  return { success: markImpactReviewed ? `Revised and confirmed "${title}"` : `Updated finding "${title}"` };
}

/**
 * Confirms ONLY the specified finding after an upstream change.
 * Intentionally leaves any other finding citing the same amended value untouched
 * in `needs_review` status until reviewed independently.
 */
export async function confirmFindingImpact(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();
  const note = String(formData.get("impactReviewNote") ?? "").trim().slice(0, 500);

  const confirmed = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: reviewFindings.id, title: reviewFindings.title })
      .from(reviewFindings)
      .where(
        and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)),
      );
    if (!existing) return { ok: false as const, err: "Finding not found." };
    const err = await validateFindingSourcesForImpactClear(tx, ctx.tenant.id, review, existing.id);
    if (err) return { ok: false as const, err };

    const now = new Date();
    await tx
      .update(reviewFindings)
      .set({
        impactStatus: "current",
        impactReviewedById: ctx.user.id,
        impactReviewedAt: now,
        impactReviewNote: note || "Confirmed still holds after upstream change",
        updatedAt: now,
      })
      .where(eq(reviewFindings.id, existing.id));

    await syncFindingSourceSnapshots(tx, ctx.tenant.id, review.id, existing.id);

    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `confirmed finding "${existing.title}" after impact review`,
        entityType: "review",
        entityId: review.id,
        groupId: review.groupId,
      },
      tx,
    );
    return { ok: true as const, existing };
  });

  if (!confirmed.ok) return { message: confirmed.err };
  refreshFindings(ctx.basePath, review.id);
  return { success: `Confirmed "${confirmed.existing.title}" — impact review cleared for this finding` };
}

export async function confirmAnswerImpact(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const questionId = String(formData.get("questionId") ?? "").trim();

  const [updated] = await db
    .update(reviewAnswers)
    .set({
      impactStatus: "current",
      impactReviewedById: ctx.user.id,
      impactReviewedAt: new Date(),
    })
    .where(and(eq(reviewAnswers.reviewId, review.id), eq(reviewAnswers.questionId, questionId)))
    .returning({ id: reviewAnswers.id });
  if (!updated) return { message: "Overall RQ answer not found." };

  await logActivity({
    tenantId: ctx.tenant.id,
    actorId: ctx.user.id,
    action: "confirmed overall RQ answer after impact review",
    entityType: "review",
    entityId: review.id,
    groupId: review.groupId,
  });

  refreshFindings(ctx.basePath, review.id);
  return { success: "Confirmed overall RQ answer" };
}

export async function deleteFinding(formData: FormData): Promise<FormState> {
  const { ctx, access } = await loadReview(formData);
  const { review } = access;
  const findingId = String(formData.get("findingId") ?? "").trim();

  const [deleted] = await db
    .delete(reviewFindings)
    .where(
      and(eq(reviewFindings.id, findingId), eq(reviewFindings.tenantId, ctx.tenant.id), eq(reviewFindings.reviewId, review.id)),
    )
    .returning({ title: reviewFindings.title });
  if (!deleted) return { message: "Finding not found." };

  // Keep field import reference valid (used for type inference)
  void reviewExtractionFields;
  refreshFindings(ctx.basePath, review.id);
  return { success: `Removed finding "${deleted.title}"` };
}
