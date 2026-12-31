// =============================================================
// SLR PIPELINE PROGRESS & SIGNATURE ENGINE
// Pure, browser-safe TypeScript (no "server-only", DB, or React).
// Single source of truth for sidebar badges, Overview dashboard,
// Recommended next, and contextual <StageFooter />.
// =============================================================

import { parsePlannedDatabases } from "./dedup";
import type { PrismaCounts } from "./prisma";
import type { ProtocolReadinessResult } from "./protocol-readiness";
import type { ComprehensiveFinalExportReadiness } from "./reporting";
import type { ResolvedReviewFeatures, ReviewStartingPoint } from "./review-templates";

export type PipelineStatus =
  | "not_started"
  | "in_progress"
  | "complete"
  | "needs_review"
  | "blocked"
  | "optional";

export type CoreStepKey =
  | "protocol"
  | "searches"
  | "screening"
  | "extraction"
  | "synthesis"
  | "reporting";

export const CORE_STEP_ORDER: readonly CoreStepKey[] = [
  "protocol",
  "searches",
  "screening",
  "extraction",
  "synthesis",
  "reporting",
] as const;

export const PIPELINE_STATUS_META: Record<
  PipelineStatus,
  { symbol: string; label: string; pillClass: string; textClass: string }
> = {
  not_started: {
    symbol: "○",
    label: "Not started",
    pillClass: "bg-slate-100 text-slate-600",
    textClass: "text-slate-500",
  },
  in_progress: {
    symbol: "◐",
    label: "In progress",
    pillClass: "bg-sky-50 text-sky-800 ring-1 ring-sky-200 ring-inset",
    textClass: "text-sky-700",
  },
  complete: {
    symbol: "✓",
    label: "Complete",
    pillClass: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 ring-inset",
    textClass: "text-emerald-700",
  },
  needs_review: {
    symbol: "⚠",
    label: "Needs review",
    pillClass: "bg-amber-50 text-amber-900 ring-1 ring-amber-300 ring-inset",
    textClass: "text-amber-800",
  },
  blocked: {
    symbol: "🔒",
    label: "Blocked",
    pillClass: "bg-slate-100 text-slate-500",
    textClass: "text-slate-500",
  },
  optional: {
    symbol: "○",
    label: "Optional",
    pillClass: "bg-slate-100 text-slate-500",
    textClass: "text-slate-500",
  },
};

export type PipelineStepSummary = {
  key: CoreStepKey;
  label: string;
  href: string;
  status: PipelineStatus;
  badge: string;
  detail: string;
  actionLabel?: string;
  actionHref?: string;
};

export type OptionalModuleSummary = {
  key: "explore" | "topic" | "landscape" | "manuscript" | "manage";
  label: string;
  href: string;
  status: "optional";
  badge: string;
  enabled: boolean;
};

export type RecommendedNextAction = {
  label: string;
  href: string;
  detail: string;
};

export type ReviewPipelineSummary = {
  steps: PipelineStepSummary[];
  stepMap: Record<CoreStepKey, PipelineStepSummary>;
  optionalModules: OptionalModuleSummary[];
  completedSteps: number;
  totalSteps: 6;
  percent: number;
  computedStage: { key: CoreStepKey; label: string };
  hasUnreviewedAmendment: boolean;
  latestAmendment: { id: string; section: string; createdAtIso: string } | null;
  reportingOutdated: boolean;
  searchesConfirmationInvalidated: boolean;
  recommendedNext: RecommendedNextAction;
};

export type SearchSignatureEntry = {
  id: string;
  databaseName: string;
  queryString?: string | null;
  filtersNote?: string | null;
  platform?: string | null;
  coverageFrom?: string | null;
  coverageTo?: string | null;
  sourceType?: string | null;
  searchedAt?: Date | string | null;
  recordsRetrieved: number;
  duplicatesRemoved: number;
  automationRemoved?: number | null;
  otherRemoved?: number | null;
};

