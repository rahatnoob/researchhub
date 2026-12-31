import assert from "node:assert/strict";
import test from "node:test";
import { evaluateProtocolReadiness } from "@/lib/protocol-readiness";
import { evaluateComprehensiveFinalExportReadiness } from "@/lib/reporting";
import {
  buildReportingEvidencePayload,
  buildSearchesConfirmationPayload,
  evaluateReviewPipelineProgress,
  getStageFooterModel,
  isInitialProtocolLockChange,
  type ReviewPipelineInput,
} from "@/lib/review-progress";
import { LEAN_REVIEW_FEATURES } from "@/lib/review-templates";

function makeBaseInput(overrides: Partial<ReviewPipelineInput> = {}): ReviewPipelineInput {
  const protocolReadiness = evaluateProtocolReadiness({
    topic: "Lightweight visual inertial odometry on micro UAVs",
    objective: "Characterize accuracy and latency trade-offs across embedded platforms.",
    objectivesCount: 1,
    questions: [{ id: "rq1", code: "RQ1", evidencePlan: "Benchmark metrics and hardware constraints" }],
    inclusionCount: 1,
    exclusionCount: 1,
    searchStrategyNotes: "Boolean search combining UAV, VIO, and embedded terms.",
    plannedDatabases: "IEEE Xplore, Scopus",
    screeningMode: "single",
    qualityPlan: "Apply QA1-QA8 rubric",
    synthesisPlan: "Narrative synthesis grouped by estimator family",
    extractionFieldsCount: 2,
    searchesCount: 1,
  });

  const finalExportReadiness = evaluateComprehensiveFinalExportReadiness({
    protocolLockedAt: "2026-12-30T00:00:00.000Z",
    protocolMissingRequiredLabels: [],
    pendingScreeningCount: 0,
    screeningConflictCount: 0,
    openEscalationsCount: 0,
    unresolvedImpactFindings: 0,
    unresolvedImpactAnswers: 0,
    includedStudiesCount: 1,
  });

  return {
    features: LEAN_REVIEW_FEATURES,
    startingPoint: "questions",
    protocolLockedAt: "2026-12-30T00:00:00.000Z",
    protocolReadiness,
    legacyUpgradeMissingCount: 0,
    hasActiveProtocolImport: false,
    latestAmendment: null,
    amendmentReviewedChangeId: null,
    directionsCount: 0,
    topicChecklistDone: 0,
    topicChecklistTotal: 0,
    gapsCount: 0,
    externalManuscriptsCount: 0,
    inAppManuscriptHasContent: false,
    plannedDbTotal: 2,
    plannedDbCompleted: 2,
    formalSearchesCount: 2,
    pilotSearchesCount: 0,
    totalRetrievedFormal: 10,
    dbIdentificationBalanced: true,
    expectedDbScreened: 4,
    dbRecordsScreened: 4,
    dbRemovedPreScreening: 6,
    draftImportBatchesCount: 0,
    searchesConfirmedAt: "2026-12-30T00:05:00.000Z",
    searchesConfirmedSignature: "sig-searches-v1",
    liveSearchesSignature: "sig-searches-v1",
    formalStudiesCount: 4,
    decidedScreeningCount: 4,
    pendingScreeningCount: 0,
    includedStudiesCount: 2,
    screeningConflictCount: 0,
    openEscalationsCount: 0,
    extractionFieldsCount: 2,
    extractionCoveredCells: 4,
    extractionExpectedCells: 4,
    pilotExtractionCount: 0,
    unverifiedExtractionCount: 0,
    questionsCount: 1,
    concludedRqsCount: 1,
    qualityCriteriaCount: 0,
    qualityApplicableCells: 0,
    qualityAssessedCells: 0,
    findingsCount: 1,
    findingsWithoutSourcesCount: 0,
    unresolvedImpactFindings: 0,
    unresolvedImpactAnswers: 0,
    taxonomyNodesCount: 0,
    finalExportReadiness,
    evidencePackagesCount: 0,
    reportingConfirmedAt: "2026-12-30T00:30:00.000Z",
    reportingConfirmedSignature: "sig-report-v1",
    liveReportingSignature: "sig-report-v1",
    ...overrides,
  };
}

