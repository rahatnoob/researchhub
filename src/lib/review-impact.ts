// =============================================================
// UPSTREAM-TO-SYNTHESIS IMPACT PROPAGATION (Release 6)
// Server-only helper that flags affected structured findings
// and parent RQ answers whenever cited extraction values,
// outcomes, quality judgments, or study eligibility change.
// =============================================================

import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { reviewAnswers, reviewExtractionValues, reviewFindings, reviewFindingSources } from "@/db/schema";

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db;

export async function flagImpactedFindingsForExtractionValue(
  tx: DbTx,
  {
    tenantId,
    reviewId,
    extractionValueId,
    reason,
  }: {
    tenantId: string;
    reviewId: string;
    extractionValueId: string;
    reason: string;
  },
): Promise<{ flaggedFindingIds: string[]; flaggedQuestionIds: string[] }> {
  const sources = await tx
    .select({ findingId: reviewFindingSources.findingId })
    .from(reviewFindingSources)
    .where(
      and(
        eq(reviewFindingSources.tenantId, tenantId),
        eq(reviewFindingSources.reviewId, reviewId),
        eq(reviewFindingSources.extractionValueId, extractionValueId),
      ),
    );

  const findingIds = [...new Set(sources.map((s) => s.findingId))];
  if (findingIds.length === 0) return { flaggedFindingIds: [], flaggedQuestionIds: [] };

  const now = new Date();
  const updated = await tx
    .update(reviewFindings)
    .set({
      impactStatus: "needs_review",
      impactReason: reason.slice(0, 500),
      impactFlaggedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(reviewFindings.tenantId, tenantId),
        eq(reviewFindings.reviewId, reviewId),
        inArray(reviewFindings.id, findingIds),
      ),
    )
    .returning({ id: reviewFindings.id, questionId: reviewFindings.questionId });

  const questionIds = [...new Set(updated.map((f) => f.questionId))];
  if (questionIds.length > 0) {
    await tx
      .update(reviewAnswers)
      .set({
        impactStatus: "needs_review",
        impactReason: reason.slice(0, 500),
        impactFlaggedAt: now,
      })
      .where(and(eq(reviewAnswers.reviewId, reviewId), inArray(reviewAnswers.questionId, questionIds)));
  }

  return {
    flaggedFindingIds: updated.map((f) => f.id),
    flaggedQuestionIds: questionIds,
  };
}

export async function flagImpactedFindingsForOutcome(
  tx: DbTx,
  {
    tenantId,
    reviewId,
    outcomeId,
    reason,
  }: {
    tenantId: string;
    reviewId: string;
    outcomeId: string;
    reason: string;
  },
): Promise<{ flaggedFindingIds: string[]; flaggedQuestionIds: string[] }> {
  const sources = await tx
    .select({ findingId: reviewFindingSources.findingId })
    .from(reviewFindingSources)
    .where(
      and(
        eq(reviewFindingSources.tenantId, tenantId),
        eq(reviewFindingSources.reviewId, reviewId),
        eq(reviewFindingSources.outcomeId, outcomeId),
      ),
    );

  const findingIds = [...new Set(sources.map((s) => s.findingId))];
  if (findingIds.length === 0) return { flaggedFindingIds: [], flaggedQuestionIds: [] };

  const now = new Date();
  const updated = await tx
    .update(reviewFindings)
    .set({
      impactStatus: "needs_review",
      impactReason: reason.slice(0, 500),
      impactFlaggedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(reviewFindings.tenantId, tenantId),
        eq(reviewFindings.reviewId, reviewId),
        inArray(reviewFindings.id, findingIds),
      ),
    )
    .returning({ id: reviewFindings.id, questionId: reviewFindings.questionId });

  const questionIds = [...new Set(updated.map((f) => f.questionId))];
  if (questionIds.length > 0) {
    await tx
      .update(reviewAnswers)
      .set({
        impactStatus: "needs_review",
        impactReason: reason.slice(0, 500),
        impactFlaggedAt: now,
      })
      .where(and(eq(reviewAnswers.reviewId, reviewId), inArray(reviewAnswers.questionId, questionIds)));
  }

  return {
    flaggedFindingIds: updated.map((f) => f.id),
    flaggedQuestionIds: questionIds,
  };
}

export async function flagImpactedFindingsForStudy(
  tx: DbTx,
  {
    tenantId,
    reviewId,
    studyId,
    reason,
  }: {
    tenantId: string;
    reviewId: string;
    studyId: string;
    reason: string;
  },
): Promise<{ flaggedFindingIds: string[]; flaggedQuestionIds: string[] }> {
  const [sources, answers] = await Promise.all([
    tx
      .select({ findingId: reviewFindingSources.findingId })
      .from(reviewFindingSources)
      .where(
        and(
          eq(reviewFindingSources.tenantId, tenantId),
          eq(reviewFindingSources.reviewId, reviewId),
          eq(reviewFindingSources.studyId, studyId),
        ),
      ),
    tx
      .select({ id: reviewAnswers.id, questionId: reviewAnswers.questionId, studyIds: reviewAnswers.studyIds })
      .from(reviewAnswers)
      .where(eq(reviewAnswers.reviewId, reviewId)),
  ]);

  const now = new Date();
  const findingIds = [...new Set(sources.map((s) => s.findingId))];
  let flaggedFindingIds: string[] = [];
  const questionIdSet = new Set<string>();

  if (findingIds.length > 0) {
    const updated = await tx
      .update(reviewFindings)
      .set({
        impactStatus: "needs_review",
        impactReason: reason.slice(0, 500),
        impactFlaggedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(reviewFindings.tenantId, tenantId),
          eq(reviewFindings.reviewId, reviewId),
          inArray(reviewFindings.id, findingIds),
        ),
      )
      .returning({ id: reviewFindings.id, questionId: reviewFindings.questionId });
    flaggedFindingIds = updated.map((f) => f.id);
    for (const f of updated) questionIdSet.add(f.questionId);
  }

  for (const ans of answers) {
    if (ans.studyIds.includes(studyId)) {
      questionIdSet.add(ans.questionId);
    }
  }

  const flaggedQuestionIds = [...questionIdSet];
  if (flaggedQuestionIds.length > 0) {
    await tx
      .update(reviewAnswers)
      .set({
        impactStatus: "needs_review",
        impactReason: reason.slice(0, 500),
        impactFlaggedAt: now,
      })
      .where(and(eq(reviewAnswers.reviewId, reviewId), inArray(reviewAnswers.questionId, flaggedQuestionIds)));
  }

  return { flaggedFindingIds, flaggedQuestionIds };
}

