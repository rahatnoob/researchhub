import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  evaluateExtractionEvidenceEligibility,
  isDualFieldSupersededByConditionOutcomes,
  isDualObservationPairReconciled,
  isOrphanedMeasurementCitation,
  isOutcomeEligibleForFinalEvidence,
  redactBlindedDualObservations,
  summarizeStudyExtractionVerification,
} from "../../src/lib/extraction-verification";
import { extractProtocolDraftFromText, reconstructPdfPageLines } from "../../src/lib/protocol-import";
import {
  buildPrismaDiscrepancySignature,
  evaluateComprehensiveFinalExportReadiness,
} from "../../src/lib/reporting";

function buildMultiLineProtocolPdf(lines: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const textOps = lines
    .map((line, i) => `BT /F1 11 Tf 50 ${740 - i * 18} Td (${esc(line)}) Tj ET`)
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(textOps, "utf8")} >>\nstream\n${textOps}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(out, "utf8"));
    out += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefOffset = Buffer.byteLength(out, "utf8");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    out += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "utf8"));
}

describe("SLR Stabilization — Unified extraction evidence eligibility", () => {
  const included = { pool: "formal", finalDecision: "included" };
  const exploratory = { pool: "exploratory", finalDecision: "background_only" };

  it("rejects non-included studies, empty cells, pilot data, and needs_revision values across all modes", () => {
    for (const mode of ["single", "second_reviewer", "dual_independent"] as const) {
      assert.equal(evaluateExtractionEvidenceEligibility(mode, exploratory, { status: "extracted", isPilot: false, verificationStatus: "verified" }).eligible, false);
      assert.equal(evaluateExtractionEvidenceEligibility(mode, included, { status: "empty", isPilot: false, verificationStatus: "verified" }).eligible, false);
      assert.equal(evaluateExtractionEvidenceEligibility(mode, included, { status: "extracted", isPilot: true, verificationStatus: "verified" }).eligible, false);
      assert.equal(evaluateExtractionEvidenceEligibility(mode, included, { status: "extracted", isPilot: false, verificationStatus: "needs_revision" }).eligible, false);
    }
  });

  it("enforces verification mode requirements precisely", () => {
    const unverified = { status: "extracted", isPilot: false, verificationStatus: "unverified" };
    const verified = { status: "extracted", isPilot: false, verificationStatus: "verified" };

    assert.equal(evaluateExtractionEvidenceEligibility("single", included, unverified).eligible, true);
    assert.equal(evaluateExtractionEvidenceEligibility("second_reviewer", included, unverified).eligible, false);
    assert.equal(evaluateExtractionEvidenceEligibility("second_reviewer", included, verified).eligible, true);

    // dual_independent MUST reject verified flag without 2 distinct non-pilot reconciled observations
    assert.equal(evaluateExtractionEvidenceEligibility("dual_independent", included, verified).eligible, false);
    assert.equal(evaluateExtractionEvidenceEligibility("dual_independent", included, verified, { hasReconciledPair: false }).eligible, false);
    assert.equal(evaluateExtractionEvidenceEligibility("dual_independent", included, verified, { hasReconciledPair: true }).eligible, true);

    // isDualObservationPairReconciled checks count, distinct reviewers, reconciliation, and non-pilot status
    assert.equal(isDualObservationPairReconciled([]), false);
    assert.equal(isDualObservationPairReconciled([{ reviewerId: "u1", reconciledAt: new Date(), isPilot: false }]), false);
    assert.equal(
      isDualObservationPairReconciled([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false },
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false },
      ]),
      false,
    );
    assert.equal(
      isDualObservationPairReconciled([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false },
        { reviewerId: "u2", reconciledAt: new Date(), isPilot: true },
      ]),
      false,
    );
    assert.equal(
      isDualObservationPairReconciled([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false },
        { reviewerId: "u2", reconciledAt: null, isPilot: false },
      ]),
      false,
    );
    assert.equal(
      isDualObservationPairReconciled([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false },
        { reviewerId: "u2", reconciledAt: new Date(), isPilot: false },
      ]),
      true,
    );

    // isDualFieldSupersededByConditionOutcomes requires kept_both_conditions on a reconciled non-pilot pair
    assert.equal(
      isDualFieldSupersededByConditionOutcomes([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false, reconciliationDisposition: "kept_both_conditions" },
        { reviewerId: "u2", reconciledAt: new Date(), isPilot: false, reconciliationDisposition: "kept_both_conditions" },
      ]),
      true,
    );
    assert.equal(
      isDualFieldSupersededByConditionOutcomes([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false, reconciliationDisposition: "reconciled" },
        { reviewerId: "u2", reconciledAt: new Date(), isPilot: false, reconciliationDisposition: "reconciled" },
      ]),
      false,
    );
    assert.equal(
      isDualFieldSupersededByConditionOutcomes([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: true, reconciliationDisposition: "kept_both_conditions" },
        { reviewerId: "u2", reconciledAt: new Date(), isPilot: false, reconciliationDisposition: "kept_both_conditions" },
      ]),
      false,
    );
    assert.equal(
      isDualFieldSupersededByConditionOutcomes([
        { reviewerId: "u1", reconciledAt: null, isPilot: false, reconciliationDisposition: "kept_both_conditions" },
        { reviewerId: "u2", reconciledAt: new Date(), isPilot: false, reconciliationDisposition: "kept_both_conditions" },
      ]),
      false,
    );
    assert.equal(
      isDualFieldSupersededByConditionOutcomes([
        { reviewerId: "u1", reconciledAt: new Date(), isPilot: false, reconciliationDisposition: "kept_both_conditions" },
      ]),
      false,
    );
  });

  it("excludes superseded extraction values and pilot-derived outcomes across all verification modes", () => {
    for (const mode of ["single", "second_reviewer", "dual_independent"] as const) {
      assert.equal(
        evaluateExtractionEvidenceEligibility(
          mode,
          included,
          { status: "extracted", isPilot: false, verificationStatus: "verified", supersededAt: new Date() },
          { hasReconciledPair: true },
        ).eligible,
        false,
      );
    }
    assert.equal(
      isOutcomeEligibleForFinalEvidence(exploratory, { sourceObservationId: null }, null).eligible,
      false,
    );
    assert.equal(
      isOutcomeEligibleForFinalEvidence(included, { sourceObservationId: "obs-1" }, { isPilot: true }).eligible,
      false,
    );
    assert.equal(
      isOutcomeEligibleForFinalEvidence(included, { sourceObservationId: "obs-1" }, { isPilot: false }).eligible,
      true,
    );
    assert.equal(
      isOutcomeEligibleForFinalEvidence(included, { sourceObservationId: null }, null).eligible,
      true,
    );
    // Derived outcome whose source observation was deleted must NOT be treated as eligible
    assert.equal(
      isOutcomeEligibleForFinalEvidence(included, { sourceObservationId: "obs-deleted" }, null).eligible,
      false,
    );
    assert.equal(
      isOutcomeEligibleForFinalEvidence(included, { sourceObservationId: "obs-deleted" }, undefined).eligible,
      false,
    );
  });

  it("distinguishes orphaned measurement citations from intentional whole-study citations", () => {
    // Intentional whole-study citation (neither FK nor snapshot/revision)
    assert.equal(
      isOrphanedMeasurementCitation({
        extractionValueId: null,
        outcomeId: null,
        citedRevision: null,
        citedValueSnapshot: null,
      }),
      false,
    );
    // Active measurement citation
    assert.equal(
      isOrphanedMeasurementCitation({
        extractionValueId: null,
        outcomeId: "out-1",
        citedRevision: 1,
        citedValueSnapshot: "Localization Accuracy: 0.11 m RMSE",
      }),
      false,
    );
    // Deleted measurement (ON DELETE SET NULL cleared outcomeId, kept snapshot/revision)
    assert.equal(
      isOrphanedMeasurementCitation({
        extractionValueId: null,
        outcomeId: null,
        citedRevision: 1,
        citedValueSnapshot: "Localization Accuracy: 0.11 m RMSE",
      }),
      true,
    );
    assert.equal(
      isOrphanedMeasurementCitation({
        extractionValueId: null,
        outcomeId: null,
        citedRevision: 2,
        citedValueSnapshot: null,
      }),
      true,
    );
    assert.equal(
      isOrphanedMeasurementCitation({
        extractionValueId: null,
        outcomeId: null,
        citedRevision: null,
        citedValueSnapshot: "0.12 m RMSE",
      }),
      true,
    );
  });
});