test("all 6 core steps complete cleanly and optional modules stay excluded", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      directionsCount: 0,
      topicChecklistDone: 0,
      topicChecklistTotal: 10,
      gapsCount: 0,
      externalManuscriptsCount: 0,
      inAppManuscriptHasContent: false,
    }),
  );
  assert.equal(res.totalSteps, 6);
  assert.equal(res.completedSteps, 6);
  assert.equal(res.percent, 100);
  for (const step of res.steps) assert.equal(step.status, "complete");
  for (const opt of res.optionalModules) assert.equal(opt.status, "optional");
  assert.equal(res.recommendedNext.href, "/reporting#evidence-packages");
});

test("unlocked protocol blocks downstream steps and uses dynamic required count", () => {
  const readiness = evaluateProtocolReadiness({
    topic: "Short",
    objectivesCount: 0,
    questions: [],
    inclusionCount: 0,
    exclusionCount: 0,
    extractionFieldsCount: 0,
    searchesCount: 0,
    unverifiedCriticalImportCount: 2,
  });
  assert.equal(readiness.requiredTotal, 11);

  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      protocolLockedAt: null,
      protocolReadiness: readiness,
      pilotSearchesCount: 1,
      extractionFieldsCount: 3,
    }),
  );
  assert.equal(res.stepMap.protocol.badge, `${readiness.requiredPassed}/11`);
  assert.equal(res.stepMap.searches.status, "blocked");
  assert.equal(res.stepMap.searches.badge, "Pilot · 1");
  assert.equal(res.stepMap.screening.status, "blocked");
  assert.equal(res.stepMap.extraction.status, "blocked");
  assert.equal(res.stepMap.extraction.badge, "3 fields");
  assert.equal(res.stepMap.synthesis.status, "blocked");
  assert.equal(res.stepMap.reporting.status, "blocked");
  assert.equal(res.recommendedNext.href, "/protocol?view=readiness");
});

test("searches confirmation is required, supports 0-hit reviews, and invalidates on drift", () => {
  // Unconfirmed formal search stays in_progress
  const unconfirmed = evaluateReviewPipelineProgress(
    makeBaseInput({
      formalSearchesCount: 1,
      searchesConfirmedAt: null,
      searchesConfirmedSignature: null,
    }),
  );
  assert.equal(unconfirmed.stepMap.searches.status, "in_progress");
  assert.equal(unconfirmed.recommendedNext.href, "/searches#search-confirmation");

  // Signature mismatch reverts to needs_review
  const drifted = evaluateReviewPipelineProgress(
    makeBaseInput({
      searchesConfirmedSignature: "old-sig",
      liveSearchesSignature: "new-sig",
    }),
  );
  assert.equal(drifted.stepMap.searches.status, "needs_review");
  assert.equal(drifted.searchesConfirmationInvalidated, true);

  // Legitimate 0-hit empty review completes all 6 stages when documented
  const emptyComplete = evaluateReviewPipelineProgress(
    makeBaseInput({
      totalRetrievedFormal: 0,
      dbIdentificationBalanced: true,
      expectedDbScreened: 0,
      dbRecordsScreened: 0,
      dbRemovedPreScreening: 0,
      formalStudiesCount: 0,
      decidedScreeningCount: 0,
      pendingScreeningCount: 0,
      includedStudiesCount: 0,
      extractionCoveredCells: 0,
      extractionExpectedCells: 0,
      findingsCount: 0,
      concludedRqsCount: 1,
    }),
  );
  assert.equal(emptyComplete.stepMap.searches.status, "complete");
  assert.equal(emptyComplete.stepMap.searches.badge, "0 hits");
  assert.equal(emptyComplete.stepMap.screening.status, "complete");
  assert.equal(emptyComplete.stepMap.screening.badge, "0 eligible");
  assert.equal(emptyComplete.stepMap.extraction.status, "complete");
  assert.equal(emptyComplete.stepMap.synthesis.status, "complete");
  assert.equal(emptyComplete.stepMap.reporting.status, "complete");
  assert.equal(emptyComplete.completedSteps, 6);
});

