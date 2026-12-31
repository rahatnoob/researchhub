import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderPrismaSvg, type PrismaCounts } from "../../src/lib/prisma";
import {
  computePrismaEvidenceAvailability,
  evaluateComprehensiveFinalExportReadiness,
  reconcilePrismaCounts,
} from "../../src/lib/reporting";

function basePrismaCounts(overrides: Partial<PrismaCounts> = {}): PrismaCounts {
  return {
    automationRemoved: 2,
    otherRemoved: 1,
    registerCount: 0,
    citationCount: 1,
    manualCount: 0,
    dbRecordsIdentified: 20,
    dbDuplicatesRemoved: 5,
    dbRecordsScreened: 12,
    dbExcludedTA: 7,
    dbReportsSought: 5,
    dbReportsNotRetrieved: 1,
    dbReportsAssessed: 4,
    dbExcludedFT: 2,
    dbExclusionReasons: [],
    dbIncluded: 2,
    otherRecordsIdentified: 1,
    otherExcludedTA: 0,
    otherReportsSought: 1,
    otherReportsNotRetrieved: 0,
    otherReportsAssessed: 1,
    otherExcludedFT: 0,
    otherExclusionReasons: [],
    otherIncluded: 1,
    totalIncluded: 3,
    exploratoryCount: 0,
    backgroundOnlyCount: 0,
    pendingTACount: 0,
    pendingFTCount: 0,
    ...overrides,
  };
}

describe("Release 7 — PRISMA reconciliation", () => {
  it("passes when identification, pre-screening removals, screening, and full-text flows balance", () => {
    const res = reconcilePrismaCounts(basePrismaCounts(), [
      { recordsRetrieved: 20, duplicatesRemoved: 5, automationRemoved: 2, otherRemoved: 1 },
    ]);
    assert.equal(res.reconciled, true);
    assert.equal(res.discrepancies.length, 0);
    assert.equal(res.checks.length, 5);
  });

  it("flags DB identification mismatch and pending formal screening records", () => {
    const res = reconcilePrismaCounts(
      basePrismaCounts({ dbRecordsScreened: 10, pendingTACount: 2, pendingFTCount: 1, totalIncluded: 0 }),
      [{ recordsRetrieved: 20, duplicatesRemoved: 5, automationRemoved: 2, otherRemoved: 1 }],
    );
    assert.equal(res.reconciled, false);
    const keys = res.discrepancies.map((d) => d.key);
    assert.ok(keys.includes("db_identification_balance"));
    assert.ok(keys.includes("screening_completion"));
    assert.ok(keys.includes("included_studies_present"));
  });

  it("allows empty review database balance when zero formal searches and zero screened records exist", () => {
    const res = reconcilePrismaCounts(
      basePrismaCounts({
        dbRecordsIdentified: 0,
        dbDuplicatesRemoved: 0,
        automationRemoved: 0,
        otherRemoved: 0,
        dbRecordsScreened: 0,
        dbExcludedTA: 0,
        dbReportsSought: 0,
        dbReportsNotRetrieved: 0,
        dbReportsAssessed: 0,
        dbExcludedFT: 0,
        dbIncluded: 0,
        otherRecordsIdentified: 0,
        otherReportsSought: 0,
        otherReportsAssessed: 0,
        otherIncluded: 0,
        totalIncluded: 0,
      }),
      [],
    );
    const dbBal = res.checks.find((c) => c.key === "db_identification_balance");
    assert.equal(dbBal?.passed, true);
    assert.equal(res.reconciled, false); // totalIncluded === 0
  });

  it("explains excess imported database records when formal searches report zero hits", () => {
    const res = reconcilePrismaCounts(
      basePrismaCounts({
        dbRecordsIdentified: 1,
        dbDuplicatesRemoved: 0,
        automationRemoved: 0,
        otherRemoved: 0,
        dbRecordsScreened: 1,
      }),
      [{ recordsRetrieved: 0, duplicatesRemoved: 0, automationRemoved: 0, otherRemoved: 0 }],
    );
    const dbBal = res.checks.find((c) => c.key === "db_identification_balance");
    assert.equal(dbBal?.passed, false);
    assert.match(dbBal?.detail ?? "", /0 retrieved in formal searches/);
    assert.match(dbBal?.detail ?? "", /1 more than logged/);
    assert.doesNotMatch(dbBal?.detail ?? "", /1 identified/);
  });
});

