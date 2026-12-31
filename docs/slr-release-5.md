# SLR Studio · Release 5 — Formal Retrieval, Draft Import Queues, Conservative Deduplication, Screening & Adjudication

## What changed

1. **Search Plan & Identifiable Multi-Run Searches (`/reviews/[id]/searches`)**
   - Sub-tabs: `All`, `Search plan`, `Query builder`, `Search history`, and `Imports & drafts`.
   - `Search plan` reads `planned_databases` from the protocol and tracks status (`Completed`, `In progress`, `Not started`), run count, retrieved records, linked source records, and duplicates per database.
   - Repeated searches on the same database increment `run_number` (`Run #1`, `Run #2`, …) and appear with their run number and date everywhere searches are selected.
   - Formal database imports require linkage to a documented formal search run (or saving to the draft import queue).

2. **Draft Import Queue & Conservative Deduplication**
   - Incomplete or unreviewed uploads can be staged in `review_import_batches` (`status: draft`) safely outside formal screening.
   - Lenient parsing routes missing/invalid titles or years to an inline correction queue (`invalid_metadata`).
   - Conservative matching (`src/lib/dedup.ts`) distinguishes:
     - **Consistent exact DOI match (formal)** → auto-linked, recording an additional source occurrence in `review_study_sources`.
     - **Exploratory match** → never skipped as a duplicate; promotes the existing exploratory paper into formal screening while preserving `id`, `paperCode`, PDFs, notes, and direction links.
     - **Preprint / published pair** (`related_version_candidate`) & **metadata-only / conflicting-DOI matches** (`uncertain_duplicate`) → side-by-side comparison (`Same paper`, `Related versions`, `Keep separate`, `Decide later`).
   - Releasing a batch is atomic and re-checks protocol lock, search-run linkage, invalid rows, and unresolved uncertain matches inside the database transaction.

3. **Screening Redesign (`/reviews/[id]/screening`)**
   - Title & Abstract labels clarified to **Send to full text**, **Decide later** (dedicated `Deferred` queue tab), and **Exclude** (with `Independent vote (blinded)` badge in dual-blind mode).
   - Split view (`Focus mode` with collapsible queue) defaults on both T/A and full-text stages while preserving `List` and isolated `Pilot` practice modes.
   - Strictly user-scoped **Personal screening notes** (`review_workspace_state` key `screen_note:<studyId>`), never visible to teammates or exports.
   - **Mandatory predefined EC for full-text exclusions** enforced across single votes, bulk actions, consensus proposals/confirmations, and adjudication (free-text notes alone cannot finalize a full-text exclusion).
   - Per-criterion **Eligibility assessment (IC/EC)** checklist (`Met`, `Not met`, `Unclear`, `N/A` + evidence location) stored in `review_study_criterion_checks`.
   - **Retrieval documentation** (`retrieval_note`) recorded alongside full-text status (`Sought`, `Retrieved`, `Not retrieved`) and clickable summary links beneath the PRISMA 2020 flow diagram.

4. **5-Queue Conflicts, Consensus-First Workflow & Escalations**
   - Filterable resolution queues: `Decision conflicts`, `Reason conflicts`, `Protocol escalations`, `Insufficient info`, and `Retrieval issues`.
   - Protocol/retrieval escalations work in both single-reviewer and dual-blind modes without excluding the study or exposing blinded peer votes.
   - Dual-blind conflicts support side-by-side reviewer vote + evidence comparison, discussion thread, **Step 1: Reviewer consensus** (propose + independent confirmation by another reviewer), **Escalate to adjudicator**, and **Step 2: Adjudicator resolution** — always preserving original independent votes in `review_screening_votes` for Cohen's/Fleiss' κ.

5. **Dashboard Cues (`Overview`)**
   - Surfaces actionable links for draft import batches, open protocol/retrieval escalations, and full-text papers missing PDFs alongside unresolved conflicts and assigned screening tasks.

## Migration & rollback (`0038`)

Apply [0038_formal_retrieval_screening.sql](../drizzle/0038_formal_retrieval_screening.sql) via the normal migration workflow. It is strictly additive:

- New tables: `review_import_batches`, `review_study_sources`, `review_study_criterion_checks`, `review_screening_escalations`, `review_conflict_messages`.
- Nullable / defaulted columns added to `review_searches` (`run_number`), `review_studies` (`resolution_method`, `adjudication_requested_at`, `retrieval_note`), and `review_screening_votes` (`evidence_location`).
- No existing rows are modified or deleted, and no tables are rebuilt.

To roll back application code, leave the new tables and columns in place.

## Known limits

- EndNote XML conversion still runs in the browser before posting CSV to the server preview/staging actions.
- Continuous background import jobs remain out of scope (imports execute synchronously within the 4 MB / 2,000-entry limit).
- Formal synthesis blocking for unresolved conflicts and full interactive reporting-by-version belong to Releases 6–7.

## Reproducible verification

```bash
node --import tsx --test tests/unit/release5-dedup-screening.test.ts tests/unit/protocol-readiness.test.ts tests/unit/review-templates.test.ts tests/unit/zotero-item.test.ts
node --conditions=react-server --import tsx --test tests/unit/tenancy-dal.test.ts
node ./node_modules/.bin/next typegen && node ./node_modules/.bin/tsc --noEmit && node ./node_modules/.bin/eslint . && node ./node_modules/.bin/next build
node ./node_modules/.bin/playwright test tests/e2e/reviews-release5.spec.ts tests/e2e/reviews-phase2.spec.ts tests/e2e/reviews-phase3.spec.ts tests/e2e/reviews-release1.spec.ts tests/e2e/reviews-release2.spec.ts tests/e2e/reviews-release4.spec.ts tests/e2e/reviews.spec.ts --workers=2 --timeout=60000
```