test("post-lock amendment flags Protocol until acknowledged for that amendment ID", () => {
  const unreviewed = evaluateReviewPipelineProgress(
    makeBaseInput({
      latestAmendment: { id: "chg-2", section: "Eligibility criteria", createdAtIso: "2026-12-30T01:00:00.000Z" },
      amendmentReviewedChangeId: "chg-1",
    }),
  );
  assert.equal(unreviewed.hasUnreviewedAmendment, true);
  assert.equal(unreviewed.stepMap.protocol.status, "needs_review");
  assert.equal(unreviewed.recommendedNext.href, "/protocol#amendment-review");

  const acknowledged = evaluateReviewPipelineProgress(
    makeBaseInput({
      latestAmendment: { id: "chg-2", section: "Eligibility criteria", createdAtIso: "2026-12-30T01:00:00.000Z" },
      amendmentReviewedChangeId: "chg-2",
    }),
  );
  assert.equal(acknowledged.hasUnreviewedAmendment, false);
  assert.equal(acknowledged.stepMap.protocol.status, "complete");
});

test("reporting evidence payload detects 1 incl / 1 excl -> 2 incl / 0 excl drift", () => {
  const basePrisma = {
    dbRecordsIdentified: 2,
    dbDuplicatesRemoved: 0,
    automationRemoved: 0,
    otherRemoved: 0,
    dbRecordsScreened: 2,
    dbExcludedTA: 0,
    dbReportsSought: 2,
    dbReportsNotRetrieved: 0,
    dbReportsAssessed: 2,
    otherRecordsIdentified: 0,
    otherExcludedTA: 0,
    otherReportsSought: 0,
    otherReportsNotRetrieved: 0,
    otherReportsAssessed: 0,
    otherExcludedFT: 0,
    otherIncluded: 0,
    pendingTACount: 0,
    pendingFTCount: 0,
  };
  const payloadA = buildReportingEvidencePayload({
    protocolLockedAtIso: "2026-12-30T00:00:00.000Z",
    latestAmendmentId: null,
    formalSearches: [{ id: "s1", databaseName: "Scopus", recordsRetrieved: 2, duplicatesRemoved: 0 }],
    prismaCounts: { ...basePrisma, dbExcludedFT: 1, dbIncluded: 1, totalIncluded: 1 },
    includedStudyIds: ["p1"],
    activeExtractionCount: 2,
    activeExtractionRevisionSum: 2,
    activeExtractionDigest: "",
    outcomesDigest: "",
    qualityAssessmentCount: 0,
    qualityAssessmentDigest: "",
    findingsDigest: "",
    answersDigest: "",
    prismaExceptionSignature: "",
  });
  const payloadB = buildReportingEvidencePayload({
    protocolLockedAtIso: "2026-12-30T00:00:00.000Z",
    latestAmendmentId: null,
    formalSearches: [{ id: "s1", databaseName: "Scopus", recordsRetrieved: 2, duplicatesRemoved: 0 }],
    prismaCounts: { ...basePrisma, dbExcludedFT: 0, dbIncluded: 2, totalIncluded: 2 },
    includedStudyIds: ["p1", "p2"],
    activeExtractionCount: 2,
    activeExtractionRevisionSum: 2,
    activeExtractionDigest: "",
    outcomesDigest: "",
    qualityAssessmentCount: 0,
    qualityAssessmentDigest: "",
    findingsDigest: "",
    answersDigest: "",
    prismaExceptionSignature: "",
  });
  assert.notEqual(payloadA, payloadB);

  const outdated = evaluateReviewPipelineProgress(
    makeBaseInput({
      reportingConfirmedSignature: payloadA,
      liveReportingSignature: payloadB,
    }),
  );
  assert.equal(outdated.reportingOutdated, true);
  assert.equal(outdated.stepMap.reporting.status, "needs_review");
  assert.equal(outdated.stepMap.reporting.badge, "Outdated");
  assert.equal(outdated.recommendedNext.href, "/reporting#reporting-confirmation");
});

