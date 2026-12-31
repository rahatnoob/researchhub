// =============================================================
// PRISMA RECONCILIATION, EVIDENCE AVAILABILITY & FINAL EXPORT
// READINESS (Release 7 — Screens 19 & 20)
// Pure, browser-safe module (NO "server-only", next/*, or react).
// =============================================================

import type { PrismaCounts } from "./prisma";

export type PrismaReconciliationCheck = {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
};

export type PrismaReconciliationResult = {
  reconciled: boolean;
  checks: PrismaReconciliationCheck[];
  discrepancies: PrismaReconciliationCheck[];
};

export function reconcilePrismaCounts(
  counts: PrismaCounts,
  formalSearches: readonly {
    recordsRetrieved: number;
    duplicatesRemoved: number;
    automationRemoved?: number | null;
    otherRemoved?: number | null;
  }[],
): PrismaReconciliationResult {
  const retrievedSum = formalSearches.reduce((sum, s) => sum + Math.max(0, s.recordsRetrieved), 0);
  const removedSum =
    counts.dbDuplicatesRemoved + counts.automationRemoved + counts.otherRemoved;
  const expectedScreened = Math.max(0, retrievedSum - removedSum);
  const dbBalancePassed =
    retrievedSum >= counts.dbRecordsScreened + removedSum
      ? expectedScreened === counts.dbRecordsScreened
      : formalSearches.length === 0 && counts.dbRecordsScreened === 0;
  let dbBalanceDetail: string;
  if (
    retrievedSum < counts.dbRecordsScreened + removedSum &&
    !(formalSearches.length === 0 && counts.dbRecordsScreened === 0)
  ) {
    if (removedSum > retrievedSum) {
      dbBalanceDetail = `${retrievedSum} retrieved in formal searches is fewer than ${removedSum} pre-screening removals (${counts.dbDuplicatesRemoved} dup, ${counts.automationRemoved} auto, ${counts.otherRemoved} other) plus ${counts.dbRecordsScreened} imported database record${counts.dbRecordsScreened === 1 ? "" : "s"}`;
    } else {
      const excess = counts.dbRecordsScreened - expectedScreened;
      dbBalanceDetail = `${retrievedSum} retrieved in formal searches − ${removedSum} removed pre-screening (${counts.dbDuplicatesRemoved} dup, ${counts.automationRemoved} auto, ${counts.otherRemoved} other) = ${expectedScreened} expected, but ${counts.dbRecordsScreened} database record${counts.dbRecordsScreened === 1 ? "" : "s"} imported (${excess} more than logged)`;
    }
  } else {
    dbBalanceDetail = `${retrievedSum} identified − ${removedSum} removed pre-screening (${counts.dbDuplicatesRemoved} dup, ${counts.automationRemoved} auto, ${counts.otherRemoved} other) = ${expectedScreened} expected vs. ${counts.dbRecordsScreened} screened`;
  }

  const checks: PrismaReconciliationCheck[] = [
    {
      key: "db_identification_balance",
      label: "Database identification vs. screened",
      passed: dbBalancePassed,
      detail: dbBalanceDetail,
    },
    {
      key: "screening_completion",
      label: "Formal screening completion",
      passed: counts.pendingTACount === 0 && counts.pendingFTCount === 0,
      detail:
        counts.pendingTACount === 0 && counts.pendingFTCount === 0
          ? "All formal records have a decision or are marked unretrieved."
          : `${counts.pendingTACount} awaiting title/abstract · ${counts.pendingFTCount} awaiting full-text decision.`,
    },
    {
      key: "db_ft_balance",
      label: "Database full-text flow balance",
      passed:
        counts.dbReportsSought === counts.dbReportsNotRetrieved + counts.dbReportsAssessed &&
        counts.dbReportsAssessed >= counts.dbExcludedFT + counts.dbIncluded,
      detail: `${counts.dbReportsSought} sought = ${counts.dbReportsNotRetrieved} not retrieved + ${counts.dbReportsAssessed} assessed (${counts.dbExcludedFT} excluded, ${counts.dbIncluded} included).`,
    },
    {
      key: "other_ft_balance",
      label: "Other methods full-text flow balance",
      passed:
        counts.otherReportsSought === counts.otherReportsNotRetrieved + counts.otherReportsAssessed &&
        counts.otherReportsAssessed >= counts.otherExcludedFT + counts.otherIncluded,
      detail: `${counts.otherReportsSought} sought = ${counts.otherReportsNotRetrieved} not retrieved + ${counts.otherReportsAssessed} assessed (${counts.otherExcludedFT} excluded, ${counts.otherIncluded} included).`,
    },
    {
      key: "included_studies_present",
      label: "Included studies identified",
      passed: counts.totalIncluded > 0,
      detail:
        counts.totalIncluded > 0
          ? `${counts.totalIncluded} included report${counts.totalIncluded === 1 ? "" : "s"} in final synthesis.`
          : "No formally included studies yet.",
    },
  ];

  const discrepancies = checks.filter((c) => !c.passed);
  return {
    reconciled: discrepancies.length === 0,
    checks,
    discrepancies,
  };
}