export async function flagImpactedFindingsForExtractionField(
  tx: DbTx,
  {
    tenantId,
    reviewId,
    fieldId,
    reason,
  }: {
    tenantId: string;
    reviewId: string;
    fieldId: string;
    reason: string;
  },
): Promise<{ flaggedFindingIds: string[]; flaggedQuestionIds: string[] }> {
  const evRows = await tx
    .select({ id: reviewExtractionValues.id })
    .from(reviewExtractionValues)
    .where(
      and(
        eq(reviewExtractionValues.tenantId, tenantId),
        eq(reviewExtractionValues.reviewId, reviewId),
        eq(reviewExtractionValues.fieldId, fieldId),
      ),
    );
  const evIds = evRows.map((r) => r.id);
  if (evIds.length === 0) return { flaggedFindingIds: [], flaggedQuestionIds: [] };

  const sources = await tx
    .select({ findingId: reviewFindingSources.findingId })
    .from(reviewFindingSources)
    .where(
      and(
        eq(reviewFindingSources.tenantId, tenantId),
        eq(reviewFindingSources.reviewId, reviewId),
        inArray(reviewFindingSources.extractionValueId, evIds),
      ),
    );
  const findingIds = [...new Set(sources.map((s) => s.findingId))];
  if (findingIds.length === 0) return { flaggedFindingIds: [], flaggedQuestionIds: [] };

  const now = new Date();
  const updated = await tx
    .update(reviewFindings)
    .set({
      impactStatus: "needs_review",
      impactReason: reason.slice(0, 500),
      impactFlaggedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(reviewFindings.tenantId, tenantId),
        eq(reviewFindings.reviewId, reviewId),
        inArray(reviewFindings.id, findingIds),
      ),
    )
    .returning({ id: reviewFindings.id, questionId: reviewFindings.questionId });

  const questionIds = [...new Set(updated.map((f) => f.questionId))];
  if (questionIds.length > 0) {
    await tx
      .update(reviewAnswers)
      .set({
        impactStatus: "needs_review",
        impactReason: reason.slice(0, 500),
        impactFlaggedAt: now,
      })
      .where(and(eq(reviewAnswers.reviewId, reviewId), inArray(reviewAnswers.questionId, questionIds)));
  }

  return { flaggedFindingIds: updated.map((f) => f.id), flaggedQuestionIds: questionIds };
}

export async function flagFindingNeedsReview(
  tx: DbTx,
  {
    tenantId,
    reviewId,
    findingId,
    reason,
  }: {
    tenantId: string;
    reviewId: string;
    findingId: string;
    reason: string;
  },
): Promise<void> {
  const now = new Date();
  const [updated] = await tx
    .update(reviewFindings)
    .set({
      impactStatus: "needs_review",
      impactReason: reason.slice(0, 500),
      impactFlaggedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(reviewFindings.tenantId, tenantId),
        eq(reviewFindings.reviewId, reviewId),
        eq(reviewFindings.id, findingId),
      ),
    )
    .returning({ questionId: reviewFindings.questionId });
  if (updated) {
    await tx
      .update(reviewAnswers)
      .set({
        impactStatus: "needs_review",
        impactReason: reason.slice(0, 500),
        impactFlaggedAt: now,
      })
      .where(and(eq(reviewAnswers.reviewId, reviewId), eq(reviewAnswers.questionId, updated.questionId)));
  }
}

/**
 * Automatically reopens RQ answers previously concluded as "no_eligible_studies"
 * or "insufficient_evidence" when formally included studies are newly mapped to
 * those research questions.
 */
export async function reopenInsufficientAnswersForQuestions(
  tx: DbTx,
  {
    reviewId,
    questionIds,
    reason,
  }: {
    reviewId: string;
    questionIds: readonly string[];
    reason: string;
  },
): Promise<string[]> {
  const uniqueIds = [...new Set(questionIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const now = new Date();
  const updated = await tx
    .update(reviewAnswers)
    .set({
      impactStatus: "needs_review",
      impactReason: reason.slice(0, 500),
      impactFlaggedAt: now,
    })
    .where(
      and(
        eq(reviewAnswers.reviewId, reviewId),
        inArray(reviewAnswers.questionId, uniqueIds),
        inArray(reviewAnswers.conclusionStatus, ["no_eligible_studies", "insufficient_evidence"]),
      ),
    )
    .returning({ questionId: reviewAnswers.questionId });
  return updated.map((r) => r.questionId);
}