test("buildSearchesConfirmationPayload invalidates when planned databases or drafts change", () => {
  const s1 = buildSearchesConfirmationPayload({
    plannedDatabases: "IEEE Xplore, Scopus",
    formalSearches: [{ id: "run-1", databaseName: "Scopus", recordsRetrieved: 10, duplicatesRemoved: 2 }],
    draftImportBatchesCount: 0,
  });
  const s2 = buildSearchesConfirmationPayload({
    plannedDatabases: "IEEE Xplore, Scopus, Web of Science",
    formalSearches: [{ id: "run-1", databaseName: "Scopus", recordsRetrieved: 10, duplicatesRemoved: 2 }],
    draftImportBatchesCount: 0,
  });
  const s3 = buildSearchesConfirmationPayload({
    plannedDatabases: "IEEE Xplore, Scopus",
    formalSearches: [{ id: "run-1", databaseName: "Scopus", recordsRetrieved: 10, duplicatesRemoved: 2 }],
    draftImportBatchesCount: 1,
  });
  assert.notEqual(s1, s2);
  assert.notEqual(s1, s3);
});

test("recommended next advances cleanly past extraction into synthesis and reporting", () => {
  const toSynthesis = evaluateReviewPipelineProgress(
    makeBaseInput({
      concludedRqsCount: 0,
      findingsCount: 0,
      reportingConfirmedAt: null,
      reportingConfirmedSignature: null,
    }),
  );
  assert.equal(toSynthesis.recommendedNext.href, "/synthesis?view=answers");

  const toReporting = evaluateReviewPipelineProgress(
    makeBaseInput({
      reportingConfirmedAt: null,
      reportingConfirmedSignature: null,
    }),
  );
  assert.equal(toReporting.recommendedNext.href, "/reporting#reporting-confirmation");

  const footerComplete = getStageFooterModel(toReporting, "protocol");
  assert.equal(footerComplete.primaryLabel, "Continue to Searches →");
  assert.equal(footerComplete.primaryHref, "/searches");
});

test("isInitialProtocolLockChange ignores initial lock entry but catches real amendments", () => {
  assert.equal(
    isInitialProtocolLockChange({ section: "Protocol", whatChanged: "Protocol locked (2 RQs, 1 IC)" }),
    true,
  );
  assert.equal(
    isInitialProtocolLockChange({ section: "Protocol lock", whatChanged: "Initial lock" }),
    true,
  );
  assert.equal(
    isInitialProtocolLockChange({ section: "Eligibility criteria", whatChanged: "Updated IC1" }),
    false,
  );
  assert.equal(
    isInitialProtocolLockChange({ section: "Protocol", whatChanged: "Updated registration details" }),
    false,
  );
});

test("50 retrieved hits with 0 formal studies imported never completes Searches, Screening, or Extraction", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      totalRetrievedFormal: 50,
      dbIdentificationBalanced: false,
      expectedDbScreened: 50,
      dbRecordsScreened: 0,
      dbRemovedPreScreening: 0,
      formalStudiesCount: 0,
      decidedScreeningCount: 0,
      pendingScreeningCount: 0,
      includedStudiesCount: 0,
      extractionCoveredCells: 0,
      extractionExpectedCells: 0,
      searchesConfirmedAt: "2026-12-30T00:05:00.000Z",
      searchesConfirmedSignature: "sig-searches-v1",
      liveSearchesSignature: "sig-searches-v1",
    }),
  );
  assert.notEqual(res.stepMap.searches.status, "complete");
  assert.equal(res.stepMap.searches.badge, "Import needed");
  assert.notEqual(res.stepMap.screening.status, "complete");
  assert.equal(res.stepMap.screening.badge, "Import needed");
  assert.notEqual(res.stepMap.extraction.status, "complete");
});

test("draft evidence packages never confirm reporting or flag unconfirmed reporting outdated", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      evidencePackagesCount: 2,
      finalEvidencePackagesCount: 0,
      reportingConfirmedAt: null,
      reportingConfirmedSignature: null,
    }),
  );
  assert.equal(res.reportingOutdated, false);
  assert.equal(res.stepMap.reporting.status, "in_progress");
  assert.equal(res.stepMap.reporting.badge, "Ready");
});

