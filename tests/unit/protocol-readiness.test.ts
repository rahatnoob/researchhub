import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractProtocolDraftFromText,
  parseMultilineProtocolItems,
  summarizeProtocolImport,
} from "../../src/lib/protocol-import";
import {
  evaluateLegacyProtocolUpgrade,
  evaluateProtocolReadiness,
  formatProtocolLockError,
} from "../../src/lib/protocol-readiness";
import { summarizeGapVerification } from "../../src/lib/extraction-templates";

const completeInput = {
  topic: "Evaluating lightweight visual-inertial odometry on micro UAVs",
  objective: "Compare accuracy, latency, and energy reporting across VIO architectures.",
  objectivesCount: 1,
  questions: [
    { id: "rq1", code: "RQ1", evidencePlan: "Extract method taxonomy and sensors." },
    { id: "rq2", code: "RQ2", evidencePlan: "Extract latency, memory, and power metrics." },
  ],
  inclusionCount: 2,
  exclusionCount: 2,
  searchStrategyNotes: "Boolean terms covering UAV AND VIO piloted on IEEE Xplore.",
  plannedDatabases: "IEEE Xplore, Scopus, Web of Science",
  screeningMode: "dual_blind",
  qualityPlan: "Apply QA1–QA8 engineering appraisal rubric.",
  qualityJustification: null,
  synthesisPlan: "Structured narrative synthesis and comparative matrix.",
  synthesisRationale: null,
  extractionFieldsCount: 10,
  searchesCount: 1,
  topicApprovedAt: new Date("2026-12-01T00:00:00Z"),
  registryName: "OSF Registries",
  registryId: "osf-123",
  registryUrl: "https://osf.io/123",
  unverifiedCriticalImportCount: 0,
};

test("evaluateProtocolReadiness passes all required checks when complete", () => {
  const result = evaluateProtocolReadiness(completeInput);
  assert.equal(result.canLock, true);
  assert.equal(result.requiredTotal, 10);
  assert.equal(result.requiredPassed, 10);
  assert.equal(formatProtocolLockError(result), null);
  assert.equal(result.recommended.length, 3);
  assert.equal(result.optional.length, 1);
});

test("evaluateProtocolReadiness enforces RQ evidence plans, databases, quality justification, and import verification", () => {
  const missing = evaluateProtocolReadiness({
    ...completeInput,
    questions: [{ id: "rq1", code: "RQ1", evidencePlan: "" }],
    plannedDatabases: "",
    qualityPlan: "",
    qualityJustification: "",
    unverifiedCriticalImportCount: 2,
  });
  assert.equal(missing.canLock, false);
  const keys = missing.missingRequired.map((c) => c.key);
  assert.ok(keys.includes("rq_evidence_plans"));
  assert.ok(keys.includes("planned_databases"));
  assert.ok(keys.includes("quality_plan"));
  assert.ok(keys.includes("protocol_import_verification"));
  assert.ok(formatProtocolLockError(missing)?.includes("required protocol check"));

  // Justification for omitting quality appraisal satisfies section 08
  const justified = evaluateProtocolReadiness({
    ...completeInput,
    qualityPlan: "",
    qualityJustification: "Scoping review mapping methods; formal RoB scoring not applicable.",
  });
  assert.equal(justified.canLock, true);
});

test("evaluateLegacyProtocolUpgrade flags missing items without breaking existing locks", () => {
  const upgrade = evaluateLegacyProtocolUpgrade({
    ...completeInput,
    plannedDatabases: "",
    questions: [{ id: "rq1", code: "RQ1", evidencePlan: null }],
    unverifiedCriticalImportCount: 3,
  });
  assert.equal(upgrade.isLegacyGap, true);
  assert.deepEqual(
    upgrade.missingItems.map((m) => m.key).sort(),
    ["planned_databases", "rq_evidence_plans"],
  );
});

test("formatProtocolLockError preserves RQ/IC wording when empty", () => {
  const empty = evaluateProtocolReadiness({
    ...completeInput,
    questions: [],
    inclusionCount: 0,
    exclusionCount: 0,
  });
  const msg = formatProtocolLockError(empty);
  assert.ok(msg && msg.includes("at least 1 research question (RQ)"));
  assert.ok(msg && msg.includes("at least 1 inclusion criterion (IC)"));
});

test("extractProtocolDraftFromText tracks pages, marks missing fields, and flags ambiguity", () => {
  const sample = `--- Page 1 ---
Title: Edge Anomaly Detection SLR
Topic: Lightweight anomaly detection on constrained IoT sensors.
Objective: Compare detection accuracy and battery overhead.
Framework: PICOC or PCC

--- Page 2 ---
RQ1: Which anomaly detectors run on microcontrollers?
RQ2: What energy metrics are reported?
IC1: Evaluates on embedded IoT hardware.
Screening methodology: Dual-blind or single reviewer depending on workload.
Databases: Scopus, IEEE Xplore
Registry: OSF Registries
`;
  const { pages, items } = extractProtocolDraftFromText(sample);
  assert.equal(pages.length, 2);

  const byKey = new Map(items.map((i) => [i.fieldKey, i]));
  assert.equal(byKey.get("title")?.status, "suggested");
  assert.equal(byKey.get("title")?.critical, false);
  assert.equal(byKey.get("title")?.sourcePage, 1);

  assert.equal(byKey.get("questions")?.sourcePage, 2);
  assert.equal(byKey.get("questions")?.critical, true);

  // Ambiguous screening and framework must be flagged for human attention
  assert.equal(byKey.get("screeningMode")?.status, "ambiguous");
  assert.equal(byKey.get("frameworkType")?.status, "ambiguous");

  // Missing sections are never fabricated
  assert.equal(byKey.get("qualityPlan")?.status, "missing");
  assert.equal(byKey.get("qualityPlan")?.value, "");

  const summary = summarizeProtocolImport(items);
  assert.ok(summary.criticalPending > 0);
  assert.equal(summary.readyToApply, false);

  const parsedRqs = parseMultilineProtocolItems(byKey.get("questions")!.value, "RQ");
  assert.equal(parsedRqs.length, 2);
  assert.equal(parsedRqs[0].code, "RQ1");
});

test("summarizeGapVerification separates exploratory and formally included evidence", () => {
  const studies = new Map([
    ["s1", { pool: "exploratory", finalDecision: "pending" }],
    ["s2", { pool: "formal", finalDecision: "included" }],
    ["s3", { pool: "formal", finalDecision: "included" }],
  ]);
  const s = summarizeGapVerification(
    [
      { studyId: "s1", stance: "supports" },
      { studyId: "s2", stance: "supports" },
      { studyId: "s3", stance: "challenges" },
    ],
    studies,
  );
  assert.equal(s.supportsCount, 2);
  assert.equal(s.exploratorySupportsCount, 1);
  assert.equal(s.formalIncludedSupportsCount, 1);
  assert.equal(s.challengesCount, 1);
  assert.equal(s.formalIncludedChallengesCount, 1);
  assert.equal(s.needsCorroboration, false);
  assert.ok(s.nextSuggestedAction.length > 0);
});
