// =============================================================
// SHARED SERVER FINAL-EXPORT READINESS EVALUATOR (Release 7)
// Single source of truth used by /reporting, /manuscript,
// createEvidencePackage, and direct GET /export?purpose=final.
// =============================================================

import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  reviewAnswers,
  reviewCriteria,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewFindingSources,
  reviewObjectives,
  reviewObservations,
  reviewOutcomes,
  reviewProtocolChanges,
  reviewProtocolImports,
  reviewQuestions,
  reviewScreeningEscalations,
  reviewScreeningVotes,
  reviewSearches,
  reviewStudies,
  type LiteratureReview,
} from "@/db/schema";
import {
  evaluateExtractionEvidenceEligibility,
  isDualFieldSupersededByConditionOutcomes,
  isDualObservationPairReconciled,
  isOrphanedMeasurementCitation,
  isOutcomeEligibleForFinalEvidence,
} from "@/lib/extraction-verification";
import { computePrismaCounts, screeningConflict } from "@/lib/prisma";
import { summarizeProtocolImport } from "@/lib/protocol-import";
import { evaluateProtocolReadiness } from "@/lib/protocol-readiness";
import {
  buildPrismaDiscrepancySignature,
  evaluateComprehensiveFinalExportReadiness,
  reconcilePrismaCounts,
} from "@/lib/reporting";