test("changing search query without changing hit count invalidates both search and reporting payloads", () => {
  const sA = buildSearchesConfirmationPayload({
    plannedDatabases: "Scopus",
    formalSearches: [{ id: "s1", databaseName: "Scopus", queryString: "uav AND vio", recordsRetrieved: 50, duplicatesRemoved: 0 }],
    draftImportBatchesCount: 0,
  });
  const sB = buildSearchesConfirmationPayload({
    plannedDatabases: "Scopus",
    formalSearches: [{ id: "s1", databaseName: "Scopus", queryString: "uav AND slam", recordsRetrieved: 50, duplicatesRemoved: 0 }],
    draftImportBatchesCount: 0,
  });
  assert.notEqual(sA, sB);

  const basePrisma = {
    dbRecordsIdentified: 50,
    dbDuplicatesRemoved: 0,
    automationRemoved: 0,
    otherRemoved: 0,
    dbRecordsScreened: 50,
    dbExcludedTA: 48,
    dbReportsSought: 2,
    dbReportsNotRetrieved: 0,
    dbReportsAssessed: 2,
    dbExcludedFT: 1,
    dbIncluded: 1,
    otherRecordsIdentified: 0,
    otherExcludedTA: 0,
    otherReportsSought: 0,
    otherReportsNotRetrieved: 0,
    otherReportsAssessed: 0,
    otherExcludedFT: 0,
    otherIncluded: 0,
    totalIncluded: 1,
    pendingTACount: 0,
    pendingFTCount: 0,
  };
  const rA = buildReportingEvidencePayload({
    protocolLockedAtIso: "2026-12-30T00:00:00.000Z",
    latestAmendmentId: null,
    formalSearches: [{ id: "s1", databaseName: "Scopus", queryString: "uav AND vio", recordsRetrieved: 50, duplicatesRemoved: 0 }],
    prismaCounts: basePrisma,
    includedStudyIds: ["p1"],
    activeExtractionCount: 2,
    activeExtractionRevisionSum: 2,
    activeExtractionDigest: "",
    outcomesDigest: "",
    qualityAssessmentCount: 0,
    qualityAssessmentDigest: "",
    findingsDigest: "",
    answersDigest: "",
    prismaExceptionSignature: "",
  });
  const rB = buildReportingEvidencePayload({
    protocolLockedAtIso: "2026-12-30T00:00:00.000Z",
    latestAmendmentId: null,
    formalSearches: [{ id: "s1", databaseName: "Scopus", queryString: "uav AND slam", recordsRetrieved: 50, duplicatesRemoved: 0 }],
    prismaCounts: basePrisma,
    includedStudyIds: ["p1"],
    activeExtractionCount: 2,
    activeExtractionRevisionSum: 2,
    activeExtractionDigest: "",
    outcomesDigest: "",
    qualityAssessmentCount: 0,
    qualityAssessmentDigest: "",
    findingsDigest: "",
    answersDigest: "",
    prismaExceptionSignature: "",
  });
  assert.notEqual(rA, rB);
});

test("partial import (50 retrieved, 1 imported, 0 removed) never completes Searches, Screening, or Extraction", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      totalRetrievedFormal: 50,
      dbIdentificationBalanced: false,
      expectedDbScreened: 50,
      dbRecordsScreened: 1,
      dbRemovedPreScreening: 0,
      formalStudiesCount: 1,
      decidedScreeningCount: 1,
      pendingScreeningCount: 0,
      includedStudiesCount: 0,
      extractionCoveredCells: 0,
      extractionExpectedCells: 0,
      searchesConfirmedAt: "2026-12-30T00:05:00.000Z",
      searchesConfirmedSignature: "sig-searches-v1",
      liveSearchesSignature: "sig-searches-v1",
    }),
  );
  assert.equal(res.stepMap.searches.status, "needs_review");
  assert.equal(res.stepMap.searches.badge, "Reconcile");
  assert.equal(res.stepMap.screening.status, "in_progress");
  assert.equal(res.stepMap.screening.badge, "1/50");
  assert.notEqual(res.stepMap.extraction.status, "complete");
});