export type EvidenceAvailabilityInput = {
  questionsCount: number;
  inclusionCount: number;
  exclusionCount: number;
  formalSearchesCount: number;
  screeningMode: string;
  extractionFieldsCount: number;
  qualityCriteriaCount: number;
  qualityAssessmentsCount: number;
  findingsCount: number;
  answersCount: number;
  excludedFTCount: number;
  includedCount: number;
  protocolChangesCount: number;
  hasRegistration: boolean;
  hasFunding: boolean;
  hasConflicts: boolean;
  hasAvailability: boolean;
};

export type EvidenceAvailability = { available: boolean; summary: string };

/**
 * Separates live research evidence available inside ResearchHub from
 * confirmed reporting locations in an external manuscript version.
 */
export function computePrismaEvidenceAvailability(
  input: EvidenceAvailabilityInput,
): Record<string, EvidenceAvailability> {
  const mk = (available: boolean, summary: string): EvidenceAvailability => ({ available, summary });
  const map: Record<string, EvidenceAvailability> = {
    prisma_4: mk(input.questionsCount > 0, `${input.questionsCount} RQ${input.questionsCount === 1 ? "" : "s"} logged`),
    prisma_5: mk(
      input.inclusionCount > 0 && input.exclusionCount > 0,
      `${input.inclusionCount} IC / ${input.exclusionCount} EC defined`,
    ),
    prisma_6: mk(
      input.formalSearchesCount > 0,
      `${input.formalSearchesCount} formal search run${input.formalSearchesCount === 1 ? "" : "s"}`,
    ),
    prisma_7: mk(
      input.formalSearchesCount > 0,
      `${input.formalSearchesCount} full quer${input.formalSearchesCount === 1 ? "y" : "ies"} stored`,
    ),
    prisma_8: mk(true, `Screening mode: ${input.screeningMode === "dual_blind" ? "dual-blind" : "single reviewer"}`),
    prisma_9: mk(
      input.extractionFieldsCount > 0,
      `${input.extractionFieldsCount} extraction field${input.extractionFieldsCount === 1 ? "" : "s"}`,
    ),
    prisma_11: mk(
      input.qualityCriteriaCount > 0,
      `${input.qualityCriteriaCount} quality criteri${input.qualityCriteriaCount === 1 ? "on" : "a"}`,
    ),
    prisma_16: mk(input.formalSearchesCount > 0, "Live PRISMA 2020 counts computed"),
    prisma_16b: mk(
      input.excludedFTCount > 0,
      `${input.excludedFTCount} full-text exclusion${input.excludedFTCount === 1 ? "" : "s"} logged`,
    ),
    prisma_17: mk(
      input.includedCount > 0,
      `${input.includedCount} included stud${input.includedCount === 1 ? "y" : "ies"}`,
    ),
    prisma_18: mk(
      input.qualityAssessmentsCount > 0,
      `${input.qualityAssessmentsCount} quality judgment${input.qualityAssessmentsCount === 1 ? "" : "s"}`,
    ),
    prisma_19: mk(
      input.findingsCount > 0 || input.includedCount > 0,
      `${input.findingsCount} structured finding${input.findingsCount === 1 ? "" : "s"}`,
    ),
    prisma_22: mk(
      input.answersCount > 0,
      `${input.answersCount} RQ certainty rating${input.answersCount === 1 ? "" : "s"}`,
    ),
    prisma_24: mk(input.hasRegistration, input.hasRegistration ? "Registry details stored" : "Not registered yet"),
    prisma_24c: mk(
      input.protocolChangesCount > 0,
      `${input.protocolChangesCount} logged amendment${input.protocolChangesCount === 1 ? "" : "s"}`,
    ),
    prisma_25: mk(input.hasFunding, input.hasFunding ? "Funding note recorded" : "Draft funding note missing"),
    prisma_26: mk(input.hasConflicts, input.hasConflicts ? "Conflicts note recorded" : "Conflicts note missing"),
    prisma_27: mk(
      input.hasAvailability,
      input.hasAvailability ? "Data availability note recorded" : "Availability note missing",
    ),
  };
  return map;
}