describe("SLR Stabilization — Server-side blinding for dual independent extraction", () => {
  it("redacts peer reviewer identity, value, condition, source, and note before both reviewers submit", () => {
    const obs = [
      {
        id: "o1",
        fieldId: "f-latency",
        reviewerId: "user-arif",
        value: "25",
        unit: "ms",
        conditionNote: "EuRoC MH_01",
        sourceLocation: "Table II, p. 6",
        note: "Arif private extraction memo",
        isPilot: false,
        reconciledAt: null,
        reconciliationDisposition: null,
      },
    ];

    const kamalView = redactBlindedDualObservations(obs, "user-kamal");
    assert.equal(kamalView.observations.length, 1);
    assert.equal(kamalView.observations[0].blinded, true);
    assert.equal(kamalView.observations[0].reviewerId, "__blinded__");
    assert.equal(kamalView.observations[0].value, "");
    assert.equal(kamalView.observations[0].unit, null);
    assert.equal(kamalView.observations[0].conditionNote, null);
    assert.equal(kamalView.observations[0].sourceLocation, null);
    assert.equal(kamalView.observations[0].note, null);
    assert.deepEqual(kamalView.visibleReviewerIds, []);

    const arifView = redactBlindedDualObservations(obs, "user-arif");
    assert.equal(arifView.observations[0].blinded, false);
    assert.equal(arifView.observations[0].value, "25");
    assert.deepEqual(arifView.visibleReviewerIds, ["user-arif"]);
  });

  it("reveals both observations once two distinct reviewers have submitted", () => {
    const pair = [
      {
        id: "o1",
        fieldId: "f-latency",
        reviewerId: "user-arif",
        value: "25",
        unit: "ms",
        conditionNote: "MH_01",
        sourceLocation: "Table II",
        note: "a",
        isPilot: false,
        reconciledAt: null,
        reconciliationDisposition: null,
      },
      {
        id: "o2",
        fieldId: "f-latency",
        reviewerId: "user-kamal",
        value: "28",
        unit: "ms",
        conditionNote: "MH_01",
        sourceLocation: "Table II",
        note: "b",
        isPilot: false,
        reconciledAt: null,
        reconciliationDisposition: null,
      },
    ];
    const kamalView = redactBlindedDualObservations(pair, "user-kamal");
    assert.equal(kamalView.observations.every((o) => o.blinded === false), true);
    assert.deepEqual(kamalView.observations.map((o) => o.value), ["25", "28"]);
    assert.deepEqual(kamalView.visibleReviewerIds.sort(), ["user-arif", "user-kamal"]);
  });
});

