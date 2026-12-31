// =============================================================
// REQUEST-CACHED SLR PIPELINE PROGRESS LOADER
// Shares one parallel query batch across ReviewLayout (sidebar),
// Overview Dashboard, Searches confirmation, and Reporting.
// =============================================================

import "server-only";

import { cache } from "react";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  literatureReviews,
  reviewAnswers,
  reviewChecklists,
  reviewCriteria,
  reviewDecisions,
  reviewDirections,
  reviewEvidencePackages,
  reviewExternalManuscripts,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewFindingSources,
  reviewGaps,
  reviewImportBatches,
  reviewObjectives,
  reviewObservations,
  reviewOutcomes,
  reviewProtocolChanges,
  reviewProtocolImports,
  reviewQualityAssessments,
  reviewQualityCriteria,
  reviewQuestions,
  reviewScreeningEscalations,
  reviewScreeningVotes,
  reviewSearches,
  reviewStudies,
  reviewTaxonomyNodes,
  submissions,
  users,
} from "@/db/schema";
import { sha256 } from "@/lib/crypto";
import { parsePlannedDatabases } from "@/lib/dedup";
import {
  evaluateExtractionEvidenceEligibility,
  isDualFieldSupersededByConditionOutcomes,
  isDualObservationPairReconciled,
  isOrphanedMeasurementCitation,
  isOutcomeEligibleForFinalEvidence,
  isQualityCriterionApplicable,
} from "@/lib/extraction-verification";
import { computePrismaCounts, screeningConflict } from "@/lib/prisma";
import { summarizeProtocolImport } from "@/lib/protocol-import";
import { evaluateLegacyProtocolUpgrade, evaluateProtocolReadiness } from "@/lib/protocol-readiness";
import {
  buildPrismaDiscrepancySignature,
  evaluateComprehensiveFinalExportReadiness,
  reconcilePrismaCounts,
} from "@/lib/reporting";
import {
  buildReportingEvidencePayload,
  buildSearchesConfirmationPayload,
  evaluateReviewPipelineProgress,
  isInitialProtocolLockChange,
  type ReviewPipelineSummary,
} from "@/lib/review-progress";
import { resolveReviewFeatures } from "@/lib/review-templates";

export type LoadedReviewPipeline = {
  summary: ReviewPipelineSummary;
  liveSearchesSignature: string;
  liveReportingSignature: string;
  searchBalance: {
    dbIdentificationBalanced: boolean;
    dbRecordsIdentified: number;
    dbRemovedPreScreening: number;
    expectedDbScreened: number;
    dbRecordsScreened: number;
    detail: string;
  };
  amendmentReviewedByName: string | null;
  searchesConfirmedByName: string | null;
  reportingConfirmedByName: string | null;
  screeningQueue: {
    totalFormal: number;
    decidedFormal: number;
    conflicts: number;
    openEscalations: number;
    assignedToUser: number;
    pendingForUser: number;
    nextUnvotedUrl: string;
    nextAssignedUrl: string;
    missingFullTextCount: number;
  };
  extraCounts: {
    draftImportBatches: number;
    unresolvedImpactCount: number;
    pendingVerificationCount: number;
    evidencePackagesCount: number;
    externalManuscriptsCount: number;
    finalExportBlockersCount: number;
    finalExportCanExport: boolean;
  };
  linkedSubmission: {
    id: string;
    title: string;
    status: (typeof submissions.$inferSelect)["status"];
    latestDecision: {
      round: number;
      decision: (typeof reviewDecisions.$inferSelect)["decision"];
    } | null;
  } | null;
};

