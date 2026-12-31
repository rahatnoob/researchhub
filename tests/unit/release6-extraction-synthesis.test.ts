import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareDualExtractionObservations,
  evaluateFinalExportReadiness,
  hasExtractionValueChanged,
  isQualityCriterionApplicable,
  summarizeStudyExtractionVerification,
} from "../../src/lib/extraction-verification";
import { renderQualitySvg, summarizeQualityAssessments } from "../../src/lib/review-synthesis";

describe("Release 6 — Dual extraction condition-aware comparison", () => {
  it("reports agreement when value, unit, and condition match", () => {
    const cmp = compareDualExtractionObservations(
      { value: "0.12", unit: "m RMSE", conditionNote: "EuRoC MH_01" },
      { value: " 0.12 ", unit: "m  rmse", conditionNote: "euroc mh_01" },
    );
    assert.equal(cmp.kind, "agreed");
  });

  it("classifies differing experimental conditions as distinct_conditions (not a conflict)", () => {
    const cmp = compareDualExtractionObservations(
      { value: "0.12", unit: "m RMSE", conditionNote: "EuRoC MH_01" },
      { value: "0.18", unit: "m RMSE", conditionNote: "EuRoC V1_01" },
    );
    assert.equal(cmp.kind, "distinct_conditions");
  });

  it("flags value mismatch under matching conditions as discrepancy", () => {
    const cmp = compareDualExtractionObservations(
      { value: "25", unit: "ms", conditionNote: "EuRoC MH_01" },
      { value: "31", unit: "ms", conditionNote: "EuRoC MH_01" },
    );
    assert.equal(cmp.kind, "discrepancy");
  });

  it("flags unit mismatch under unspecified conditions as discrepancy", () => {
    const cmp = compareDualExtractionObservations(
      { value: "25", unit: "ms" },
      { value: "25", unit: "s" },
    );
    assert.equal(cmp.kind, "discrepancy");
  });
});

describe("Release 6 — Design-specific quality appraisal summaries", () => {
  it("excludes flight experiment from simulation realism denominator and missing counts", () => {
    const criteria = [
      { id: "c-shared", code: "QA1", question: "Methodological clarity", applicableDesigns: [] },
      {
        id: "c-sim",
        code: "QA2",
        question: "Simulation realism",
        applicableDesigns: ["simulation"],
      },
    ];
    const studyIds = ["st-sim", "st-flight"];
    const designs = new Map<string, string | null>([
      ["st-sim", "simulation"],
      ["st-flight", "experimental_flight"],
    ]);
    const assessments = [
      { studyId: "st-sim", criterionId: "c-shared", judgment: "yes" as const },
      { studyId: "st-flight", criterionId: "c-shared", judgment: "unclear" as const },
      { studyId: "st-sim", criterionId: "c-sim", judgment: "yes" as const },
    ];

    assert.equal(isQualityCriterionApplicable([], "experimental_flight"), true);
    assert.equal(isQualityCriterionApplicable(["simulation"], "simulation"), true);
    assert.equal(isQualityCriterionApplicable(["simulation"], "experimental_flight"), false);
    assert.equal(isQualityCriterionApplicable(["simulation"], null), false);

    const summary = summarizeQualityAssessments(criteria, studyIds, assessments, designs);
    assert.equal(summary[0].total, 2);
    assert.equal(summary[0].yes, 1);
    assert.equal(summary[0].unclear, 1);
    assert.equal(summary[0].unassessed, 0);
    assert.equal(summary[0].notApplicableByDesign, 0);

    assert.equal(summary[1].total, 1);
    assert.equal(summary[1].yes, 1);
    assert.equal(summary[1].unassessed, 0);
    assert.equal(summary[1].notApplicableByDesign, 1);

    const svg = renderQualitySvg(summary, "Included studies");
    assert.ok(svg.includes("100% Yes (1/1 appl.)"));
  });

  it("handles zero applicable studies gracefully in summary and SVG", () => {
    const summary = summarizeQualityAssessments(
      [{ id: "c-sim", code: "QA9", question: "Simulation realism", applicableDesigns: ["simulation"] }],
      ["st-flight"],
      [],
      new Map([["st-flight", "experimental_flight"]]),
    );
    assert.equal(summary[0].total, 0);
    assert.equal(summary[0].unassessed, 0);
    assert.equal(summary[0].notApplicableByDesign, 1);
    assert.ok(renderQualitySvg(summary).includes("No applicable studies"));
  });
});

describe("Release 6 — Verification summaries, material change & export gate", () => {
  it("computes outstanding counts accurately per verification mode", () => {
    const values = [
      { status: "extracted", isPilot: true, verificationStatus: "unverified" },
      { status: "nr", isPilot: false, verificationStatus: "verified" },
      { status: "empty", isPilot: false, verificationStatus: "unverified" },
    ];
    const observations = [
      { fieldId: "f1", value: "0.12", unit: "m", conditionNote: "MH_01", reconciledAt: null },
      { fieldId: "f1", value: "0.18", unit: "m", conditionNote: "V1_01", reconciledAt: null },
      { fieldId: "f2", value: "25", unit: "ms", conditionNote: "MH_01", reconciledAt: null },
      { fieldId: "f2", value: "31", unit: "ms", conditionNote: "MH_01", reconciledAt: null },
      { fieldId: "f3", value: "10", unit: "W", conditionNote: "bench", reconciledAt: null },
    ];

    assert.equal(summarizeStudyExtractionVerification("single", values, observations).outstandingCount, 0);
    const second = summarizeStudyExtractionVerification("second_reviewer", values, observations);
    assert.equal(second.nonEmptyCount, 2);
    assert.equal(second.pilotCount, 1);
    assert.equal(second.verifiedCount, 1);
    assert.equal(second.outstandingCount, 1);

    const dual = summarizeStudyExtractionVerification("dual_independent", values, observations);
    assert.equal(dual.dualDistinctConditionsCount, 1);
    assert.equal(dual.dualDiscrepancyCount, 1);
    assert.equal(dual.dualAwaitingSecondCount, 1);
    assert.equal(dual.outstandingCount, 2);
  });

  it("detects material extraction changes while ignoring pilot-only toggles", () => {
    const base = {
      status: "extracted",
      value: "0.12",
      unit: "m RMSE",
      conditionNote: "EuRoC",
      sourceLocation: "Table I",
      pdfVersionId: null,
    };
    assert.equal(hasExtractionValueChanged(base, { ...base }), false);
    assert.equal(hasExtractionValueChanged(base, { ...base, value: "0.15" }), true);
    assert.equal(hasExtractionValueChanged(base, { ...base, status: "nr", value: null }), true);
    assert.equal(hasExtractionValueChanged(base, { ...base, conditionNote: "TUM" }), true);
  });

  it("blocks final export when unresolved impact findings or answers exist", () => {
    const blocked = evaluateFinalExportReadiness({ unresolvedImpactFindings: 2, unresolvedImpactAnswers: 1 });
    assert.equal(blocked.canExportFinal, false);
    assert.equal(blocked.blockers.length, 2);
    assert.equal(blocked.blockers[0].code, "impact_findings");
    assert.equal(blocked.blockers[1].code, "impact_answers");

    const ready = evaluateFinalExportReadiness({ unresolvedImpactFindings: 0, unresolvedImpactAnswers: 0 });
    assert.equal(ready.canExportFinal, true);
    assert.equal(ready.blockers.length, 0);
  });
});