test("all retrieved records removed pre-screening (5 retrieved, 5 automation removed, 0 imported) allows completion", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      totalRetrievedFormal: 5,
      dbIdentificationBalanced: true,
      expectedDbScreened: 0,
      dbRecordsScreened: 0,
      dbRemovedPreScreening: 5,
      formalStudiesCount: 0,
      decidedScreeningCount: 0,
      pendingScreeningCount: 0,
      includedStudiesCount: 0,
      extractionCoveredCells: 0,
      extractionExpectedCells: 0,
      findingsCount: 0,
      concludedRqsCount: 1,
    }),
  );
  assert.equal(res.stepMap.searches.status, "complete");
  assert.equal(res.stepMap.searches.badge, "0 to screen");
  assert.equal(res.stepMap.screening.status, "complete");
  assert.equal(res.stepMap.screening.badge, "0 eligible");
  assert.equal(res.stepMap.extraction.status, "complete");
  assert.equal(res.completedSteps, 6);
});

test("buildReportingEvidencePayload invalidates when outcome measurements or active extraction values change", () => {
  const basePrisma = {
    dbRecordsIdentified: 1,
    dbDuplicatesRemoved: 0,
    automationRemoved: 0,
    otherRemoved: 0,
    dbRecordsScreened: 1,
    dbExcludedTA: 0,
    dbReportsSought: 1,
    dbReportsNotRetrieved: 0,
    dbReportsAssessed: 1,
    dbExcludedFT: 0,
    dbIncluded: 1,
    otherRecordsIdentified: 0,
    otherExcludedTA: 0,
    otherReportsSought: 0,
    otherReportsNotRetrieved: 0,
    otherReportsAssessed: 0,
    otherExcludedFT: 0,
    otherIncluded: 0,
    totalIncluded: 1,
    pendingTACount: 0,
    pendingFTCount: 0,
  };
  const base = {
    protocolLockedAtIso: "2026-12-30T00:00:00.000Z",
    latestAmendmentId: null,
    formalSearches: [{ id: "s1", databaseName: "Scopus", queryString: "VIO", recordsRetrieved: 1, duplicatesRemoved: 0 }],
    prismaCounts: basePrisma,
    includedStudyIds: ["p1"],
    activeExtractionCount: 1,
    activeExtractionRevisionSum: 1,
    activeExtractionDigest: "ev1:p1:f1:extracted:1:0:verified:10:ms::",
    outcomesDigest: "o1:p1:1:Localization accuracy:0.11:m RMSE:EuRoC MH01:Table 1:2::",
    qualityAssessmentCount: 0,
    qualityAssessmentDigest: "",
    findingsDigest: "",
    answersDigest: "",
    prismaExceptionSignature: "",
  };
  const payloadA = buildReportingEvidencePayload(base);
  const payloadOutcomeEdit = buildReportingEvidencePayload({
    ...base,
    outcomesDigest: "o1:p1:2:Localization accuracy:0.45:m RMSE:EuRoC MH01:Table 1:2::",
  });
  const payloadExtEdit = buildReportingEvidencePayload({
    ...base,
    activeExtractionDigest: "ev1:p1:f1:extracted:1:0:verified:25:ms::",
  });
  assert.notEqual(payloadA, payloadOutcomeEdit);
  assert.notEqual(payloadA, payloadExtEdit);
});