describe("SLR Stabilization — PDF line reconstruction for protocol import", () => {
  it("preserves line breaks from hasEOL and vertical baseline changes", () => {
    const reconstructed = reconstructPdfPageLines([
      { str: "Topic:", hasEOL: false, transform: [1, 0, 0, 1, 50, 740] },
      { str: "MCU-class SLAM", hasEOL: true, transform: [1, 0, 0, 1, 90, 740] },
      { str: "Objective: Compare latency and power", hasEOL: false, transform: [1, 0, 0, 1, 50, 722] },
      { str: "RQ1: Which estimators run under 1 MB RAM?", hasEOL: false, transform: [1, 0, 0, 1, 50, 704] },
    ]);
    assert.deepEqual(reconstructed.split("\n"), [
      "Topic: MCU-class SLAM",
      "Objective: Compare latency and power",
      "RQ1: Which estimators run under 1 MB RAM?",
    ]);
  });

  it("extracts separate topic, objective, RQ, IC, and EC fields from a generated multi-line PDF matching plain text", async () => {
    const lines = [
      "Topic: Embedded visual-inertial odometry for nano-UAVs",
      "Objective: Characterize accuracy, latency, and energy consumption",
      "RQ1: Which VIO architectures run on microcontrollers?",
      "IC1: Peer-reviewed empirical studies from 2018 to 2026",
      "EC1: Studies without quantitative onboard evaluation",
    ];
    const pdfBytes = buildMultiLineProtocolPdf(lines);
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const loadingTask = pdfjs.getDocument({ data: pdfBytes, useSystemFonts: true });
    const doc = await loadingTask.promise;
    const page = await doc.getPage(1);
    const content = await page.getTextContent();
    const pdfText = reconstructPdfPageLines(
      content.items.map((item) =>
        "str" in item ? { str: item.str, hasEOL: item.hasEOL, transform: item.transform } : { str: "" },
      ),
    );
    await loadingTask.destroy();

    const fromPlain = extractProtocolDraftFromText(lines.join("\n"));
    const fromPdf = extractProtocolDraftFromText(pdfText);

    for (const key of ["topic", "objective", "questions", "inclusionCriteria", "exclusionCriteria"]) {
      const pItem = fromPlain.items.find((i) => i.fieldKey === key);
      const pdfItem = fromPdf.items.find((i) => i.fieldKey === key);
      assert.equal(pdfItem?.value, pItem?.value, `Mismatch for ${key}`);
      assert.equal(pdfItem?.sourcePage, 1);
    }
  });
});