export type ComprehensiveFinalExportBlockerCode =
  | "protocol_unlocked"
  | "protocol_core_incomplete"
  | "screening_pending"
  | "screening_conflicts"
  | "screening_escalations"
  | "extraction_pilot_pending"
  | "extraction_verification_pending"
  | "impact_findings"
  | "impact_answers"
  | "findings_without_sources"
  | "prisma_unreconciled";

export type ComprehensiveFinalExportBlocker = {
  code: ComprehensiveFinalExportBlockerCode;
  count: number;
  message: string;
  href: string;
};

export function buildPrismaDiscrepancySignature(
  discrepancies: readonly Pick<PrismaReconciliationCheck, "key" | "detail">[],
): string {
  if (discrepancies.length === 0) return "";
  return [...discrepancies]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((d) => `${d.key}:${d.detail}`)
    .join("|");
}

export type ComprehensiveFinalExportInput = {
  protocolLockedAt: Date | string | null;
  protocolMissingRequiredLabels: readonly string[];
  pendingScreeningCount: number;
  screeningConflictCount: number;
  openEscalationsCount: number;
  unresolvedImpactFindings: number;
  unresolvedImpactAnswers: number;
  findingsWithoutSourcesCount?: number;
  pilotExtractionCount?: number;
  unverifiedExtractionCount?: number;
  prismaDiscrepanciesCount?: number;
  prismaDiscrepancySummary?: string;
  prismaDiscrepancySignature?: string;
  prismaExceptionNote?: string | null;
  prismaExceptionSignature?: string | null;
  includedStudiesCount?: number;
};

export type ComprehensiveFinalExportReadiness = {
  canExportFinal: boolean;
  blockers: ComprehensiveFinalExportBlocker[];
  exportLabel: string;
  filenameSuffix: string;
};