function normalizeSearchSignatureEntries(formalSearches: readonly SearchSignatureEntry[]) {
  return [...formalSearches]
    .map((s) => ({
      id: s.id,
      db: s.databaseName.trim().toLowerCase(),
      query: (s.queryString ?? "").trim(),
      filters: (s.filtersNote ?? "").trim(),
      platform: (s.platform ?? "").trim(),
      from: (s.coverageFrom ?? "").trim(),
      to: (s.coverageTo ?? "").trim(),
      sourceType: (s.sourceType ?? "").trim(),
      searchedAt:
        s.searchedAt instanceof Date
          ? s.searchedAt.toISOString()
          : typeof s.searchedAt === "string"
            ? s.searchedAt
            : "",
      ret: Math.max(0, s.recordsRetrieved),
      dup: Math.max(0, s.duplicatesRemoved),
      auto: Math.max(0, s.automationRemoved ?? 0),
      other: Math.max(0, s.otherRemoved ?? 0),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function isInitialProtocolLockChange(change: {
  section: string;
  whatChanged?: string | null;
}): boolean {
  return /lock/i.test(change.section) || /^Protocol locked\b/i.test((change.whatChanged ?? "").trim());
}

export function buildSearchesConfirmationPayload(input: {
  plannedDatabases: string | null | undefined;
  formalSearches: readonly SearchSignatureEntry[];
  draftImportBatchesCount: number;
}): string {
  const planned = parsePlannedDatabases(input.plannedDatabases)
    .map((db) => db.trim().toLowerCase())
    .sort((a, b) => a.localeCompare(b));
  const searches = normalizeSearchSignatureEntries(input.formalSearches);
  return JSON.stringify({
    v: 2,
    planned,
    searches,
    drafts: Math.max(0, input.draftImportBatchesCount),
  });
}

export function buildReportingEvidencePayload(input: {
  protocolLockedAtIso: string | null;
  latestAmendmentId: string | null;
  formalSearches: readonly SearchSignatureEntry[];
  prismaCounts: Pick<
    PrismaCounts,
    | "dbRecordsIdentified"
    | "dbDuplicatesRemoved"
    | "automationRemoved"
    | "otherRemoved"
    | "dbRecordsScreened"
    | "dbExcludedTA"
    | "dbReportsSought"
    | "dbReportsNotRetrieved"
    | "dbReportsAssessed"
    | "dbExcludedFT"
    | "dbIncluded"
    | "otherRecordsIdentified"
    | "otherExcludedTA"
    | "otherReportsSought"
    | "otherReportsNotRetrieved"
    | "otherReportsAssessed"
    | "otherExcludedFT"
    | "otherIncluded"
    | "totalIncluded"
    | "pendingTACount"
    | "pendingFTCount"
  >;
  includedStudyIds: readonly string[];
  activeExtractionCount: number;
  activeExtractionRevisionSum: number;
  activeExtractionDigest: string;
  outcomesDigest: string;
  qualityAssessmentCount: number;
  qualityAssessmentDigest: string;
  findingsDigest: string;
  answersDigest: string;
  prismaExceptionSignature: string;
}): string {
  const searches = normalizeSearchSignatureEntries(input.formalSearches);
  return JSON.stringify({
    v: 4,
    locked: input.protocolLockedAtIso,
    amendment: input.latestAmendmentId,
    searches,
    prisma: input.prismaCounts,
    included: [...input.includedStudyIds].sort((a, b) => a.localeCompare(b)),
    extCount: input.activeExtractionCount,
    extRev: input.activeExtractionRevisionSum,
    extDigest: input.activeExtractionDigest,
    outcomes: input.outcomesDigest,
    qaCount: input.qualityAssessmentCount,
    qaDigest: input.qualityAssessmentDigest,
    findings: input.findingsDigest,
    answers: input.answersDigest,
    exSig: input.prismaExceptionSignature,
  });
}

export type ReviewPipelineInput = {
  features: ResolvedReviewFeatures;
  startingPoint: ReviewStartingPoint | null;
  protocolLockedAt: Date | string | null;
  protocolReadiness: ProtocolReadinessResult;
  legacyUpgradeMissingCount: number;
  hasActiveProtocolImport: boolean;
  latestAmendment: { id: string; section: string; createdAtIso: string } | null;
  amendmentReviewedChangeId: string | null;

  // Optional context counts (excluded from core completion)
  directionsCount: number;
  topicChecklistDone: number;
  topicChecklistTotal: number;
  gapsCount: number;
  externalManuscriptsCount: number;
  inAppManuscriptHasContent: boolean;

  // Searches
  plannedDbTotal: number;
  plannedDbCompleted: number;
  formalSearchesCount: number;
  pilotSearchesCount: number;
  totalRetrievedFormal: number;
  dbIdentificationBalanced: boolean;
  expectedDbScreened: number;
  dbRecordsScreened: number;
  dbRemovedPreScreening: number;
  draftImportBatchesCount: number;
  searchesConfirmedAt: Date | string | null;
  searchesConfirmedSignature: string | null;
  liveSearchesSignature: string;

  // Screening
  formalStudiesCount: number;
  decidedScreeningCount: number;
  pendingScreeningCount: number;
  includedStudiesCount: number;
  screeningConflictCount: number;
  openEscalationsCount: number;

  // Extraction
  extractionFieldsCount: number;
  extractionCoveredCells: number;
  extractionExpectedCells: number;
  pilotExtractionCount: number;
  unverifiedExtractionCount: number;

  // Quality & Synthesis
  questionsCount: number;
  concludedRqsCount: number;
  qualityCriteriaCount: number;
  qualityApplicableCells: number;
  qualityAssessedCells: number;
  findingsCount: number;
  findingsWithoutSourcesCount: number;
  unresolvedImpactFindings: number;
  unresolvedImpactAnswers: number;
  taxonomyNodesCount: number;

  // Reporting & PRISMA
  finalExportReadiness: ComprehensiveFinalExportReadiness;
  evidencePackagesCount: number;
  finalEvidencePackagesCount?: number;
  reportingConfirmedAt: Date | string | null;
  reportingConfirmedSignature: string | null;
  liveReportingSignature: string;
};

function plural(n: number, singular: string, pluralWord = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

export function evaluateReviewPipelineProgress(input: ReviewPipelineInput): ReviewPipelineSummary {
  const isLocked = Boolean(input.protocolLockedAt);
  const hasUnreviewedAmendment = Boolean(
    isLocked &&
      input.latestAmendment &&
      input.amendmentReviewedChangeId !== input.latestAmendment.id,
  );

  // ---------- 1. Protocol ----------
  let protocolStatus: PipelineStatus;
  let protocolBadge: string;
  let protocolDetail: string;
  let protocolActionLabel: string | undefined;
  let protocolActionHref: string | undefined;

  if (!isLocked) {
    protocolStatus = input.protocolReadiness.requiredPassed > 0 ? "in_progress" : "not_started";
    protocolBadge = `${input.protocolReadiness.requiredPassed}/${input.protocolReadiness.requiredTotal}`;
    if (input.protocolReadiness.canLock) {
      protocolDetail = "All required protocol checks passed. Ready to lock.";
      protocolActionLabel = "Review and lock protocol";
      protocolActionHref = "/protocol";
    } else {
      const missing = input.protocolReadiness.missingRequired.length;
      protocolDetail = `${plural(missing, "required check")} remaining before locking.`;
      protocolActionLabel = "Complete protocol readiness";
      protocolActionHref = "/protocol?view=readiness";
    }
  } else if (hasUnreviewedAmendment) {
    protocolStatus = "needs_review";
    protocolBadge = "Amendment";
    protocolDetail = `Protocol amended (${input.latestAmendment!.section}) — confirm downstream impact was reviewed.`;
    protocolActionLabel = "Review amendment impact";
    protocolActionHref = "/protocol#amendment-review";
  } else if (input.legacyUpgradeMissingCount > 0) {
    protocolStatus = "needs_review";
    protocolBadge = "Upgrade";
    protocolDetail = `${plural(input.legacyUpgradeMissingCount, "upgraded core check")} missing on earlier protocol lock.`;
    protocolActionLabel = "Review upgraded checks";
    protocolActionHref = "/protocol?view=readiness";
  } else {
    protocolStatus = "complete";
    protocolBadge = "Locked";
    protocolDetail = "All required checks satisfied and protocol locked.";
  }

  const protocolStep: PipelineStepSummary = {
    key: "protocol",
    label: "Protocol",
    href: "/protocol",
    status: protocolStatus,
    badge: protocolBadge,
    detail: protocolDetail,
    actionLabel: protocolActionLabel,
    actionHref: protocolActionHref,
  };

  // ---------- 2. Searches ----------
  const hasUnbalancedDbIdentification = !input.dbIdentificationBalanced;
  const needsInitialImport =
    hasUnbalancedDbIdentification && input.dbRecordsScreened === 0 && input.expectedDbScreened > 0;
  const excessRemovals =
    hasUnbalancedDbIdentification && input.dbRemovedPreScreening > input.totalRetrievedFormal;
  const excessImported =
    hasUnbalancedDbIdentification && !excessRemovals && input.dbRecordsScreened > input.expectedDbScreened;
  const excessDbRecords = Math.max(0, input.dbRecordsScreened - input.expectedDbScreened);
  const missingDbRecords = Math.max(0, input.expectedDbScreened - input.dbRecordsScreened);
  const unbalancedSearchesDetail = needsInitialImport
    ? `${plural(input.totalRetrievedFormal, "formal record")} retrieved (${plural(input.expectedDbScreened, "record")} expected for screening), but 0 imported into the formal pool yet.`
    : excessRemovals
      ? `Pre-screening removals (${input.dbRemovedPreScreening}) exceed retrieved search records (${input.totalRetrievedFormal}). Reconcile search counts before confirming.`
      : excessImported
        ? `${plural(excessDbRecords, "more database record")} imported than logged in formal searches (${input.dbRecordsScreened} imported vs. ${input.expectedDbScreened} expected from ${input.totalRetrievedFormal} retrieved). Update search counts or reconcile imported records.`
        : `${plural(missingDbRecords, "database record")} unaccounted for (${input.expectedDbScreened} expected to screen vs. ${input.dbRecordsScreened} imported). Reconcile imports or pre-screening removals.`;
  const searchesConfirmedValid = Boolean(
    isLocked &&
      input.formalSearchesCount > 0 &&
      input.draftImportBatchesCount === 0 &&
      input.dbIdentificationBalanced &&
      input.searchesConfirmedAt &&
      input.searchesConfirmedSignature &&
      input.searchesConfirmedSignature === input.liveSearchesSignature,
  );
  const searchesConfirmationInvalidated = Boolean(
    isLocked && input.searchesConfirmedAt && !searchesConfirmedValid,
  );

  let searchesStatus: PipelineStatus;
  let searchesBadge: string;
  let searchesDetail: string;
  let searchesActionLabel: string | undefined;
  let searchesActionHref: string | undefined;

  if (!isLocked) {
    searchesStatus = "blocked";
    searchesBadge = input.pilotSearchesCount > 0 ? `Pilot · ${input.pilotSearchesCount}` : "Locked";
    searchesDetail =
      input.pilotSearchesCount > 0
        ? `${plural(input.pilotSearchesCount, "exploratory/pilot search")} logged. Lock the protocol before formal searches.`
        : "Lock the protocol before running formal searches.";
    searchesActionLabel = "Complete protocol";
    searchesActionHref = "/protocol";
  } else if (searchesConfirmedValid) {
    searchesStatus = "complete";
    searchesBadge =
      input.totalRetrievedFormal === 0
        ? "0 hits"
        : input.expectedDbScreened === 0
          ? "0 to screen"
          : input.plannedDbTotal > 0
            ? `${input.plannedDbCompleted}/${input.plannedDbTotal}`
            : plural(input.formalSearchesCount, "run");
    searchesDetail =
      input.totalRetrievedFormal === 0
        ? `Confirmed complete across ${plural(input.formalSearchesCount, "formal search")} (0 retrieved records documented).`
        : input.expectedDbScreened === 0
          ? `Confirmed complete across ${plural(input.formalSearchesCount, "formal search")} (${input.totalRetrievedFormal} retrieved, ${input.dbRemovedPreScreening} removed pre-screening, 0 to screen).`
          : input.plannedDbTotal > 0
            ? `Confirmed complete (${input.plannedDbCompleted}/${input.plannedDbTotal} planned sources logged, ${input.totalRetrievedFormal} records).`
            : `Confirmed complete across ${plural(input.formalSearchesCount, "formal search")} (${input.totalRetrievedFormal} records).`;
  } else if (searchesConfirmationInvalidated) {
    searchesStatus = "needs_review";
    searchesBadge =
      input.draftImportBatchesCount > 0
        ? `${input.draftImportBatchesCount} draft`
        : needsInitialImport
          ? "Import needed"
          : hasUnbalancedDbIdentification
            ? "Reconcile"
            : "Re-confirm";
    searchesDetail =
      input.draftImportBatchesCount > 0
        ? `${plural(input.draftImportBatchesCount, "draft import batch", "draft import batches")} added since last confirmation.`
        : hasUnbalancedDbIdentification
          ? unbalancedSearchesDetail
          : "Search plan, query, runs, or counts changed since confirmation — review and re-confirm.";
    searchesActionLabel =
      input.draftImportBatchesCount > 0
        ? "Release draft imports"
        : needsInitialImport
          ? "Import search results"
          : hasUnbalancedDbIdentification
            ? "Reconcile search imports"
            : "Re-confirm searches";
    searchesActionHref =
      input.draftImportBatchesCount > 0 || hasUnbalancedDbIdentification
        ? "/searches?section=imports"
        : "/searches#search-confirmation";
  } else if (input.formalSearchesCount > 0 || input.draftImportBatchesCount > 0) {
    searchesStatus = "in_progress";
    searchesBadge =
      input.draftImportBatchesCount > 0
        ? `${input.draftImportBatchesCount} draft`
        : needsInitialImport
          ? "Import needed"
          : hasUnbalancedDbIdentification
            ? "Reconcile"
            : input.plannedDbTotal > 0
              ? `${input.plannedDbCompleted}/${input.plannedDbTotal}`
              : plural(input.formalSearchesCount, "run");
    searchesDetail =
      input.draftImportBatchesCount > 0
        ? `${plural(input.draftImportBatchesCount, "draft import batch", "draft import batches")} awaiting release to formal screening.`
        : needsInitialImport
          ? `${unbalancedSearchesDetail} Import results before confirming searches complete.`
          : hasUnbalancedDbIdentification
            ? unbalancedSearchesDetail
            : input.expectedDbScreened === 0 && input.totalRetrievedFormal > 0
              ? `${plural(input.formalSearchesCount, "formal search")} logged (${input.totalRetrievedFormal} retrieved, ${input.dbRemovedPreScreening} removed pre-screening, 0 to screen). Confirm when all planned sources are logged.`
              : `${plural(input.formalSearchesCount, "formal search")} logged. Confirm when all planned sources have been searched.`;
    searchesActionLabel =
      input.draftImportBatchesCount > 0
        ? "Release draft imports"
        : needsInitialImport
          ? "Import search results"
          : hasUnbalancedDbIdentification
            ? "Reconcile search imports"
            : "Confirm searches complete";
    searchesActionHref =
      input.draftImportBatchesCount > 0 || hasUnbalancedDbIdentification
        ? "/searches?section=imports"
        : "/searches#search-confirmation";
  } else {
    searchesStatus = "not_started";
    searchesBadge = input.plannedDbTotal > 0 ? `0/${input.plannedDbTotal}` : "0 runs";
    searchesDetail = "No formal searches logged yet.";
    searchesActionLabel = "Log a formal search";
    searchesActionHref = "/searches";
  }

  const searchesStep: PipelineStepSummary = {
    key: "searches",
    label: "Searches",
    href: "/searches",
    status: searchesStatus,
    badge: searchesBadge,
    detail: searchesDetail,
    actionLabel: searchesActionLabel,
    actionHref: searchesActionHref,
  };

  // ---------- 3. Screening ----------
  let screeningStatus: PipelineStatus;
  let screeningBadge: string;
  let screeningDetail: string;
  let screeningActionLabel: string | undefined;
  let screeningActionHref: string | undefined;

  if (!isLocked) {
    screeningStatus = "blocked";
    screeningBadge = "Locked";
    screeningDetail = "Lock the protocol before formal screening.";
    screeningActionLabel = "Complete protocol";
    screeningActionHref = "/protocol";
  } else if (
    input.formalStudiesCount === 0 &&
    searchesStatus === "complete" &&
    input.dbIdentificationBalanced &&
    input.expectedDbScreened === 0
  ) {
    screeningStatus = "complete";
    screeningBadge = "0 eligible";
    screeningDetail =
      input.totalRetrievedFormal === 0
        ? "Searches confirmed with 0 formal records retrieved — no screening needed."
        : `All ${input.totalRetrievedFormal} retrieved record${input.totalRetrievedFormal === 1 ? "" : "s"} were removed pre-screening (${input.dbRemovedPreScreening} removed) — no screening needed.`;
  } else if (!input.dbIdentificationBalanced) {
    if (input.formalStudiesCount === 0) {
      screeningStatus = "not_started";
      screeningBadge = "Import needed";
      screeningDetail = `${plural(input.totalRetrievedFormal, "formal record")} retrieved (${plural(input.expectedDbScreened, "record")} expected for screening), but none have been imported into Screening yet.`;
      screeningActionLabel = "Import search results";
      screeningActionHref = "/searches?section=imports";
    } else {
      // The formal pool includes records found manually and through citations.
      const denom = input.formalStudiesCount + missingDbRecords;
      const issueCount = input.screeningConflictCount + input.openEscalationsCount;
      screeningStatus = issueCount > 0 ? "needs_review" : "in_progress";
      screeningBadge = `${input.decidedScreeningCount}/${denom}`;
      const imbalanceNote = excessRemovals
        ? `pre-screening removals (${input.dbRemovedPreScreening}) exceed retrieved search records (${input.totalRetrievedFormal})`
        : excessImported
          ? `${plural(excessDbRecords, "more database record")} imported than logged in formal searches (${input.dbRecordsScreened} vs. ${input.expectedDbScreened} expected)`
          : `${plural(missingDbRecords, "database record")} unaccounted for in search imports`;
      screeningDetail = `${input.decidedScreeningCount}/${denom} decided · ${imbalanceNote}${issueCount > 0 ? ` · ${plural(issueCount, "screening issue")}` : ""}.`;
      screeningActionLabel = "Reconcile search imports";
      screeningActionHref = "/searches?section=imports";
    }
  } else if (input.screeningConflictCount > 0 || input.openEscalationsCount > 0) {
    const issueCount = input.screeningConflictCount + input.openEscalationsCount;
    screeningStatus = "needs_review";
    screeningBadge = plural(issueCount, "issue");
    screeningDetail = `${input.decidedScreeningCount}/${input.formalStudiesCount} decided · ${plural(input.screeningConflictCount, "conflict")} · ${plural(input.openEscalationsCount, "escalation")}.`;
    screeningActionLabel = "Resolve screening issues";
    screeningActionHref = "/screening?view=conflicts";
  } else if (input.formalStudiesCount > 0 && input.pendingScreeningCount === 0) {
    screeningStatus = "complete";
    screeningBadge =
      input.includedStudiesCount === 0
        ? "0 included"
        : `${input.decidedScreeningCount}/${input.formalStudiesCount}`;
    screeningDetail =
      input.includedStudiesCount === 0
        ? `All ${input.formalStudiesCount} records decided (0 included). Document zero-eligible conclusions in Synthesis.`
        : `All ${input.formalStudiesCount} formal records decided (${plural(input.includedStudiesCount, "included study", "included studies")}).`;
  } else if (input.formalStudiesCount > 0) {
    screeningStatus = "in_progress";
    screeningBadge = `${input.decidedScreeningCount}/${input.formalStudiesCount}`;
    screeningDetail = `${input.decidedScreeningCount}/${input.formalStudiesCount} decided · ${plural(input.pendingScreeningCount, "record")} pending.`;
    screeningActionLabel = "Continue screening";
    screeningActionHref = "/screening";
  } else {
    screeningStatus = "not_started";
    screeningBadge = "0 records";
    screeningDetail = "Import formal search records to start screening.";
    screeningActionLabel = "Go to Searches";
    screeningActionHref = "/searches";
  }

  const screeningStep: PipelineStepSummary = {
    key: "screening",
    label: "Screening",
    href: "/screening",
    status: screeningStatus,
    badge: screeningBadge,
    detail: screeningDetail,
    actionLabel: screeningActionLabel,
    actionHref: screeningActionHref,
  };

  // ---------- 4. Extraction ----------
  const verifyPending = input.pilotExtractionCount + input.unverifiedExtractionCount;
  let extractionStatus: PipelineStatus;
  let extractionBadge: string;
  let extractionDetail: string;
  let extractionActionLabel: string | undefined;
  let extractionActionHref: string | undefined;

  if (!isLocked) {
    extractionStatus = "blocked";
    extractionBadge = input.extractionFieldsCount > 0 ? plural(input.extractionFieldsCount, "field") : "Locked";
    extractionDetail =
      input.extractionFieldsCount > 0
        ? `${plural(input.extractionFieldsCount, "extraction field")} prepared. Lock the protocol before formal extraction.`
        : "Lock the protocol before extracting included studies.";
    extractionActionLabel = "Complete protocol";
    extractionActionHref = "/protocol";
  } else if (screeningStatus === "complete" && input.includedStudiesCount === 0) {
    extractionStatus = "complete";
    extractionBadge = "0 eligible";
    extractionDetail = "No eligible studies were included, so no data extraction cells remain.";
  } else if (verifyPending > 0) {
    extractionStatus = "needs_review";
    extractionBadge = `${verifyPending} verify`;
    extractionDetail = `${plural(verifyPending, "extraction item")} require${verifyPending === 1 ? "s" : ""} graduation, verification, or reconciliation.`;
    extractionActionLabel = "Verify extracted data";
    extractionActionHref = "/studies?sheet=extraction&pool=included";
  } else if (
    screeningStatus === "complete" &&
    input.includedStudiesCount > 0 &&
    input.extractionFieldsCount > 0 &&
    input.extractionCoveredCells >= input.extractionExpectedCells
  ) {
    extractionStatus = "complete";
    extractionBadge = `${input.extractionCoveredCells}/${input.extractionExpectedCells}`;
    extractionDetail = `All ${input.extractionExpectedCells} study × field cells completed (including NR/N/A and reconciled pairs).`;
  } else if (input.extractionCoveredCells > 0 || input.extractionFieldsCount > 0) {
    const cellsCompleteWhileScreeningOpen =
      input.includedStudiesCount > 0 &&
      input.extractionFieldsCount > 0 &&
      input.extractionCoveredCells >= input.extractionExpectedCells &&
      screeningStatus !== "complete";
    extractionStatus = "in_progress";
    extractionBadge =
      input.extractionExpectedCells > 0
        ? `${input.extractionCoveredCells}/${input.extractionExpectedCells}`
        : plural(input.extractionFieldsCount, "field");
    extractionDetail = cellsCompleteWhileScreeningOpen
      ? !input.dbIdentificationBalanced
        ? `All ${input.extractionExpectedCells} cells complete for currently included studies, but search imports are not reconciled yet.`
        : `All ${input.extractionExpectedCells} cells complete for currently included studies, but screening is not finished yet.`
      : input.includedStudiesCount === 0
        ? `${plural(input.extractionFieldsCount, "extraction field")} configured. Complete screening to include studies.`
        : input.extractionFieldsCount === 0
          ? "Configure extraction fields before extracting data from included studies."
          : `${input.extractionCoveredCells} of ${input.extractionExpectedCells} study × field cells complete.`;
    extractionActionLabel = cellsCompleteWhileScreeningOpen
      ? !input.dbIdentificationBalanced
        ? "Reconcile search imports"
        : "Continue screening"
      : input.includedStudiesCount === 0
        ? "Continue screening"
        : "Continue extraction";
    extractionActionHref = cellsCompleteWhileScreeningOpen
      ? !input.dbIdentificationBalanced
        ? "/searches?section=imports"
        : "/screening"
      : input.includedStudiesCount === 0
        ? "/screening"
        : "/studies?sheet=extraction&pool=included";
  } else {
    extractionStatus = "not_started";
    extractionBadge = "0 fields";
    extractionDetail = "Define extraction fields to begin collecting structured study data.";
    extractionActionLabel = "Set up extraction sheet";
    extractionActionHref = "/studies?sheet=extraction";
  }

  const extractionStep: PipelineStepSummary = {
    key: "extraction",
    label: "Extraction",
    href: "/studies",
    status: extractionStatus,
    badge: extractionBadge,
    detail: extractionDetail,
    actionLabel: extractionActionLabel,
    actionHref: extractionActionHref,
  };

  // ---------- 5. Quality & Synthesis ----------
  const synthesisLabel = input.features.qualityAppraisal ? "Quality & Synthesis" : "Synthesis";
  const unresolvedImpact = input.unresolvedImpactFindings + input.unresolvedImpactAnswers;
  const qaNeeded = input.features.qualityAppraisal && input.includedStudiesCount > 0;
  const qaComplete =
    !qaNeeded || (input.qualityCriteriaCount > 0 && input.qualityAssessedCells >= input.qualityApplicableCells);

  let synthesisStatus: PipelineStatus;
  let synthesisBadge: string;
  let synthesisDetail: string;
  let synthesisActionLabel: string | undefined;
  let synthesisActionHref: string | undefined;

  if (!isLocked) {
    synthesisStatus = "blocked";
    synthesisBadge = "Locked";
    synthesisDetail = "Lock the protocol and complete screening/extraction before formal synthesis.";
    synthesisActionLabel = "Complete protocol";
    synthesisActionHref = "/protocol";
  } else if (unresolvedImpact > 0 || input.findingsWithoutSourcesCount > 0) {
    const issueCount = unresolvedImpact + input.findingsWithoutSourcesCount;
    synthesisStatus = "needs_review";
    synthesisBadge = `${issueCount} review`;
    synthesisDetail =
      unresolvedImpact > 0
        ? `${plural(unresolvedImpact, "finding or RQ conclusion", "findings or RQ conclusions")} flagged for impact review after upstream changes.`
        : `${plural(input.findingsWithoutSourcesCount, "finding")} missing linked evidence sources.`;
    synthesisActionLabel = "Review affected findings";
    synthesisActionHref = "/synthesis?view=answers#impact-review";
  } else if (
    input.questionsCount > 0 &&
    input.concludedRqsCount >= input.questionsCount &&
    qaComplete &&
    screeningStatus === "complete"
  ) {
    synthesisStatus = "complete";
    synthesisBadge = `${input.concludedRqsCount}/${input.questionsCount} RQs`;
    synthesisDetail =
      input.includedStudiesCount === 0
        ? `All ${input.questionsCount} RQs documented with zero-eligible / insufficient evidence conclusions.`
        : qaNeeded
          ? `Quality appraisal (${input.qualityAssessedCells}/${input.qualityApplicableCells}) and all ${input.questionsCount} RQs complete.`
          : `All ${input.questionsCount} research questions synthesized with current evidence.`;
  } else if (
    input.concludedRqsCount > 0 ||
    input.findingsCount > 0 ||
    input.qualityCriteriaCount > 0 ||
    input.qualityAssessedCells > 0 ||
    input.taxonomyNodesCount > 0
  ) {
    synthesisStatus = "in_progress";
    if (qaNeeded && !qaComplete) {
      synthesisBadge = `QA ${input.qualityAssessedCells}/${input.qualityApplicableCells}`;
      synthesisDetail =
        input.qualityCriteriaCount === 0
          ? "Add or load quality appraisal criteria before finalizing synthesis."
          : `${input.qualityAssessedCells}/${input.qualityApplicableCells} quality judgments complete · ${input.concludedRqsCount}/${input.questionsCount} RQs concluded.`;
      synthesisActionLabel = "Continue quality appraisal";
      synthesisActionHref = "/synthesis?view=quality";
    } else if (
      input.questionsCount > 0 &&
      input.concludedRqsCount >= input.questionsCount &&
      screeningStatus !== "complete"
    ) {
      synthesisBadge = `${input.concludedRqsCount}/${input.questionsCount} RQs`;
      synthesisDetail = !input.dbIdentificationBalanced
        ? `All ${input.questionsCount} RQs concluded for currently included studies, but search imports are not reconciled yet.`
        : `All ${input.questionsCount} RQs concluded for currently included studies, but screening is not finished yet.`;
      synthesisActionLabel = !input.dbIdentificationBalanced
        ? "Reconcile search imports"
        : "Continue screening";
      synthesisActionHref = !input.dbIdentificationBalanced
        ? "/searches?section=imports"
        : "/screening";
    } else {
      synthesisBadge = `${input.concludedRqsCount}/${input.questionsCount} RQs`;
      synthesisDetail = `${input.concludedRqsCount} of ${input.questionsCount} research questions concluded (insufficient evidence / no eligible studies supported).`;
      synthesisActionLabel = "Synthesize RQ answers";
      synthesisActionHref = "/synthesis?view=answers";
    }
  } else {
    synthesisStatus = "not_started";
    synthesisBadge = `0/${input.questionsCount} RQs`;
    synthesisDetail = qaNeeded
      ? "Start with Quality Appraisal, then record findings and conclusions for each RQ."
      : "Record findings or insufficient-evidence conclusions for each research question.";
    synthesisActionLabel = qaNeeded ? "Start quality appraisal" : "Open RQ answers";
    synthesisActionHref = qaNeeded ? "/synthesis?view=quality" : "/synthesis?view=answers";
  }

  const synthesisStep: PipelineStepSummary = {
    key: "synthesis",
    label: synthesisLabel,
    href: "/synthesis",
    status: synthesisStatus,
    badge: synthesisBadge,
    detail: synthesisDetail,
    actionLabel: synthesisActionLabel,
    actionHref: synthesisActionHref,
  };

  // ---------- 6. Reporting & PRISMA ----------
  const finalPackagesCount = input.finalEvidencePackagesCount ?? 0;
  const hasPreviousReportConfirmation = Boolean(input.reportingConfirmedAt || finalPackagesCount > 0);
  const reportingConfirmedValid = Boolean(
    isLocked &&
      input.reportingConfirmedAt &&
      input.reportingConfirmedSignature &&
      input.reportingConfirmedSignature === input.liveReportingSignature,
  );
  const reportingOutdated = Boolean(isLocked && hasPreviousReportConfirmation && !reportingConfirmedValid);
  const blockersCount = input.finalExportReadiness.blockers.length;

  let reportingStatus: PipelineStatus;
  let reportingBadge: string;
  let reportingDetail: string;
  let reportingActionLabel: string | undefined;
  let reportingActionHref: string | undefined;

  if (!isLocked) {
    reportingStatus = "blocked";
    reportingBadge = "Locked";
    reportingDetail = "Lock the protocol and complete conduct before confirming final reporting.";
    reportingActionLabel = "Complete protocol";
    reportingActionHref = "/protocol";
  } else if (reportingOutdated || (hasPreviousReportConfirmation && !input.finalExportReadiness.canExportFinal)) {
    reportingStatus = "needs_review";
    reportingBadge = "Outdated";
    reportingDetail = input.finalExportReadiness.canExportFinal
      ? "Upstream evidence, screening, or protocol changed since last reporting confirmation. Re-confirm before final export."
      : `Upstream changes introduced ${plural(blockersCount, "final-export blocker")}. Resolve and re-confirm reporting.`;
    reportingActionLabel = "Review & re-confirm reporting";
    reportingActionHref = "/reporting#reporting-confirmation";
  } else if (input.finalExportReadiness.canExportFinal && reportingConfirmedValid) {
    reportingStatus = "complete";
    reportingBadge = finalPackagesCount > 0 ? `Pkg v${finalPackagesCount}` : "Confirmed";
    reportingDetail =
      finalPackagesCount > 0
        ? `Reporting confirmed and ${plural(finalPackagesCount, "final evidence package")} archived.`
        : "Reporting confirmed and ready for final publication export or optional submission handoff.";
  } else if (input.finalExportReadiness.canExportFinal) {
    reportingStatus = "in_progress";
    reportingBadge = "Ready";
    reportingDetail = "All final-export gates pass. Confirm reporting completion to finalize this step.";
    reportingActionLabel = "Confirm reporting complete";
    reportingActionHref = "/reporting#reporting-confirmation";
  } else if (searchesStatus !== "not_started" || input.externalManuscriptsCount > 0) {
    reportingStatus = "in_progress";
    reportingBadge = `${blockersCount} pending`;
    reportingDetail = `${plural(blockersCount, "final-export blocker")} remaining before reporting can be confirmed.`;
    reportingActionLabel = "Inspect blockers";
    reportingActionHref = "/reporting";
  } else {
    reportingStatus = "not_started";
    reportingBadge = "Pending";
    reportingDetail = "PRISMA counts update automatically as you search and screen.";
    reportingActionLabel = "Open Reporting";
    reportingActionHref = "/reporting";
  }

  const reportingStep: PipelineStepSummary = {
    key: "reporting",
    label: "Reporting & PRISMA",
    href: "/reporting",
    status: reportingStatus,
    badge: reportingBadge,
    detail: reportingDetail,
    actionLabel: reportingActionLabel,
    actionHref: reportingActionHref,
  };

  const steps: PipelineStepSummary[] = [
    protocolStep,
    searchesStep,
    screeningStep,
    extractionStep,
    synthesisStep,
    reportingStep,
  ];
  const stepMap: Record<CoreStepKey, PipelineStepSummary> = {
    protocol: protocolStep,
    searches: searchesStep,
    screening: screeningStep,
    extraction: extractionStep,
    synthesis: synthesisStep,
    reporting: reportingStep,
  };

  const completedSteps = steps.filter((s) => s.status === "complete").length;
  const totalSteps = 6 as const;
  const percent = Math.round((completedSteps / totalSteps) * 100);

  // Computed current stage (independent of manager-controlled review.phase)
  const firstActive =
    steps.find((s) => s.status === "needs_review") ??
    steps.find((s) => s.status !== "complete") ??
    reportingStep;

  // Optional modules (never block completion)
  const optionalModules: OptionalModuleSummary[] = [
    {
      key: "explore",
      label: "Explore",
      href: "/explore",
      status: "optional",
      badge: input.directionsCount > 0 ? `${input.directionsCount} dir.` : "Optional",
      enabled: true,
    },
    {
      key: "topic",
      label: "Topic & Checklists",
      href: "/#topic",
      status: "optional",
      badge:
        input.topicChecklistTotal > 0
          ? `${input.topicChecklistDone}/${input.topicChecklistTotal}`
          : "Optional",
      enabled: input.features.topicCoaching,
    },
    {
      key: "landscape",
      label: "Landscape & Gaps",
      href: "/landscape",
      status: "optional",
      badge: input.gapsCount > 0 ? plural(input.gapsCount, "gap") : "Optional",
      enabled: input.features.landscapeGaps,
    },
    {
      key: "manuscript",
      label: "Manuscript & Venues",
      href: "/manuscript",
      status: "optional",
      badge: input.inAppManuscriptHasContent || input.externalManuscriptsCount > 0 ? "Draft" : "Optional",
      enabled: input.features.manuscriptWorkspace,
    },
    {
      key: "manage",
      label: "Manage records",
      href: "/manage",
      status: "optional",
      badge: "Tools",
      enabled: input.features.recordManager,
    },
  ];

  // Guided Recommended Next advancing through all 6 stages
  let recommendedNext: RecommendedNextAction;
  if (!isLocked && input.hasActiveProtocolImport) {
    recommendedNext = {
      label: "Verify imported protocol",
      href: "/protocol/import",
      detail: "Review critical imported protocol fields before locking.",
    };
  } else if (!isLocked && input.startingPoint === "idea" && input.questionsCount === 0 && input.directionsCount <= 1) {
    recommendedNext = {
      label: "Explore literature & directions",
      href: "/explore",
      detail: "Clarify your topic and candidate directions before finalizing the protocol.",
    };
  } else if (!isLocked && !input.protocolReadiness.canLock) {
    recommendedNext = {
      label: "Complete protocol readiness",
      href: "/protocol?view=readiness",
      detail: protocolDetail,
    };
  } else if (!isLocked) {
    recommendedNext = {
      label: "Review and lock protocol",
      href: "/protocol",
      detail: "All required checks passed. Lock the protocol to start formal searches.",
    };
  } else if (hasUnreviewedAmendment) {
    recommendedNext = {
      label: "Review protocol amendment impact",
      href: "/protocol#amendment-review",
      detail: protocolDetail,
    };
  } else if (searchesStatus !== "complete") {
    recommendedNext = {
      label: searchesActionLabel ?? "Complete formal searches",
      href: searchesActionHref ?? "/searches",
      detail: searchesDetail,
    };
  } else if (screeningStatus !== "complete") {
    recommendedNext = {
      label: screeningActionLabel ?? "Continue screening",
      href: screeningActionHref ?? "/screening",
      detail: screeningDetail,
    };
  } else if (extractionStatus !== "complete") {
    recommendedNext = {
      label: extractionActionLabel ?? "Complete extraction",
      href: extractionActionHref ?? "/studies?sheet=extraction&pool=included",
      detail: extractionDetail,
    };
  } else if (synthesisStatus !== "complete") {
    recommendedNext = {
      label: synthesisActionLabel ?? "Complete quality & synthesis",
      href: synthesisActionHref ?? "/synthesis",
      detail: synthesisDetail,
    };
  } else if (reportingStatus !== "complete") {
    recommendedNext = {
      label: reportingActionLabel ?? "Confirm reporting complete",
      href: reportingActionHref ?? "/reporting#reporting-confirmation",
      detail: reportingDetail,
    };
  } else {
    recommendedNext = {
      label: "Reporting complete · View evidence packages",
      href: "/reporting#evidence-packages",
      detail: "All 6 core SLR steps are complete. Export or hand off to Submissions whenever ready.",
    };
  }

  return {
    steps,
    stepMap,
    optionalModules,
    completedSteps,
    totalSteps,
    percent,
    computedStage: { key: firstActive.key, label: firstActive.label },
    hasUnreviewedAmendment,
    latestAmendment: input.latestAmendment,
    reportingOutdated,
    searchesConfirmationInvalidated,
    recommendedNext,
  };
}

export function getStageFooterModel(
  summary: ReviewPipelineSummary,
  stepKey: CoreStepKey,
): {
  step: PipelineStepSummary;
  prev: PipelineStepSummary | null;
  next: PipelineStepSummary | null;
  primaryLabel: string;
  primaryHref: string;
} {
  const idx = summary.steps.findIndex((s) => s.key === stepKey);
  const step = summary.steps[idx] ?? summary.stepMap[stepKey];
  const prev = idx > 0 ? summary.steps[idx - 1] : null;
  const next = idx >= 0 && idx < summary.steps.length - 1 ? summary.steps[idx + 1] : null;

  if (step.status === "complete") {
    if (next) {
      return {
        step,
        prev,
        next,
        primaryLabel: `Continue to ${next.label} →`,
        primaryHref: next.href,
      };
    }
    return {
      step,
      prev,
      next: null,
      primaryLabel: "View evidence packages →",
      primaryHref: "/reporting#evidence-packages",
    };
  }

  return {
    step,
    prev,
    next,
    primaryLabel: step.actionLabel ? `${step.actionLabel} →` : next ? `Continue to ${next.label} →` : "Review Overview →",
    primaryHref: step.actionHref ?? next?.href ?? "",
  };
}