describe("SLR Stabilization — Expanded final-export readiness blockers", () => {
  const clear = {
    protocolLockedAt: "2026-12-30T00:00:00.000Z",
    protocolMissingRequiredLabels: [],
    pendingScreeningCount: 0,
    screeningConflictCount: 0,
    openEscalationsCount: 0,
    unresolvedImpactFindings: 0,
    unresolvedImpactAnswers: 0,
    findingsWithoutSourcesCount: 0,
    pilotExtractionCount: 0,
    unverifiedExtractionCount: 0,
    prismaDiscrepanciesCount: 0,
    includedStudiesCount: 2,
  };

  it("blocks unsourced findings, pilot values, unverified values, and unreconciled PRISMA counts", () => {
    const res = evaluateComprehensiveFinalExportReadiness({
      ...clear,
      findingsWithoutSourcesCount: 1,
      pilotExtractionCount: 2,
      unverifiedExtractionCount: 3,
      prismaDiscrepanciesCount: 1,
      prismaDiscrepancySummary: "Database identification vs. screened",
      prismaExceptionNote: null,
    });
    assert.equal(res.canExportFinal, false);
    assert.deepEqual(
      res.blockers.map((b) => b.code),
      [
        "extraction_pilot_pending",
        "extraction_verification_pending",
        "findings_without_sources",
        "prisma_unreconciled",
      ],
    );
  });

  it("binds PRISMA exceptions to exact discrepancy signatures and re-blocks on changed counts or empty reviews", () => {
    const initialSig = buildPrismaDiscrepancySignature([
      { key: "db_identification_balance", detail: "215 identified - 42 removed = 173 expected vs. 3 screened" },
    ]);
    const changedSig = buildPrismaDiscrepancySignature([
      { key: "db_identification_balance", detail: "220 identified - 42 removed = 178 expected vs. 3 screened" },
    ]);
    const emptySig = buildPrismaDiscrepancySignature([
      { key: "included_studies_present", detail: "No formally included studies yet." },
    ]);

    const shortNote = evaluateComprehensiveFinalExportReadiness({
      ...clear,
      prismaDiscrepanciesCount: 1,
      prismaDiscrepancySignature: initialSig,
      prismaExceptionNote: "too short",
      prismaExceptionSignature: initialSig,
    });
    assert.equal(shortNote.canExportFinal, false);

    const documented = evaluateComprehensiveFinalExportReadiness({
      ...clear,
      prismaDiscrepanciesCount: 1,
      prismaDiscrepancySignature: initialSig,
      prismaExceptionNote: "Legacy aggregate IEEE count recorded prior to batch import.",
      prismaExceptionSignature: initialSig,
    });
    assert.equal(documented.canExportFinal, true);
    assert.equal(documented.blockers.length, 0);

    // Changed search count invalidates the old exception signature
    const staleCount = evaluateComprehensiveFinalExportReadiness({
      ...clear,
      prismaDiscrepanciesCount: 1,
      prismaDiscrepancySignature: changedSig,
      prismaExceptionNote: "Legacy aggregate IEEE count recorded prior to batch import.",
      prismaExceptionSignature: initialSig,
    });
    assert.equal(staleCount.canExportFinal, false);
    assert.equal(staleCount.blockers[0]?.code, "prisma_unreconciled");
    assert.match(staleCount.blockers[0]?.message ?? "", /no longer matches current discrepancies/i);

    // Transitioning to an empty review invalidates the old exception signature
    const staleEmpty = evaluateComprehensiveFinalExportReadiness({
      ...clear,
      includedStudiesCount: 0,
      prismaDiscrepanciesCount: 1,
      prismaDiscrepancySignature: emptySig,
      prismaExceptionNote: "Legacy aggregate IEEE count recorded prior to batch import.",
      prismaExceptionSignature: initialSig,
    });
    assert.equal(staleEmpty.canExportFinal, false);
    assert.equal(staleEmpty.blockers[0]?.code, "prisma_unreconciled");
    assert.match(staleEmpty.blockers[0]?.message ?? "", /zero formally included studies/i);
  });
});

describe("SLR Stabilization — Superseded rows excluded from verification summaries", () => {
  it("excludes superseded extraction values from second_reviewer counts and outstanding total", () => {
    const summary = summarizeStudyExtractionVerification(
      "second_reviewer",
      [
        { status: "extracted", isPilot: false, verificationStatus: "unverified", supersededAt: new Date() },
        { status: "extracted", isPilot: false, verificationStatus: "verified", supersededAt: null },
      ],
      [],
    );
    assert.equal(summary.nonEmptyCount, 1);
    assert.equal(summary.verifiedCount, 1);
    assert.equal(summary.unverifiedCount, 0);
    assert.equal(summary.outstandingCount, 0);
  });
});
