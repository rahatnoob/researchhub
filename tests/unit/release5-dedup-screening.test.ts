import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyImportRecords,
  evaluateDraftBatchReadiness,
  parsePlannedDatabases,
  summarizeClassifiedRecords,
  type ExistingStudySnapshot,
} from "../../src/lib/dedup";
import { conflictKindLabel } from "../../src/lib/prisma";
import { parseImportLenient } from "../../src/lib/ris";

const baseRecord = (overrides: Partial<Parameters<typeof classifyImportRecords>[0][number]> = {}) => ({
  citationKey: "test2025",
  entryType: "article" as const,
  title: "Lightweight Visual-Inertial Odometry on Microcontrollers",
  authors: "Rahman, A.",
  year: 2025,
  venue: "IEEE Robotics and Automation Letters",
  volume: null,
  pages: null,
  doi: null,
  url: null,
  abstract: null,
  bibtexRaw: "",
  ...overrides,
});

const existingStudy = (overrides: Partial<ExistingStudySnapshot> = {}): ExistingStudySnapshot => ({
  id: "st-1",
  paperCode: "P001",
  pool: "formal",
  title: "Lightweight Visual-Inertial Odometry on Microcontrollers",
  authors: "Rahman, A.",
  year: 2025,
  venue: "IEEE Robotics and Automation Letters",
  doi: "10.1109/lra.2025.0001",
  pdfFileName: "paper.pdf",
  sourceCount: 1,
  reportGroup: null,
  ...overrides,
});

describe("Release 5 conservative deduplication", () => {
  it("auto-links exact DOI match with consistent metadata against formal study", () => {
    const [rec] = classifyImportRecords(
      [baseRecord({ doi: "https://doi.org/10.1109/LRA.2025.0001" })],
      [existingStudy()],
      "formal",
    );
    assert.equal(rec.classification, "exact_formal_doi");
    assert.equal(rec.resolution, "auto_link_formal");
    assert.equal(rec.matchedPaperCode, "P001");
  });

  it("flags conflicting metadata on same DOI as uncertain duplicate instead of auto-linking", () => {
    const [rec] = classifyImportRecords(
      [
        baseRecord({
          title: "Completely Different Quantum Compiler Benchmark Study",
          year: 2021,
          doi: "10.1109/lra.2025.0001",
        }),
      ],
      [existingStudy()],
      "formal",
    );
    assert.equal(rec.classification, "uncertain_duplicate");
    assert.equal(rec.resolution, "decide_later");
  });

  it("distinguishes exploratory match so it is promoted instead of skipped as duplicate", () => {
    const [rec] = classifyImportRecords(
      [baseRecord({ doi: "10.1109/lra.2025.0001" })],
      [existingStudy({ pool: "exploratory", paperCode: "P004" })],
      "formal",
    );
    assert.equal(rec.classification, "exploratory_match");
    assert.equal(rec.resolution, "auto_promote_exploratory");
    assert.equal(rec.matchedPool, "exploratory");
  });

  it("flags preprint vs published article pairs as related_version_candidate", () => {
    const [rec] = classifyImportRecords(
      [baseRecord({ venue: "arXiv preprint", doi: "10.48550/arXiv.2501.12345" })],
      [existingStudy()],
      "formal",
    );
    assert.equal(rec.classification, "related_version_candidate");
    assert.equal(rec.resolution, "decide_later");
  });

  it("requires manual review for metadata-only matches without DOI", () => {
    const [rec] = classifyImportRecords(
      [baseRecord({ doi: null })],
      [existingStudy({ doi: null })],
      "formal",
    );
    assert.equal(rec.classification, "uncertain_duplicate");
    assert.equal(rec.resolution, "decide_later");
  });

  it("routes missing titles from lenient parsing to invalid_metadata correction queue", () => {
    const parsed = parseImportLenient(
      "ris",
      ["TY  - JOUR", "AU  - Doe, J.", "PY  - 2025", "ER  - ", "TY  - JOUR", "TI  - Valid Study", "PY  - 2025", "ER  - "].join(
        "\n",
      ),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.entries.length, 2);
    const classified = classifyImportRecords(parsed.entries, [], "formal");
    const summary = summarizeClassifiedRecords(classified);
    assert.equal(summary.invalidCount, 1);
    assert.equal(summary.newCount, 1);
  });

  it("blocks draft batch release until protocol locked, formal search linked, and uncertain/invalid resolved", () => {
    const records = classifyImportRecords(
      [baseRecord({ doi: null }), baseRecord({ title: "", doi: null })],
      [existingStudy({ doi: null })],
      "formal",
    );
    const blocked = evaluateDraftBatchReadiness(
      { pool: "formal", discoveryMethod: "database", records },
      { protocolLocked: false, hasLinkedFormalSearch: false },
    );
    assert.equal(blocked.canRelease, false);
    assert.equal(blocked.blockers.length, 4);

    const fixed = records
      .filter((r) => r.classification !== "invalid_metadata")
      .map((r) => ({ ...r, resolution: "keep_separate" as const }));
    const ready = evaluateDraftBatchReadiness(
      { pool: "formal", discoveryMethod: "database", records: fixed },
      { protocolLocked: true, hasLinkedFormalSearch: true },
    );
    assert.equal(ready.canRelease, true);
    assert.equal(ready.blockers.length, 0);
  });

  it("parses planned databases cleanly and formats conflict queue labels", () => {
    assert.deepEqual(parsePlannedDatabases("IEEE Xplore, Scopus\nWeb of Science; ieee xplore"), [
      "IEEE Xplore",
      "Scopus",
      "Web of Science",
    ]);
    assert.equal(conflictKindLabel("protocol_escalation"), "Protocol escalation");
    assert.equal(conflictKindLabel("reason_conflict"), "Reason conflict");
  });
});
