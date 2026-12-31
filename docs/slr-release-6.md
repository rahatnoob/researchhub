# SLR Pipeline Redesign — Release 6: Extraction, Quality Assessment, Structured Findings & Impact Review

## Summary
Release 6 implements Screens 15, 16, 17, and 17C of the canonical SLR pipeline redesign using a strictly additive SQLite/Turso migration (`drizzle/0039_extraction_quality_findings.sql`).

## Schema & Migration (`0039_extraction_quality_findings.sql`)
- **Additive columns on existing tables** (all `NOT NULL` columns have safe `DEFAULT` values):
  - `review_studies`: `study_design`
  - `review_extraction_values`: `pdf_version_id`, `verification_status`, `verified_by_id`, `verified_at`, `verification_note`
  - `review_observations`: `unit`, `condition_note`, `source_location`, `pdf_version_id`, `is_pilot`, `reconciled_at`, `reconciled_by_id`, `reconciliation_disposition`
  - `review_quality_criteria`: `applicable_designs` (JSON `string[]`, default `[]` = shared across all designs)
  - `review_quality_assessments`: `evidence_location`, `pdf_version_id`
  - `review_answers`: `impact_status`, `impact_reason`, `impact_flagged_at`, `impact_reviewed_by_id`, `impact_reviewed_at`
- **New tables**:
  - `review_findings`: one-to-many structured findings per research question with conditions, quality concerns, confidence, revision, and independent impact-review state.
  - `review_finding_sources`: revision-pinned evidence links (`extraction_value_id` / `outcome_id`, `cited_revision`, `cited_value_snapshot`, `stance`, `pdf_version_id`, `source_location`).

## Key Capabilities
1. **Screen 15 — Extraction Pilots & All 3 Verification Modes (`studies/`)**:
   - **Pilot Calibration & Graduation**: Pilot values (`isPilot = true`) are counted in a calibration bar and can be graduated to formal extraction without triggering false impact flags.
   - **RQ Grouping & PDF Version Provenance**: Optional `"Group by RQ"` view inside the study reader plus per-field `pdfVersionId` linking when PDF history exists.
   - **Verification Modes**:
     - `single`: Single-researcher extraction with material-change revision tracking and upstream impact propagation.
     - `second_reviewer`: Distinct second reviewer verifies or flags each extracted value (`Needs revision`). Self-verification is rejected both in UI and on the server.
     - `dual_independent`: Blinded independent extraction submissions (`review_observations`). When both reviewers submit, experimental conditions are compared **before** treating differing values as a conflict. Differing conditions can be kept as separate rows in `review_outcomes` (`Keep both as separate measurements`); true conflicts or agreements reconcile cleanly into canonical `review_extraction_values` and mark `Verified`.
   - **Material-Change Optimization**: Saving unchanged fields no longer bumps `revision` or triggers false stale-data conflicts or false impact flags.
2. **Screen 16 — Design-Specific Quality Assessment (`synthesis/?view=quality`)**:
   - Study design classification per study (`experimental_flight`, `simulation`, `hardware_benchmark`, `comparative_empirical`, `case_study`, `theoretical_method`, `mixed_methods`, `other`).
   - Quality criteria default to **shared** (`applicableDesigns: []`) or target specific study designs.
   - Non-applicable studies are excluded from missing/unassessed denominators in the UI, quality matrix, SVG export, and reporting tables.
   - Blank (`Not assessed`) remains strictly distinct from a completed assessment marked `Unclear`.
   - Supporting passage (`evidenceLocation`) and PDF reader link sit directly beside each criterion.
   - **Quality Concerns & Affected Findings** card traces `No` / `Unclear` judgments to findings citing those studies.
3. **Screen 17 & 17C — Structured Findings & Impact Review (`synthesis/?view=answers`)**:
   - One-to-many structured findings per RQ linked to exact extraction value revisions (`citedRevision`).
   - Automatic upstream impact flagging when cited extraction values, outcomes, quality judgments, or study eligibility (`reopenStudyScreening`) change.
   - **Per-Finding Independent Review**: Confirming or revising one affected finding clears `impactStatus` and syncs source snapshots **only for that finding**, leaving other findings citing the same amended value in `needs_review`.
   - **Final Export Gate**: `GET /api/t/[slug]/reviews/[id]/export?purpose=final` returns HTTP `409` with actionable blockers while any finding or answer requires impact review. Draft/working exports continue returning HTTP `200`.