test("buildReportingEvidencePayload invalidates when quality-appraisal rationale changes without changing judgment", () => {
  const basePrisma = {
    dbRecordsIdentified: 1,
    dbDuplicatesRemoved: 0,
    automationRemoved: 0,
    otherRemoved: 0,
    dbRecordsScreened: 1,
    dbExcludedTA: 0,
    dbReportsSought: 1,
    dbReportsNotRetrieved: 0,
    dbReportsAssessed: 1,
    dbExcludedFT: 0,
    dbIncluded: 1,
    otherRecordsIdentified: 0,
    otherExcludedTA: 0,
    otherReportsSought: 0,
    otherReportsNotRetrieved: 0,
    otherReportsAssessed: 0,
    otherExcludedFT: 0,
    otherIncluded: 0,
    totalIncluded: 1,
    pendingTACount: 0,
    pendingFTCount: 0,
  };
  const base = {
    protocolLockedAtIso: "2026-12-30T00:00:00.000Z",
    latestAmendmentId: null,
    formalSearches: [{ id: "s1", databaseName: "Scopus", queryString: "VIO", recordsRetrieved: 1, duplicatesRemoved: 0 }],
    prismaCounts: basePrisma,
    includedStudyIds: ["p1"],
    activeExtractionCount: 0,
    activeExtractionRevisionSum: 0,
    activeExtractionDigest: "",
    outcomesDigest: "",
    qualityAssessmentCount: 1,
    qualityAssessmentDigest: "p1:qa1:yes::",
    findingsDigest: "",
    answersDigest: "",
    prismaExceptionSignature: "",
  };
  const payloadA = buildReportingEvidencePayload(base);
  const payloadNoteEdit = buildReportingEvidencePayload({
    ...base,
    qualityAssessmentDigest: "p1:qa1:yes:Author correction: only the laboratory trial was blinded.:",
  });
  assert.notEqual(payloadA, payloadNoteEdit);
});

test("partial import with included and fully extracted study keeps Extraction and Synthesis incomplete", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      totalRetrievedFormal: 50,
      dbIdentificationBalanced: false,
      expectedDbScreened: 50,
      dbRecordsScreened: 1,
      dbRemovedPreScreening: 0,
      formalStudiesCount: 1,
      decidedScreeningCount: 1,
      pendingScreeningCount: 0,
      includedStudiesCount: 1,
      extractionFieldsCount: 16,
      extractionCoveredCells: 16,
      extractionExpectedCells: 16,
      questionsCount: 1,
      concludedRqsCount: 1,
      searchesConfirmedAt: "2026-12-30T00:05:00.000Z",
      searchesConfirmedSignature: "sig-searches-v1",
      liveSearchesSignature: "sig-searches-v1",
    }),
  );
  assert.notEqual(res.stepMap.searches.status, "complete");
  assert.notEqual(res.stepMap.screening.status, "complete");
  assert.equal(res.stepMap.extraction.status, "in_progress");
  assert.equal(res.stepMap.extraction.badge, "16/16");
  assert.match(res.stepMap.extraction.detail, /search imports are not reconciled/i);
  assert.equal(res.stepMap.synthesis.status, "in_progress");
  assert.match(res.stepMap.synthesis.detail, /search imports are not reconciled/i);
});

test("excess imported database record with zero reported hits explains excess instead of 0 unaccounted", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      totalRetrievedFormal: 0,
      dbIdentificationBalanced: false,
      expectedDbScreened: 0,
      dbRecordsScreened: 1,
      dbRemovedPreScreening: 0,
      formalStudiesCount: 1,
      decidedScreeningCount: 1,
      pendingScreeningCount: 0,
      includedStudiesCount: 1,
      searchesConfirmedAt: null,
      searchesConfirmedSignature: null,
    }),
  );
  assert.equal(res.stepMap.searches.status, "in_progress");
  assert.equal(res.stepMap.searches.badge, "Reconcile");
  assert.match(res.stepMap.searches.detail, /1 more database record imported than logged/);
  assert.doesNotMatch(res.stepMap.searches.detail, /0 database records unaccounted/);
  assert.match(res.stepMap.screening.detail, /1 more database record imported than logged/);
});

test("screening counts non-database studies alongside database records still to import", () => {
  const res = evaluateReviewPipelineProgress(
    makeBaseInput({
      totalRetrievedFormal: 1,
      dbIdentificationBalanced: false,
      expectedDbScreened: 1,
      dbRecordsScreened: 0,
      dbRemovedPreScreening: 0,
      formalStudiesCount: 1,
      decidedScreeningCount: 1,
      pendingScreeningCount: 0,
      includedStudiesCount: 1,
      searchesConfirmedAt: null,
      searchesConfirmedSignature: null,
    }),
  );
  assert.equal(res.stepMap.screening.status, "in_progress");
  assert.equal(res.stepMap.screening.badge, "1/2");
  assert.match(res.stepMap.screening.detail, /1 database record unaccounted for/);
});
