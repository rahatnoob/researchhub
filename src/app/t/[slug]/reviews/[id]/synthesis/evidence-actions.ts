"use server";
import { and, eq, inArray, max } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import {
  ANSWER_CONCLUSION_STATUSES,
  QUALITY_JUDGMENTS,
  type AnswerConclusionStatus,
  reviewObservations,
  reviewQualityCriteria,
  reviewExtractionFields,
  reviewQuestions,
  reviewStudies,
  reviewOutcomes,
  reviewAnswers,
} from "@/db/schema";
import { requireReviewAccess } from "@/lib/review-access";
import { logActivity } from "@/lib/activity";
import { flagImpactedFindingsForOutcome } from "@/lib/review-impact";
import { rubrics } from "./methods";

export async function saveEvidence(fd: FormData) {
  const {
    ctx,
    access: { review },
  } = await requireReviewAccess(fd);
  const get = (name: string) => String(fd.get(name) ?? "").trim();
  const reviewId = review.id;
  const op = get("op");
  const studyId = get("studyId");
  const revision = Number(get("revision"));
  const result = await db.transaction(async (tx) => {
    if (op === "rubric") {
      const key = get("rubric");
      if (!Object.hasOwn(rubrics, key)) return "Select a rubric.";
      const [last] = await tx
        .select({ position: max(reviewQualityCriteria.position) })
        .from(reviewQualityCriteria)
        .where(eq(reviewQualityCriteria.reviewId, reviewId));
      const index = Object.keys(rubrics).indexOf(key) + 1;
      await tx
        .insert(reviewQualityCriteria)
        .values(
          rubrics[key as keyof typeof rubrics].map((domain, i) => ({
            reviewId,
            tenantId: ctx.tenant.id,
            position: (last.position ?? -1) + 1 + i,
            code: `D${index}.${i + 1}`,
            question: `${key} · ${domain} — adequately addressed?`,
            guidance: "Record the evidence and justify your judgment. Consult the full instrument before reporting.",
          })),
        )
        .onConflictDoNothing();
    } else if (op === "answer") {
      const questionId = get("questionId");
      const [rq] = await tx
        .select()
        .from(reviewQuestions)
        .where(and(eq(reviewQuestions.reviewId, reviewId), eq(reviewQuestions.id, questionId)));
      if (!rq) return "Choose a valid research question.";
      const rawConclusion = get("conclusionStatus") || "answered_with_evidence";
      if (!(ANSWER_CONCLUSION_STATUSES as readonly string[]).includes(rawConclusion)) {
        return "Choose a valid conclusion status.";
      }
      const conclusionStatus = rawConclusion as AnswerConclusionStatus;
      const submittedStudyIds = [...new Set(fd.getAll("studyIds").map(String).filter(Boolean))];
      let finalStudyIds: string[] = [];
      let finalCertainty = "";
      const answer = get("answer");
      const rationale = get("rationale");

      if (!answer || answer.length > 5000 || !rationale || rationale.length > 2000) {
        return "Enter an answer summary and rationale.";
      }

      if (conclusionStatus === "answered_with_evidence") {
        if (!submittedStudyIds.length) return "Choose at least one supporting included study.";
        const sources = await tx
          .select({ id: reviewStudies.id, rqIds: reviewStudies.rqIds })
          .from(reviewStudies)
          .where(
            and(
              eq(reviewStudies.reviewId, reviewId),
              eq(reviewStudies.tenantId, ctx.tenant.id),
              eq(reviewStudies.pool, "formal"),
              eq(reviewStudies.finalDecision, "included"),
              inArray(reviewStudies.id, submittedStudyIds),
            ),
          );
        if (sources.length !== submittedStudyIds.length || sources.some((s) => !s.rqIds.includes(questionId))) {
          return "Select included studies mapped to this question.";
        }
        const certainty = get("certainty");
        if (!/^(GRADE|CERQual) · (High|Moderate|Low|Very low)$/.test(certainty)) {
          return "Select a GRADE or CERQual certainty rating.";
        }
        finalStudyIds = submittedStudyIds;
        finalCertainty = certainty;
      } else if (conclusionStatus === "insufficient_evidence") {
        if (submittedStudyIds.length > 0) {
          const sources = await tx
            .select({ id: reviewStudies.id, rqIds: reviewStudies.rqIds })
            .from(reviewStudies)
            .where(
              and(
                eq(reviewStudies.reviewId, reviewId),
                eq(reviewStudies.tenantId, ctx.tenant.id),
                eq(reviewStudies.pool, "formal"),
                eq(reviewStudies.finalDecision, "included"),
                inArray(reviewStudies.id, submittedStudyIds),
              ),
            );
          if (sources.length !== submittedStudyIds.length || sources.some((s) => !s.rqIds.includes(questionId))) {
            return "Select included studies mapped to this question (or leave unchecked for insufficient evidence).";
          }
          finalStudyIds = submittedStudyIds;
        }
        finalCertainty = "";
      } else {
        // no_eligible_studies — explicitly zero supporting studies and no GRADE/CERQual rating
        finalStudyIds = [];
        finalCertainty = "";
      }

      const row = {
        reviewId,
        questionId,
        answer,
        conclusionStatus,
        certainty: finalCertainty,
        rationale,
        studyIds: finalStudyIds,
        impactStatus: "current" as const,
        impactReason: null,
        impactReviewedById: ctx.user.id,
        impactReviewedAt: new Date(),
      };
      const saved = revision
        ? await tx
            .update(reviewAnswers)
            .set({ ...row, revision: revision + 1 })
            .where(
              and(
                eq(reviewAnswers.questionId, questionId),
                eq(reviewAnswers.reviewId, reviewId),
                eq(reviewAnswers.revision, revision),
              ),
            )
            .returning()
        : await tx.insert(reviewAnswers).values(row).onConflictDoNothing().returning();
      if (!saved.length) return "This answer changed. Reload and compare before saving.";
    } else {
      const [study] = await tx
        .select()
        .from(reviewStudies)
        .where(
          and(
            eq(reviewStudies.id, studyId),
            eq(reviewStudies.reviewId, reviewId),
            eq(reviewStudies.tenantId, ctx.tenant.id),
          ),
        );
      if (!study) return "Study unavailable.";
      if (study.pool === "formal" && !review.protocolLockedAt) return "Lock the protocol before formal extraction.";
      const value = get("value");
      if (op === "outcome" || op === "remove") {
        const where = and(
          eq(reviewOutcomes.id, get("id")),
          eq(reviewOutcomes.studyId, studyId),
          eq(reviewOutcomes.reviewId, reviewId),
          eq(reviewOutcomes.revision, revision),
        );
        const row = {
          studyId,
          reviewId,
          value,
          metric: get("metric"),
          unit: get("unit"),
          conditionNote: get("conditionNote"),
          quote: get("quote"),
          page: get("page"),
        };
        if (
          op === "outcome" &&
          (!row.metric ||
            !value ||
            row.metric.length > 150 ||
            row.value.length > 500 ||
            row.unit.length > 100 ||
            row.conditionNote.length > 500 ||
            row.page.length > 40 ||
            row.quote.length > 4000)
        )
          return "Check the measurement and source fields.";
        if (op === "remove") {
          const [target] = await tx
            .select({ id: reviewOutcomes.id, metric: reviewOutcomes.metric })
            .from(reviewOutcomes)
            .where(where);
          if (!target) return "This measurement changed. Reload and compare before saving.";
          await flagImpactedFindingsForOutcome(tx, {
            tenantId: ctx.tenant.id,
            reviewId,
            outcomeId: target.id,
            reason: `${study.paperCode} outcome "${target.metric}" was removed`,
          });
        }
        const saved =
          op === "remove"
            ? await tx.delete(reviewOutcomes).where(where).returning()
            : get("id")
              ? await tx
                  .update(reviewOutcomes)
                  .set({ ...row, revision: revision + 1 })
                  .where(where)
                  .returning()
              : await tx.insert(reviewOutcomes).values(row).returning();
        if (!saved.length) return "This measurement changed. Reload and compare before saving.";
        if (op !== "remove" && get("id")) {
          await flagImpactedFindingsForOutcome(tx, {
            tenantId: ctx.tenant.id,
            reviewId,
            outcomeId: saved[0].id,
            reason: `${study.paperCode} outcome "${saved[0].metric}" amended (rev ${saved[0].revision})`,
          });
        }
      } else if (op === "quality" || op === "extraction") {
        const key = get("item");
        const table = op === "quality" ? reviewQualityCriteria : reviewExtractionFields;
        const [valid] = await tx
          .select({ id: table.id })
          .from(table)
          .where(and(eq(table.id, key), eq(table.reviewId, reviewId), eq(table.tenantId, ctx.tenant.id)));
        const note = get("note");
        if (
          !valid ||
          !value ||
          value.length > 4000 ||
          note.length > 1000 ||
          (op === "quality" && !QUALITY_JUDGMENTS.some((q) => q === value))
        )
          return "Check the selected item and observation.";
        const rows = await tx
          .select()
          .from(reviewObservations)
          .where(
            and(
              eq(reviewObservations.studyId, studyId),
              eq(op === "quality" ? reviewObservations.criterionId : reviewObservations.fieldId, key),
            ),
          );
        if (rows.length >= 2 || rows.some((r) => r.reviewerId === ctx.user.id))
          return "This independent response is already recorded.";
        await tx
          .insert(reviewObservations)
          .values({
            reviewId,
            studyId,
            reviewerId: ctx.user.id,
            value,
            note,
            ...(op === "quality" ? { criterionId: key } : { fieldId: key }),
          });
      } else return "Unknown action.";
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `updated review evidence (${op})`,
        entityType: "review",
        entityId: reviewId,
        groupId: review.groupId,
      },
      tx,
    );
  });
  if (result) return { message: result };
  revalidatePath(`${ctx.basePath}/reviews/${reviewId}`, "layout");
  return { success: op === "remove" ? "Measurement removed" : "Evidence saved" };
}