export async function loadReviewFinalExportReadiness(tenantId: string, review: LiteratureReview) {
  const [
    objectives,
    questions,
    criteria,
    protocolImports,
    extFields,
    searches,
    protocolChanges,
    studies,
    votes,
    openEscalations,
    findings,
    findingSources,
    extractionValues,
    observations,
    outcomes,
    answers,
  ] = await Promise.all([
    db.select({ id: reviewObjectives.id }).from(reviewObjectives).where(eq(reviewObjectives.reviewId, review.id)),
    db
      .select({ id: reviewQuestions.id, code: reviewQuestions.code, evidencePlan: reviewQuestions.evidencePlan })
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, review.id)),
    db
      .select({
        id: reviewCriteria.id,
        kind: reviewCriteria.kind,
        code: reviewCriteria.code,
        description: reviewCriteria.description,
      })
      .from(reviewCriteria)
      .where(eq(reviewCriteria.reviewId, review.id)),
    db
      .select({ status: reviewProtocolImports.status, items: reviewProtocolImports.items })
      .from(reviewProtocolImports)
      .where(and(eq(reviewProtocolImports.tenantId, tenantId), eq(reviewProtocolImports.reviewId, review.id))),
    db
      .select({ id: reviewExtractionFields.id })
      .from(reviewExtractionFields)
      .where(and(eq(reviewExtractionFields.tenantId, tenantId), eq(reviewExtractionFields.reviewId, review.id))),
    db
      .select({
        phase: reviewSearches.phase,
        sourceType: reviewSearches.sourceType,
        automationRemoved: reviewSearches.automationRemoved,
        otherRemoved: reviewSearches.otherRemoved,
        recordsRetrieved: reviewSearches.recordsRetrieved,
        duplicatesRemoved: reviewSearches.duplicatesRemoved,
      })
      .from(reviewSearches)
      .where(and(eq(reviewSearches.tenantId, tenantId), eq(reviewSearches.reviewId, review.id))),
    db
      .select({ id: reviewProtocolChanges.id })
      .from(reviewProtocolChanges)
      .where(eq(reviewProtocolChanges.reviewId, review.id)),
    db
      .select({
        id: reviewStudies.id,
        reportGroup: reviewStudies.reportGroup,
        pool: reviewStudies.pool,
        discoveryMethod: reviewStudies.discoveryMethod,
        screeningStage: reviewStudies.screeningStage,
        finalDecision: reviewStudies.finalDecision,
        fullTextStatus: reviewStudies.fullTextStatus,
        exclusionCriterionId: reviewStudies.exclusionCriterionId,
        exclusionReason: reviewStudies.exclusionReason,
      })
      .from(reviewStudies)
      .where(and(eq(reviewStudies.tenantId, tenantId), eq(reviewStudies.reviewId, review.id))),
    db
      .select({
        studyId: reviewScreeningVotes.studyId,
        reviewerId: reviewScreeningVotes.reviewerId,
        stage: reviewScreeningVotes.stage,
        vote: reviewScreeningVotes.vote,
        criterionId: reviewScreeningVotes.criterionId,
        reason: reviewScreeningVotes.reason,
      })
      .from(reviewScreeningVotes)
      .where(and(eq(reviewScreeningVotes.tenantId, tenantId), eq(reviewScreeningVotes.reviewId, review.id))),
    db
      .select({ id: reviewScreeningEscalations.id })
      .from(reviewScreeningEscalations)
      .where(
        and(
          eq(reviewScreeningEscalations.tenantId, tenantId),
          eq(reviewScreeningEscalations.reviewId, review.id),
          eq(reviewScreeningEscalations.status, "open"),
        ),
      ),
    db
      .select({ id: reviewFindings.id, impactStatus: reviewFindings.impactStatus })
      .from(reviewFindings)
      .where(and(eq(reviewFindings.tenantId, tenantId), eq(reviewFindings.reviewId, review.id))),
    db
      .select({
        findingId: reviewFindingSources.findingId,
        extractionValueId: reviewFindingSources.extractionValueId,
        outcomeId: reviewFindingSources.outcomeId,
        citedRevision: reviewFindingSources.citedRevision,
        citedValueSnapshot: reviewFindingSources.citedValueSnapshot,
      })
      .from(reviewFindingSources)
      .where(and(eq(reviewFindingSources.tenantId, tenantId), eq(reviewFindingSources.reviewId, review.id))),
    db
      .select({
        id: reviewExtractionValues.id,
        studyId: reviewExtractionValues.studyId,
        fieldId: reviewExtractionValues.fieldId,
        status: reviewExtractionValues.status,
        isPilot: reviewExtractionValues.isPilot,
        verificationStatus: reviewExtractionValues.verificationStatus,
        supersededAt: reviewExtractionValues.supersededAt,
      })
      .from(reviewExtractionValues)
      .where(and(eq(reviewExtractionValues.tenantId, tenantId), eq(reviewExtractionValues.reviewId, review.id))),
    db
      .select({
        id: reviewObservations.id,
        studyId: reviewObservations.studyId,
        fieldId: reviewObservations.fieldId,
        reviewerId: reviewObservations.reviewerId,
        isPilot: reviewObservations.isPilot,
        reconciledAt: reviewObservations.reconciledAt,
        reconciliationDisposition: reviewObservations.reconciliationDisposition,
      })
      .from(reviewObservations)
      .where(eq(reviewObservations.reviewId, review.id)),
    db
      .select({
        id: reviewOutcomes.id,
        studyId: reviewOutcomes.studyId,
        sourceObservationId: reviewOutcomes.sourceObservationId,
        replacesExtractionValueId: reviewOutcomes.replacesExtractionValueId,
      })
      .from(reviewOutcomes)
      .where(eq(reviewOutcomes.reviewId, review.id)),
    db
      .select({ id: reviewAnswers.id, impactStatus: reviewAnswers.impactStatus })
      .from(reviewAnswers)
      .where(eq(reviewAnswers.reviewId, review.id)),
  ]);

  const unverifiedCriticalImportCount = protocolImports
    .filter((d) => d.status !== "applied")
    .reduce((sum, d) => sum + summarizeProtocolImport(d.items).criticalPending, 0);

  const protocolReadiness = evaluateProtocolReadiness({
    topic: review.topic,
    objective: review.objective,
    objectivesCount: objectives.length,
    questions,
    inclusionCount: criteria.filter((c) => c.kind === "inclusion").length,
    exclusionCount: criteria.filter((c) => c.kind === "exclusion").length,
    searchStrategyNotes: review.searchStrategyNotes,
    plannedDatabases: review.plannedDatabases,
    screeningMode: review.screeningMode,
    qualityPlan: review.qualityPlan,
    qualityJustification: review.qualityJustification,
    synthesisPlan: review.synthesisPlan,
    synthesisRationale: review.synthesisRationale,
    extractionFieldsCount: extFields.length,
    searchesCount: searches.length,
    topicApprovedAt: review.topicApprovedAt,
    registryName: review.registryName,
    registryId: review.registryId,
    registryUrl: review.registryUrl,
    unverifiedCriticalImportCount,
  });

  const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
  const prismaCounts = computePrismaCounts(searches, studies, criteriaById);
  const formalSearches = searches.filter((s) => s.phase === "formal");
  const prismaReconciliation = reconcilePrismaCounts(prismaCounts, formalSearches);

  // Count dual-blind conflicts on still-pending formal studies
  const votesByStudy = new Map<string, typeof votes>();
  for (const v of votes) {
    const arr = votesByStudy.get(v.studyId) ?? [];
    arr.push(v);
    votesByStudy.set(v.studyId, arr);
  }
  let screeningConflictCount = 0;
  if (review.screeningMode === "dual_blind") {
    for (const s of studies) {
      if (s.pool !== "formal" || s.finalDecision !== "pending") continue;
      if (s.screeningStage === "full_text" && s.fullTextStatus === "not_retrieved") continue;
      const stageVotes = (votesByStudy.get(s.id) ?? []).filter((v) => v.stage === s.screeningStage);
      if (screeningConflict(stageVotes, s.screeningStage)) {
        screeningConflictCount += 1;
      }
    }
  }

  const unresolvedImpactFindings = findings.filter((f) => f.impactStatus === "needs_review").length;
  const unresolvedImpactAnswers = answers.filter((a) => a.impactStatus === "needs_review").length;
  const pendingScreeningCount = prismaCounts.pendingTACount + prismaCounts.pendingFTCount;

  const sourcedFindingIds = new Set(
    findingSources.filter((s) => !isOrphanedMeasurementCitation(s)).map((s) => s.findingId),
  );
  const findingsWithoutSourcesCount = findings.filter((f) => !sourcedFindingIds.has(f.id)).length;

  const studyMap = new Map(studies.map((s) => [s.id, s]));
  const includedStudiesList = studies.filter((s) => s.pool === "formal" && s.finalDecision === "included");
  const obsById = new Map(observations.map((o) => [o.id, o]));
  const outcomeById = new Map(outcomes.map((o) => [o.id, o]));
  const obsByStudyField = new Map<
    string,
    { id: string; reviewerId: string; isPilot: boolean; reconciledAt: Date | null; reconciliationDisposition: string | null }[]
  >();
  for (const o of observations) {
    if (!o.fieldId) continue;
    const key = `${o.studyId}:${o.fieldId}`;
    const list = obsByStudyField.get(key) ?? [];
    list.push(o);
    obsByStudyField.set(key, list);
  }
  const hasReconciledDualPair = (studyId: string, fieldId: string) =>
    isDualObservationPairReconciled(obsByStudyField.get(`${studyId}:${fieldId}`) ?? []);
  const isSupersededByDualOutcomes = (studyId: string, fieldId: string) =>
    review.extractionVerificationMode === "dual_independent" &&
    isDualFieldSupersededByConditionOutcomes(obsByStudyField.get(`${studyId}:${fieldId}`) ?? []);

  let pilotExtractionCount = 0;
  let unverifiedExtractionCount = 0;
  const pilotEvKeys = new Set<string>();
  const pilotObsKeys = new Set<string>();
  const evById = new Map(extractionValues.map((ev) => [ev.id, ev]));
  for (const ev of extractionValues) {
    const st = studyMap.get(ev.studyId);
    if (!st || st.pool !== "formal" || st.finalDecision !== "included" || ev.status === "empty") continue;
    if (Boolean(ev.supersededAt) || isSupersededByDualOutcomes(ev.studyId, ev.fieldId)) continue;
    if (ev.isPilot) {
      pilotExtractionCount += 1;
      pilotEvKeys.add(`${ev.studyId}:${ev.fieldId}`);
      continue;
    }
    const elig = evaluateExtractionEvidenceEligibility(
      review.extractionVerificationMode,
      st,
      ev,
      { hasReconciledPair: hasReconciledDualPair(ev.studyId, ev.fieldId) },
    );
    if (!elig.eligible) {
      unverifiedExtractionCount += 1;
    }
  }
  // Mode-independent check: pilot observations (and outcomes derived from them)
  // MUST block final export even after switching to single or second_reviewer mode.
  for (const st of includedStudiesList) {
    for (const [k, list] of obsByStudyField.entries()) {
      if (!k.startsWith(`${st.id}:`) || list.length === 0) continue;
      if (list.some((o) => o.isPilot)) {
        if (!pilotEvKeys.has(k)) {
          pilotExtractionCount += 1;
          pilotObsKeys.add(k);
        }
      } else if (review.extractionVerificationMode === "dual_independent") {
        const fieldId = k.slice(st.id.length + 1);
        const alreadyCovered = extractionValues.some(
          (ev) => ev.studyId === st.id && ev.fieldId === fieldId && ev.status !== "empty",
        );
        if (!alreadyCovered && !isDualObservationPairReconciled(list)) {
          unverifiedExtractionCount += 1;
        }
      }
    }
  }
  for (const out of outcomes) {
    const st = studyMap.get(out.studyId);
    if (!st || st.pool !== "formal" || st.finalDecision !== "included") continue;
    if (!out.sourceObservationId) continue;
    const srcObs = obsById.get(out.sourceObservationId);
    if (!srcObs) {
      unverifiedExtractionCount += 1;
      continue;
    }
    if (srcObs.isPilot) {
      const k = srcObs.fieldId ? `${out.studyId}:${srcObs.fieldId}` : `obs:${srcObs.id}`;
      if (!pilotEvKeys.has(k) && !pilotObsKeys.has(k)) {
        pilotExtractionCount += 1;
        pilotObsKeys.add(k);
      }
    }
  }
  // Catch any finding source explicitly referencing an ineligible extraction value, outcome, or orphaned measurement
  const findingImpactById = new Map(findings.map((f) => [f.id, f.impactStatus]));
  let ineligibleCitedCount = 0;
  for (const src of findingSources) {
    if (isOrphanedMeasurementCitation(src)) {
      if (findingImpactById.get(src.findingId) !== "needs_review") {
        ineligibleCitedCount += 1;
      }
      continue;
    }
    if (src.extractionValueId) {
      const ev = evById.get(src.extractionValueId);
      if (!ev) continue;
      const st = studyMap.get(ev.studyId);
      if (!st) continue;
      if (
        (Boolean(ev.supersededAt) || isSupersededByDualOutcomes(ev.studyId, ev.fieldId)) &&
        findingImpactById.get(src.findingId) === "needs_review"
      ) {
        continue;
      }
      const elig = evaluateExtractionEvidenceEligibility(
        review.extractionVerificationMode,
        st,
        ev,
        { hasReconciledPair: hasReconciledDualPair(ev.studyId, ev.fieldId) },
      );
      if (!elig.eligible) ineligibleCitedCount += 1;
    } else if (src.outcomeId) {
      const out = outcomeById.get(src.outcomeId);
      if (!out) continue;
      const st = studyMap.get(out.studyId);
      if (!st) continue;
      const srcObs = out.sourceObservationId ? obsById.get(out.sourceObservationId) : null;
      if (!isOutcomeEligibleForFinalEvidence(st, out, srcObs).eligible) {
        ineligibleCitedCount += 1;
      }
    }
  }
  if (ineligibleCitedCount > 0 && unverifiedExtractionCount === 0 && pilotExtractionCount === 0) {
    unverifiedExtractionCount = ineligibleCitedCount;
  }

  const prismaDiscrepancySignature = buildPrismaDiscrepancySignature(prismaReconciliation.discrepancies);
  const readiness = evaluateComprehensiveFinalExportReadiness({
    protocolLockedAt: review.protocolLockedAt,
    protocolMissingRequiredLabels: protocolReadiness.missingRequired.map((c) => c.label),
    pendingScreeningCount,
    screeningConflictCount,
    openEscalationsCount: openEscalations.length,
    unresolvedImpactFindings,
    unresolvedImpactAnswers,
    findingsWithoutSourcesCount,
    pilotExtractionCount,
    unverifiedExtractionCount,
    prismaDiscrepanciesCount: prismaReconciliation.discrepancies.length,
    prismaDiscrepancySummary: prismaReconciliation.discrepancies.map((d) => d.label).join(", "),
    prismaDiscrepancySignature,
    prismaExceptionNote: review.prismaExceptionNote,
    prismaExceptionSignature: review.prismaExceptionSignature,
    includedStudiesCount: includedStudiesList.length,
  });

  return {
    readiness,
    protocolReadiness,
    protocolAmendmentsCount: protocolChanges.length,
    prismaCounts,
    prismaReconciliation,
    prismaDiscrepancySignature,
    counts: {
      totalStudies: studies.length,
      formalStudies: studies.filter((s) => s.pool === "formal").length,
      includedStudies: studies.filter((s) => s.pool === "formal" && s.finalDecision === "included").length,
      excludedTA: prismaCounts.dbExcludedTA + prismaCounts.otherExcludedTA,
      excludedFT: prismaCounts.dbExcludedFT + prismaCounts.otherExcludedFT,
      findings: findings.length,
      answers: answers.length,
      questions: questions.length,
      inclusionCriteria: criteria.filter((c) => c.kind === "inclusion").length,
      exclusionCriteria: criteria.filter((c) => c.kind === "exclusion").length,
      formalSearches: formalSearches.length,
      extractionFields: extFields.length,
      pendingScreeningCount,
      screeningConflictCount,
      openEscalationsCount: openEscalations.length,
      unresolvedImpactFindings,
      unresolvedImpactAnswers,
    },
  };
}
