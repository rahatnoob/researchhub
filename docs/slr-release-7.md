# Systematic Literature Reviews — Release 7

Release 7 completes the 7-release SLR Pipeline Redesign with a dedicated **Reporting & PRISMA** workspace (`/t/[slug]/reviews/[id]/reporting`), PRISMA 2020 flow reconciliation, external manuscript version tracking, version-scoped checklist confirmations, append-only immutable evidence packages, a comprehensive final-export gate enforced on both UI and direct download routes, and non-destructive handoff to Submissions.

## Database Changes (`drizzle/0040_reporting_packages_handoff.sql`)

Strictly additive migration (101 tables total after migration):

- **`literature_reviews.handoff_manuscript_id`** (nullable `text`): points to the external manuscript version most recently handed off to the linked Paper Submission.
- **`review_external_manuscripts`**: append-only versioned references (`version_number`, `label`, optional `external_url`, `file_name`, `notes`) for manuscripts authored externally in Word, LaTeX, or Overleaf.
- **`review_reporting_locations`**: version-scoped PRISMA 2020 item locations (`external_manuscript_id`, `item_key`, `location`, `confirmed`, `confirmed_by_id`, `confirmed_at`), keyed uniquely on `(external_manuscript_id, item_key)`.
- **`review_evidence_packages`**: immutable, append-only point-in-time snapshots (`package_number`, `kind` in `draft | final`, `label`, `external_manuscript_id`, `submission_id`, `protocol_revision`, `included_count`, `findings_count`, SHA-256 `digest`, structured JSON `manifest`).

## Key Features

### 1. PRISMA 2020 Flow Reconciliation (`src/lib/reporting.ts`)
- `reconcilePrismaCounts()` verifies five arithmetic invariants across database identification, pre-screening removals (duplicates, automation, other), formal screening completion, database full-text flow balance, other-methods full-text flow balance, and included studies present.
- `computePrismaEvidenceAvailability()` separates live ResearchHub evidence availability from manual manuscript reporting confirmations.

### 2. External Manuscript Versions & Version-Scoped Checklist (Screen 19)
- Researchers register `v1`, `v2`, … external manuscript versions inside `/reporting` (always enabled regardless of the optional `manuscriptWorkspace` flag).
- Confirming a PRISMA 2020 item on `v1` (e.g., `prisma_6` at `Methods, p. 4`) remains pinned to `v1`.
- When viewing `v2`, rows display a `Prev v1: Methods, p. 4` hint with a one-click **Use prev** button without overwriting `v1`'s confirmation.

### 3. Comprehensive Final-Export Gate (`src/lib/export-readiness.ts`)
- `loadReviewFinalExportReadiness()` is the single server-side source of truth shared by `/reporting`, `/manuscript`, `createEvidencePackage`, and `GET /api/t/[slug]/reviews/[id]/export?purpose=final`.
- Blocks final downloads (`409 Conflict` JSON listing blockers) and final evidence package creation when any of the following hold:
  1. Formal protocol is unlocked (`protocol_unlocked`).
  2. Upgraded 11-item protocol core is incomplete (`protocol_core_incomplete`).
  3. Formal studies are still pending screening (`screening_pending`).
  4. Unresolved dual-blind screening conflicts exist (`screening_conflicts`).
  5. Open protocol or retrieval escalations exist (`screening_escalations`).
  6. Structured findings require impact review (`impact_findings`).
  7. Overall RQ answers require impact review (`impact_answers`).

### 4. Draft Labeling on Direct Export Routes
- Requests without `purpose=final` **never** silently emit a final artifact.
- Every non-final export sets `X-Export-Purpose: draft`, appends `-draft` to output filenames (when no narrower scope suffix applies), and labels titles/SVG headers with `Draft · Working export` or `Draft · Incomplete review` (`renderPrismaSvg(counts, scopeBadge)`).
- Historical archived packages download via `GET /api/t/[slug]/reviews/[id]/export?format=package-json&packageId=<id>` with `X-Export-Purpose: historical-package` (always permitted for review viewers).

### 5. Immutable Evidence Packages & Submissions Handoff (Screen 20)
- Creating a package writes an append-only row with a SHA-256 `digest` of its JSON manifest. Subsequent edits to the review or updates inside Submissions never modify earlier packages (a UI badge notes `"Review updated since snapshot"`).
- Promoting/updating handoff via `handoffExternalManuscriptToSubmission()` creates at most one linked Submission record (`isNull(literatureReviews.submissionId)` guard). Updating the handed-off manuscript revision (`v1 → v2`) updates only `handoff_manuscript_id`.
- The review dashboard and `/reporting` reflect the linked Submission status badge and latest peer-review decision live.

## Verification

- Unit tests: `tests/unit/release7-reporting-export.test.ts`
- E2E tests: `tests/e2e/reviews-release7.spec.ts` (versioned checklist preservation, comprehensive final-export blockers + draft labeling, immutable evidence package + non-destructive Submissions handoff) and updated `tests/e2e/reviews-release6.spec.ts`.