export const loadReviewPipelineProgress = cache(
  async (tenantId: string, reviewId: string, userId?: string): Promise<LoadedReviewPipeline | null> => {
    const [review] = await db
      .select()
      .from(literatureReviews)
      .where(and(eq(literatureReviews.tenantId, tenantId), eq(literatureReviews.id, reviewId)));
    if (!review) return null;

    const [
      objectives,
      questions,
      criteria,
      protocolImports,
      protocolChanges,
      directions,
      checklists,
      gaps,
      extFields,
      searches,
      draftBatches,
      studies,
      votes,
      openEscalations,
      extValues,
      observations,
      outcomes,
      qCriteria,
      qAssessments,
      findings,
      findingSources,
      answers,
      taxonomyNodes,
      evidencePackages,
      externalManuscripts,
      linkedSubmissionRows,
      latestDecisionRows,
      searchesConfirmerRows,
      amendmentReviewerRows,
      reportingConfirmerRows,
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
        .select({
          id: reviewProtocolChanges.id,
          section: reviewProtocolChanges.section,
          whatChanged: reviewProtocolChanges.whatChanged,
          createdAt: reviewProtocolChanges.createdAt,
        })
        .from(reviewProtocolChanges)
        .where(eq(reviewProtocolChanges.reviewId, review.id))
        .orderBy(desc(reviewProtocolChanges.createdAt), desc(reviewProtocolChanges.id)),
      db
        .select({ id: reviewDirections.id })
        .from(reviewDirections)
        .where(and(eq(reviewDirections.tenantId, tenantId), eq(reviewDirections.reviewId, review.id))),
      db
        .select({ done: reviewChecklists.done })
        .from(reviewChecklists)
        .where(eq(reviewChecklists.reviewId, review.id)),
      db
        .select({ id: reviewGaps.id })
        .from(reviewGaps)
        .where(and(eq(reviewGaps.tenantId, tenantId), eq(reviewGaps.reviewId, review.id))),
      db
        .select({ id: reviewExtractionFields.id })
        .from(reviewExtractionFields)
        .where(and(eq(reviewExtractionFields.tenantId, tenantId), eq(reviewExtractionFields.reviewId, review.id))),
      db
        .select({
          id: reviewSearches.id,
          phase: reviewSearches.phase,
          databaseName: reviewSearches.databaseName,
          queryString: reviewSearches.queryString,
          filtersNote: reviewSearches.filtersNote,
          platform: reviewSearches.platform,
          coverageFrom: reviewSearches.coverageFrom,
          coverageTo: reviewSearches.coverageTo,
          sourceType: reviewSearches.sourceType,
          searchedAt: reviewSearches.searchedAt,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
          automationRemoved: reviewSearches.automationRemoved,
          otherRemoved: reviewSearches.otherRemoved,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, tenantId), eq(reviewSearches.reviewId, review.id))),
      db
        .select({ id: reviewImportBatches.id })
        .from(reviewImportBatches)
        .where(
          and(
            eq(reviewImportBatches.tenantId, tenantId),
            eq(reviewImportBatches.reviewId, review.id),
            eq(reviewImportBatches.status, "draft"),
          ),
        ),
      db
        .select({
          id: reviewStudies.id,
          reportGroup: reviewStudies.reportGroup,
          pool: reviewStudies.pool,
          discoveryMethod: reviewStudies.discoveryMethod,
          screeningStage: reviewStudies.screeningStage,
          finalDecision: reviewStudies.finalDecision,
          fullTextStatus: reviewStudies.fullTextStatus,
          pdfFileName: reviewStudies.pdfFileName,
          assignedReviewerId: reviewStudies.assignedReviewerId,
          studyDesign: reviewStudies.studyDesign,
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
        .select({
          id: reviewExtractionValues.id,
          studyId: reviewExtractionValues.studyId,
          fieldId: reviewExtractionValues.fieldId,
          status: reviewExtractionValues.status,
          value: reviewExtractionValues.value,
          unit: reviewExtractionValues.unit,
          conditionNote: reviewExtractionValues.conditionNote,
          sourceLocation: reviewExtractionValues.sourceLocation,
          isPilot: reviewExtractionValues.isPilot,
          verificationStatus: reviewExtractionValues.verificationStatus,
          supersededAt: reviewExtractionValues.supersededAt,
          revision: reviewExtractionValues.revision,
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
          metric: reviewOutcomes.metric,
          value: reviewOutcomes.value,
          unit: reviewOutcomes.unit,
          conditionNote: reviewOutcomes.conditionNote,
          quote: reviewOutcomes.quote,
          page: reviewOutcomes.page,
          revision: reviewOutcomes.revision,
          sourceObservationId: reviewOutcomes.sourceObservationId,
          replacesExtractionValueId: reviewOutcomes.replacesExtractionValueId,
        })
        .from(reviewOutcomes)
        .where(eq(reviewOutcomes.reviewId, review.id)),
      db
        .select({ id: reviewQualityCriteria.id, applicableDesigns: reviewQualityCriteria.applicableDesigns })
        .from(reviewQualityCriteria)
        .where(and(eq(reviewQualityCriteria.tenantId, tenantId), eq(reviewQualityCriteria.reviewId, review.id))),
      db
        .select({
          studyId: reviewQualityAssessments.studyId,
          criterionId: reviewQualityAssessments.criterionId,
          judgment: reviewQualityAssessments.judgment,
          note: reviewQualityAssessments.note,
          evidenceLocation: reviewQualityAssessments.evidenceLocation,
        })
        .from(reviewQualityAssessments)
        .where(and(eq(reviewQualityAssessments.tenantId, tenantId), eq(reviewQualityAssessments.reviewId, review.id))),
      db
        .select({
          id: reviewFindings.id,
          questionId: reviewFindings.questionId,
          title: reviewFindings.title,
          statement: reviewFindings.statement,
          conditionsNote: reviewFindings.conditionsNote,
          qualityConcernsNote: reviewFindings.qualityConcernsNote,
          confidenceLevel: reviewFindings.confidenceLevel,
          confidenceRationale: reviewFindings.confidenceRationale,
          impactStatus: reviewFindings.impactStatus,
          revision: reviewFindings.revision,
        })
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
          id: reviewAnswers.id,
          questionId: reviewAnswers.questionId,
          answer: reviewAnswers.answer,
          rationale: reviewAnswers.rationale,
          studyIds: reviewAnswers.studyIds,
          conclusionStatus: reviewAnswers.conclusionStatus,
          certainty: reviewAnswers.certainty,
          impactStatus: reviewAnswers.impactStatus,
          revision: reviewAnswers.revision,
        })
        .from(reviewAnswers)
        .where(eq(reviewAnswers.reviewId, review.id)),
      db
        .select({ id: reviewTaxonomyNodes.id })
        .from(reviewTaxonomyNodes)
        .where(and(eq(reviewTaxonomyNodes.tenantId, tenantId), eq(reviewTaxonomyNodes.reviewId, review.id))),
      db
        .select({ id: reviewEvidencePackages.id, kind: reviewEvidencePackages.kind })
        .from(reviewEvidencePackages)
        .where(and(eq(reviewEvidencePackages.tenantId, tenantId), eq(reviewEvidencePackages.reviewId, review.id))),
      db
        .select({ id: reviewExternalManuscripts.id })
        .from(reviewExternalManuscripts)
        .where(and(eq(reviewExternalManuscripts.tenantId, tenantId), eq(reviewExternalManuscripts.reviewId, review.id))),
      review.submissionId
        ? db
            .select({ id: submissions.id, title: submissions.title, status: submissions.status })
            .from(submissions)
            .where(and(eq(submissions.id, review.submissionId), eq(submissions.tenantId, tenantId)))
        : Promise.resolve([]),
      review.submissionId
        ? db
            .select({ round: reviewDecisions.round, decision: reviewDecisions.decision })
            .from(reviewDecisions)
            .where(eq(reviewDecisions.submissionId, review.submissionId))
            .orderBy(desc(reviewDecisions.round))
            .limit(1)
        : Promise.resolve([]),
      review.searchesConfirmedById
        ? db.select({ name: users.name }).from(users).where(eq(users.id, review.searchesConfirmedById))
        : Promise.resolve([]),
      review.amendmentReviewedById
        ? db.select({ name: users.name }).from(users).where(eq(users.id, review.amendmentReviewedById))
        : Promise.resolve([]),
      review.reportingConfirmedById
        ? db.select({ name: users.name }).from(users).where(eq(users.id, review.reportingConfirmedById))
        : Promise.resolve([]),
    ]);

    const features = resolveReviewFeatures(review.enabledFeatures);
    const isLocked = Boolean(review.protocolLockedAt);
    const activeImport = protocolImports.find((d) => d.status !== "applied");
    const unverifiedCriticalImportCount = protocolImports
      .filter((d) => d.status !== "applied")
      .reduce((sum, d) => sum + summarizeProtocolImport(d.items).criticalPending, 0);

    const readinessInput = {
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
    };
    const protocolReadiness = evaluateProtocolReadiness(readinessInput);
    const legacyUpgradeMissingCount = isLocked
      ? evaluateLegacyProtocolUpgrade(readinessInput).missingItems.length
      : 0;

    // Ignore the initial protocol lock log entry so locking itself doesn't trigger an amendment warning.
    const latestAmendmentRow =
      protocolChanges.find((c) => !isInitialProtocolLockChange(c)) ?? null;
    const latestAmendment = latestAmendmentRow
      ? {
          id: latestAmendmentRow.id,
          section: latestAmendmentRow.section,
          createdAtIso: latestAmendmentRow.createdAt.toISOString(),
        }
      : null;

    // Searches metrics & signature
    const formalSearches = searches.filter((s) => s.phase === "formal");
    const pilotSearchesCount = searches.length - formalSearches.length;
    const totalRetrievedFormal = formalSearches.reduce((sum, s) => sum + Math.max(0, s.recordsRetrieved), 0);
    const plannedDbNames = parsePlannedDatabases(review.plannedDatabases);
    const formalDbSet = new Set(formalSearches.map((s) => s.databaseName.trim().toLowerCase()));
    const plannedDbCompleted = plannedDbNames.filter((name) => formalDbSet.has(name.trim().toLowerCase())).length;

    const liveSearchesSignature = sha256(
      buildSearchesConfirmationPayload({
        plannedDatabases: review.plannedDatabases,
        formalSearches,
        draftImportBatchesCount: draftBatches.length,
      }),
    );

    // Screening metrics & per-user queue
    const formalStudies = studies.filter((s) => s.pool === "formal");
    const includedStudiesList = formalStudies.filter((s) => s.finalDecision === "included");
    const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
    const prismaCounts = computePrismaCounts(searches, studies, criteriaById);
    const prismaReconciliation = reconcilePrismaCounts(prismaCounts, formalSearches);
    const prismaDiscrepancySignature = buildPrismaDiscrepancySignature(prismaReconciliation.discrepancies);
    const dbIdentificationCheck = prismaReconciliation.checks.find(
      (c) => c.key === "db_identification_balance",
    );
    const dbRemovedPreScreening =
      prismaCounts.dbDuplicatesRemoved + prismaCounts.automationRemoved + prismaCounts.otherRemoved;
    const expectedDbScreened = Math.max(0, totalRetrievedFormal - dbRemovedPreScreening);
    const dbIdentificationBalanced = dbIdentificationCheck?.passed ?? true;
    const searchBalance = {
      dbIdentificationBalanced,
      dbRecordsIdentified: totalRetrievedFormal,
      dbRemovedPreScreening,
      expectedDbScreened,
      dbRecordsScreened: prismaCounts.dbRecordsScreened,
      detail: dbIdentificationCheck?.detail ?? "",
    };

    const votesByStudy = new Map<string, typeof votes>();
    for (const v of votes) {
      const arr = votesByStudy.get(v.studyId) ?? [];
      arr.push(v);
      votesByStudy.set(v.studyId, arr);
    }
    let screeningConflictCount = 0;
    let decidedScreeningCount = 0;
    let assignedToUser = 0;
    let pendingForUser = 0;
    let nextUnvotedUrl = "";
    let nextAssignedUrl = "";
    for (const s of formalStudies) {
      if (s.finalDecision !== "pending" || (s.screeningStage === "full_text" && s.fullTextStatus === "not_retrieved")) {
        decidedScreeningCount += 1;
        continue;
      }
      const stageVotes = (votesByStudy.get(s.id) ?? []).filter((v) => v.stage === s.screeningStage);
      if (review.screeningMode === "dual_blind" && screeningConflict(stageVotes, s.screeningStage)) {
        screeningConflictCount += 1;
        continue;
      }
      if (userId && stageVotes.some((v) => v.reviewerId === userId)) continue;
      const url = `/screening?view=${s.screeningStage === "title_abstract" ? "ta" : "ft"}&unvoted=1`;
      pendingForUser += 1;
      nextUnvotedUrl ||= url;
      if (userId && s.assignedReviewerId === userId) {
        assignedToUser += 1;
        nextAssignedUrl ||= `${url}&assigned=1`;
      }
    }
    const pendingScreeningCount = prismaCounts.pendingTACount + prismaCounts.pendingFTCount;
    const missingFullTextCount = formalStudies.filter(
      (p) => p.finalDecision === "pending" && p.screeningStage === "full_text" && p.fullTextStatus !== "not_retrieved" && !p.pdfFileName,
    ).length;

    // Extraction & verification coverage
    const studyMap = new Map(studies.map((s) => [s.id, s]));
    const includedStudyIds = new Set(includedStudiesList.map((s) => s.id));
    const extFieldIds = new Set(extFields.map((f) => f.id));
    const obsById = new Map(observations.map((o) => [o.id, o]));
    const outcomeById = new Map(outcomes.map((o) => [o.id, o]));
    const evById = new Map(extValues.map((ev) => [ev.id, ev]));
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
    const coveredCells = new Set<string>();
    let activeExtractionCount = 0;
    let activeExtractionRevisionSum = 0;
    const activeExtractionDigestParts: string[] = [];

    for (const ev of extValues) {
      const st = studyMap.get(ev.studyId);
      if (!st || st.pool !== "formal" || st.finalDecision !== "included" || ev.status === "empty") continue;
      if (Boolean(ev.supersededAt) || isSupersededByDualOutcomes(ev.studyId, ev.fieldId)) continue;
      activeExtractionCount += 1;
      activeExtractionRevisionSum += ev.revision;
      activeExtractionDigestParts.push(
        `${ev.id}:${ev.studyId}:${ev.fieldId}:${ev.status}:${ev.revision}:${ev.isPilot ? 1 : 0}:${ev.verificationStatus}:${ev.value ?? ""}:${ev.unit ?? ""}:${ev.conditionNote ?? ""}:${ev.sourceLocation ?? ""}`,
      );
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
      } else if (extFieldIds.has(ev.fieldId)) {
        coveredCells.add(`${ev.studyId}:${ev.fieldId}`);
      }
    }

    for (const st of includedStudiesList) {
      for (const [k, list] of obsByStudyField.entries()) {
        if (!k.startsWith(`${st.id}:`) || list.length === 0) continue;
        const fieldId = k.slice(st.id.length + 1);
        if (list.some((o) => o.isPilot)) {
          if (!pilotEvKeys.has(k)) {
            pilotExtractionCount += 1;
            pilotObsKeys.add(k);
          }
        } else if (isDualObservationPairReconciled(list) && extFieldIds.has(fieldId)) {
          coveredCells.add(k);
        } else if (review.extractionVerificationMode === "dual_independent") {
          const alreadyCovered = extValues.some(
            (ev) => ev.studyId === st.id && ev.fieldId === fieldId && ev.status !== "empty",
          );
          if (!alreadyCovered) {
            unverifiedExtractionCount += 1;
          }
        }
      }
    }

    for (const out of outcomes) {
      const st = studyMap.get(out.studyId);
      if (!st || st.pool !== "formal" || st.finalDecision !== "included") continue;
      if (out.replacesExtractionValueId) {
        const replaced = evById.get(out.replacesExtractionValueId);
        if (replaced && extFieldIds.has(replaced.fieldId)) {
          const srcObs = out.sourceObservationId ? obsById.get(out.sourceObservationId) : null;
          if (isOutcomeEligibleForFinalEvidence(st, out, srcObs).eligible) {
            coveredCells.add(`${out.studyId}:${replaced.fieldId}`);
          }
        }
      }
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

    const pendingVerificationCount =
      review.extractionVerificationMode === "second_reviewer"
        ? extValues.filter(
            (v) =>
              includedStudyIds.has(v.studyId) &&
              !v.supersededAt &&
              v.status !== "empty" &&
              v.verificationStatus !== "verified",
          ).length
        : 0;

    // Findings & source checks
    const sourcedFindingIds = new Set(
      findingSources.filter((s) => !isOrphanedMeasurementCitation(s)).map((s) => s.findingId),
    );
    const findingsWithoutSourcesCount = findings.filter((f) => !sourcedFindingIds.has(f.id)).length;
    const findingImpactById = new Map(findings.map((f) => [f.id, f.impactStatus]));
    let ineligibleCitedCount = 0;
    for (const src of findingSources) {
      if (isOrphanedMeasurementCitation(src)) {
        if (findingImpactById.get(src.findingId) !== "needs_review") ineligibleCitedCount += 1;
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

    const unresolvedImpactFindings = findings.filter((f) => f.impactStatus === "needs_review").length;
    const unresolvedImpactAnswers = answers.filter((a) => a.impactStatus === "needs_review").length;

    // Quality appraisal coverage (applicable study x criterion pairs)
    let qualityApplicableCells = 0;
    let qualityAssessedCells = 0;
    const assessedKeySet = new Set(qAssessments.map((a) => `${a.studyId}:${a.criterionId}`));
    if (includedStudiesList.length > 0 && qCriteria.length > 0) {
      for (const st of includedStudiesList) {
        for (const c of qCriteria) {
          if (!isQualityCriterionApplicable(c.applicableDesigns, st.studyDesign)) continue;
          qualityApplicableCells += 1;
          if (assessedKeySet.has(`${st.id}:${c.id}`)) {
            qualityAssessedCells += 1;
          }
        }
      }
    }

    // Concluded RQs (supports answered_with_evidence, insufficient_evidence, no_eligible_studies)
    const concludedRqIds = new Set<string>();
    for (const a of answers) {
      if (a.impactStatus === "current") {
        concludedRqIds.add(a.questionId);
      }
    }
    if (includedStudiesList.length > 0) {
      for (const f of findings) {
        if (f.impactStatus === "current" && sourcedFindingIds.has(f.id)) {
          concludedRqIds.add(f.questionId);
        }
      }
    }

    // Final export readiness & reporting evidence fingerprint
    const finalExportReadiness = evaluateComprehensiveFinalExportReadiness({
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

    const findingSourcesByFinding = new Map<string, string[]>();
    for (const src of findingSources) {
      const list = findingSourcesByFinding.get(src.findingId) ?? [];
      list.push(
        `${src.extractionValueId ?? ""}:${src.outcomeId ?? ""}:${src.citedRevision ?? ""}:${src.citedValueSnapshot ?? ""}`,
      );
      findingSourcesByFinding.set(src.findingId, list);
    }
    const qaDigest = [...qAssessments]
      .filter((a) => includedStudyIds.has(a.studyId))
      .map(
        (a) =>
          `${a.studyId}:${a.criterionId}:${a.judgment}:${a.note ?? ""}:${a.evidenceLocation ?? ""}`,
      )
      .sort((a, b) => a.localeCompare(b))
      .join("|");
    const findingsDigest = [...findings]
      .map((f) => {
        const sources = [...(findingSourcesByFinding.get(f.id) ?? [])]
          .sort((a, b) => a.localeCompare(b))
          .join(",");
        return `${f.id}:${f.questionId}:${f.revision}:${f.impactStatus}:${f.title}:${f.statement}:${f.conditionsNote ?? ""}:${f.qualityConcernsNote ?? ""}:${f.confidenceLevel ?? ""}:${f.confidenceRationale ?? ""}:${sources}`;
      })
      .sort((a, b) => a.localeCompare(b))
      .join("|");
    const answersDigest = [...answers]
      .map((a) => {
        const studyIds = [...(a.studyIds ?? [])].sort((x, y) => x.localeCompare(y)).join(",");
        return `${a.id}:${a.questionId}:${a.conclusionStatus}:${a.certainty}:${a.revision}:${a.impactStatus}:${a.answer}:${a.rationale}:${studyIds}`;
      })
      .sort((a, b) => a.localeCompare(b))
      .join("|");

    const activeExtractionDigest = activeExtractionDigestParts
      .sort((a, b) => a.localeCompare(b))
      .join("|");
    const outcomesDigest = outcomes
      .filter((out) => {
        const st = studyMap.get(out.studyId);
        if (!st || st.pool !== "formal" || st.finalDecision !== "included") return false;
        const srcObs = out.sourceObservationId ? obsById.get(out.sourceObservationId) : null;
        return isOutcomeEligibleForFinalEvidence(st, out, srcObs).eligible;
      })
      .map(
        (out) =>
          `${out.id}:${out.studyId}:${out.revision}:${out.metric}:${out.value}:${out.unit}:${out.conditionNote}:${out.quote}:${out.page}:${out.sourceObservationId ?? ""}:${out.replacesExtractionValueId ?? ""}`,
      )
      .sort((a, b) => a.localeCompare(b))
      .join("|");

    const liveReportingSignature = sha256(
      buildReportingEvidencePayload({
        protocolLockedAtIso: review.protocolLockedAt ? review.protocolLockedAt.toISOString() : null,
        latestAmendmentId: latestAmendment?.id ?? null,
        formalSearches,
        prismaCounts,
        includedStudyIds: includedStudiesList.map((s) => s.id),
        activeExtractionCount,
        activeExtractionRevisionSum,
        activeExtractionDigest,
        outcomesDigest,
        qualityAssessmentCount: qAssessments.filter((a) => includedStudyIds.has(a.studyId)).length,
        qualityAssessmentDigest: qaDigest,
        findingsDigest,
        answersDigest,
        prismaExceptionSignature: review.prismaExceptionSignature ?? "",
      }),
    );

    const inAppManuscriptHasContent = Object.values(review.manuscriptDraft ?? {}).some(
      (v) => typeof v === "string" && v.trim().length > 0,
    );

    const summary = evaluateReviewPipelineProgress({
      features,
      startingPoint: review.startingPoint,
      protocolLockedAt: review.protocolLockedAt,
      protocolReadiness,
      legacyUpgradeMissingCount,
      hasActiveProtocolImport: Boolean(activeImport),
      latestAmendment,
      amendmentReviewedChangeId: review.amendmentReviewedChangeId,

      directionsCount: directions.length,
      topicChecklistDone: checklists.filter((c) => c.done).length,
      topicChecklistTotal: checklists.length,
      gapsCount: gaps.length,
      externalManuscriptsCount: externalManuscripts.length,
      inAppManuscriptHasContent,

      plannedDbTotal: plannedDbNames.length,
      plannedDbCompleted,
      formalSearchesCount: formalSearches.length,
      pilotSearchesCount,
      totalRetrievedFormal,
      dbIdentificationBalanced,
      expectedDbScreened,
      dbRecordsScreened: prismaCounts.dbRecordsScreened,
      dbRemovedPreScreening,
      draftImportBatchesCount: draftBatches.length,
      searchesConfirmedAt: review.searchesConfirmedAt,
      searchesConfirmedSignature: review.searchesConfirmedSignature,
      liveSearchesSignature,

      formalStudiesCount: formalStudies.length,
      decidedScreeningCount,
      pendingScreeningCount,
      includedStudiesCount: includedStudiesList.length,
      screeningConflictCount,
      openEscalationsCount: openEscalations.length,

      extractionFieldsCount: extFields.length,
      extractionCoveredCells: coveredCells.size,
      extractionExpectedCells: includedStudiesList.length * extFields.length,
      pilotExtractionCount,
      unverifiedExtractionCount,

      questionsCount: questions.length,
      concludedRqsCount: concludedRqIds.size,
      qualityCriteriaCount: qCriteria.length,
      qualityApplicableCells,
      qualityAssessedCells,
      findingsCount: findings.length,
      findingsWithoutSourcesCount,
      unresolvedImpactFindings,
      unresolvedImpactAnswers,
      taxonomyNodesCount: taxonomyNodes.length,

      finalExportReadiness,
      evidencePackagesCount: evidencePackages.length,
      finalEvidencePackagesCount: evidencePackages.filter((p) => p.kind === "final").length,
      reportingConfirmedAt: review.reportingConfirmedAt,
      reportingConfirmedSignature: review.reportingConfirmedSignature,
      liveReportingSignature,
    });

    return {
      summary,
      liveSearchesSignature,
      liveReportingSignature,
      searchBalance,
      searchesConfirmedByName: searchesConfirmerRows[0]?.name ?? null,
      amendmentReviewedByName: amendmentReviewerRows[0]?.name ?? null,
      reportingConfirmedByName: reportingConfirmerRows[0]?.name ?? null,
      screeningQueue: {
        totalFormal: formalStudies.length,
        decidedFormal: decidedScreeningCount,
        conflicts: screeningConflictCount,
        openEscalations: openEscalations.length,
        assignedToUser,
        pendingForUser,
        nextUnvotedUrl,
        nextAssignedUrl,
        missingFullTextCount,
      },
      extraCounts: {
        draftImportBatches: draftBatches.length,
        unresolvedImpactCount: unresolvedImpactFindings + unresolvedImpactAnswers,
        pendingVerificationCount,
        evidencePackagesCount: evidencePackages.length,
        externalManuscriptsCount: externalManuscripts.length,
        finalExportBlockersCount: finalExportReadiness.blockers.length,
        finalExportCanExport: finalExportReadiness.canExportFinal,
      },
      linkedSubmission: linkedSubmissionRows[0]
        ? {
            ...linkedSubmissionRows[0],
            latestDecision: latestDecisionRows[0] ?? null,
          }
        : null,
    };
  },
);