describe("Release 7 — Comprehensive final-export readiness", () => {
  const clearInput = {
    protocolLockedAt: "2026-12-29T00:00:00.000Z",
    protocolMissingRequiredLabels: [],
    pendingScreeningCount: 0,
    screeningConflictCount: 0,
    openEscalationsCount: 0,
    unresolvedImpactFindings: 0,
    unresolvedImpactAnswers: 0,
  };

  it("allows final export when all prerequisites pass", () => {
    const res = evaluateComprehensiveFinalExportReadiness(clearInput);
    assert.equal(res.canExportFinal, true);
    assert.equal(res.blockers.length, 0);
    assert.equal(res.exportLabel, "Final · Included studies");
    assert.equal(res.filenameSuffix, "");
  });

  it("blocks when protocol is unlocked and does not duplicate core-incomplete blocker", () => {
    const res = evaluateComprehensiveFinalExportReadiness({
      ...clearInput,
      protocolLockedAt: null,
      protocolMissingRequiredLabels: ["Search strategy"],
    });
    assert.equal(res.canExportFinal, false);
    assert.deepEqual(
      res.blockers.map((b) => b.code),
      ["protocol_unlocked"],
    );
    assert.equal(res.filenameSuffix, "-draft");
  });

  it("reports legacy incomplete protocol core, screening, conflict, escalation, and impact blockers together", () => {
    const res = evaluateComprehensiveFinalExportReadiness({
      ...clearInput,
      protocolMissingRequiredLabels: ["Evidence plan per question", "Search strategy"],
      pendingScreeningCount: 3,
      screeningConflictCount: 1,
      openEscalationsCount: 2,
      unresolvedImpactFindings: 4,
      unresolvedImpactAnswers: 1,
    });
    assert.equal(res.canExportFinal, false);
    assert.deepEqual(
      res.blockers.map((b) => b.code),
      [
        "protocol_core_incomplete",
        "screening_pending",
        "screening_conflicts",
        "screening_escalations",
        "impact_findings",
        "impact_answers",
      ],
    );
    assert.match(res.blockers[0].message, /Evidence plan per question, Search strategy/);
  });
});

describe("Release 7 — Evidence availability & draft SVG labeling", () => {
  it("separates available live evidence from missing reporting metadata", () => {
    const map = computePrismaEvidenceAvailability({
      questionsCount: 2,
      inclusionCount: 3,
      exclusionCount: 2,
      formalSearchesCount: 2,
      screeningMode: "dual_blind",
      extractionFieldsCount: 5,
      qualityCriteriaCount: 8,
      qualityAssessmentsCount: 8,
      findingsCount: 3,
      answersCount: 2,
      excludedFTCount: 4,
      includedCount: 5,
      protocolChangesCount: 1,
      hasRegistration: true,
      hasFunding: false,
      hasConflicts: true,
      hasAvailability: false,
    });
    assert.equal(map.prisma_4.available, true);
    assert.equal(map.prisma_8.summary, "Screening mode: dual-blind");
    assert.equal(map.prisma_24.available, true);
    assert.equal(map.prisma_25.available, false);
    assert.equal(map.prisma_27.available, false);
  });

  it("renders scope/draft badge visibly on PRISMA 2020 SVG title bar", () => {
    const draftSvg = renderPrismaSvg(basePrismaCounts(), "Draft · Incomplete review");
    assert.ok(draftSvg.includes("PRISMA 2020 Flow Diagram — Draft · Incomplete review"));

    const finalSvg = renderPrismaSvg(basePrismaCounts(), "Final · Included studies");
    assert.ok(finalSvg.includes("PRISMA 2020 Flow Diagram — Final · Included studies"));

    const plainSvg = renderPrismaSvg(basePrismaCounts());
    assert.ok(plainSvg.includes(">PRISMA 2020 Flow Diagram</text>"));
  });
});