export function evaluateComprehensiveFinalExportReadiness(
  input: ComprehensiveFinalExportInput,
): ComprehensiveFinalExportReadiness {
  const blockers: ComprehensiveFinalExportBlocker[] = [];

  if (!input.protocolLockedAt) {
    blockers.push({
      code: "protocol_unlocked",
      count: 1,
      message: "Lock the formal review protocol before exporting a final publication package.",
      href: "/protocol",
    });
  } else if (input.protocolMissingRequiredLabels.length > 0) {
    blockers.push({
      code: "protocol_core_incomplete",
      count: input.protocolMissingRequiredLabels.length,
      message: `Complete ${input.protocolMissingRequiredLabels.length} upgraded protocol core check${input.protocolMissingRequiredLabels.length === 1 ? "" : "s"}: ${input.protocolMissingRequiredLabels.join(", ")}.`,
      href: "/protocol?view=readiness",
    });
  }

  if (input.pendingScreeningCount > 0) {
    blockers.push({
      code: "screening_pending",
      count: input.pendingScreeningCount,
      message: `${input.pendingScreeningCount} formal record${input.pendingScreeningCount === 1 ? "" : "s"} still pending screening decision.`,
      href: "/screening",
    });
  }

  if (input.screeningConflictCount > 0) {
    blockers.push({
      code: "screening_conflicts",
      count: input.screeningConflictCount,
      message: `${input.screeningConflictCount} unresolved screening conflict${input.screeningConflictCount === 1 ? "" : "s"}.`,
      href: "/screening?view=conflicts",
    });
  }

  if (input.openEscalationsCount > 0) {
    blockers.push({
      code: "screening_escalations",
      count: input.openEscalationsCount,
      message: `${input.openEscalationsCount} open protocol / retrieval escalation${input.openEscalationsCount === 1 ? "" : "s"}.`,
      href: "/screening?view=conflicts",
    });
  }

  if (input.unresolvedImpactFindings > 0) {
    blockers.push({
      code: "impact_findings",
      count: input.unresolvedImpactFindings,
      message: `${input.unresolvedImpactFindings} structured finding${input.unresolvedImpactFindings === 1 ? "" : "s"} require${input.unresolvedImpactFindings === 1 ? "s" : ""} impact review after upstream changes.`,
      href: "/synthesis?view=answers#impact-review",
    });
  }

  if (input.unresolvedImpactAnswers > 0) {
    blockers.push({
      code: "impact_answers",
      count: input.unresolvedImpactAnswers,
      message: `${input.unresolvedImpactAnswers} overall RQ answer${input.unresolvedImpactAnswers === 1 ? "" : "s"} require${input.unresolvedImpactAnswers === 1 ? "s" : ""} impact review after upstream changes.`,
      href: "/synthesis?view=answers#impact-review",
    });
  }

  const pilotCount = input.pilotExtractionCount ?? 0;
  if (pilotCount > 0) {
    blockers.push({
      code: "extraction_pilot_pending",
      count: pilotCount,
      message: `${pilotCount} pilot extraction value${pilotCount === 1 ? "" : "s"} on included studies must be graduated before final export.`,
      href: "/studies?sheet=extraction&pool=included",
    });
  }

  const unverifiedCount = input.unverifiedExtractionCount ?? 0;
  if (unverifiedCount > 0) {
    blockers.push({
      code: "extraction_verification_pending",
      count: unverifiedCount,
      message: `${unverifiedCount} extraction value${unverifiedCount === 1 ? "" : "s"} or dual pair${unverifiedCount === 1 ? "" : "s"} on included studies require verification or reconciliation before final export.`,
      href: "/studies?sheet=extraction&pool=included",
    });
  }

  const unsourcedFindings = input.findingsWithoutSourcesCount ?? 0;
  if (unsourcedFindings > 0) {
    blockers.push({
      code: "findings_without_sources",
      count: unsourcedFindings,
      message: `${unsourcedFindings} structured finding${unsourcedFindings === 1 ? " has" : "s have"} zero linked evidence sources.`,
      href: "/synthesis?view=answers",
    });
  }

  const prismaDiscrepancies = input.prismaDiscrepanciesCount ?? 0;
  const hasNote = Boolean(input.prismaExceptionNote && input.prismaExceptionNote.trim().length >= 10);
  const signatureMatches = Boolean(
    input.prismaDiscrepancySignature &&
      input.prismaExceptionSignature &&
      input.prismaExceptionSignature === input.prismaDiscrepancySignature,
  );
  const hasValidException = hasNote && signatureMatches;
  if (prismaDiscrepancies > 0 && !hasValidException) {
    const emptyReview = (input.includedStudiesCount ?? 1) === 0;
    const isStale = hasNote && !signatureMatches;
    blockers.push({
      code: "prisma_unreconciled",
      count: prismaDiscrepancies,
      message: isStale
        ? emptyReview
          ? "Previous PRISMA exception no longer applies because the review has zero formally included studies. Complete selection or document a fresh empty-review exception."
          : "Previous PRISMA reconciliation exception no longer matches current discrepancies — review changed counts and re-confirm or reconcile."
        : emptyReview
          ? "No formally included studies yet — complete study selection or document an empty-review exception before final export."
          : `PRISMA 2020 counts have ${prismaDiscrepancies} discrepanc${prismaDiscrepancies === 1 ? "y" : "ies"}${input.prismaDiscrepancySummary ? ` (${input.prismaDiscrepancySummary})` : ""}. Reconcile counts or document an exception.`,
      href: "/reporting#prisma-reconciliation",
    });
  }

  const canExportFinal = blockers.length === 0;
  return {
    canExportFinal,
    blockers,
    exportLabel: canExportFinal ? "Final · Included studies" : "Draft · Working export",
    filenameSuffix: canExportFinal ? "" : "-draft",
  };
}
