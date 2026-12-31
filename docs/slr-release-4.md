# SLR Studio · Release 4 — Exploration, Gaps & Protocol Redesign

## What changed

1. **Three-path onboarding (`Reviews → New review`)** — Start from an idea, existing research questions, or an existing protocol (upload, structured entry, or manual entry). Skipped exploration steps are never marked complete.
2. **Split-screen protocol import & verification (`/reviews/[id]/protocol/import`)** — Extracts headings and multi-line sections from `.pdf`, `.txt`, `.md`, or structured text with source page references and inline excerpt highlighting. Missing sections are left blank (`Missing`), conflicting matches are flagged (`Ambiguous`), routine metadata supports bulk confirmation, and every critical extracted field requires individual verification before applying. Applying never locks the protocol automatically.
3. **Exploration workspace (`/reviews/[id]/explore`)** — Five-step guided topic development, multiple candidate research directions with qualitative 6-dimension side-by-side comparison (no automated scores), non-duplicating direction-study links, primary direction selection with documented rationale, archiving/reopening, and spawning a separate review without copying private reading notes or drafts.
4. **Shared existing-review library & neutral defaults** — Existing reviews now default to `Unverified` type, `Not assessed` overlap, and `Undecided` for unconfigured proposed cells. Candidate directions support independent comparison dimensions and cell-level evidence notes over the shared review records.
5. **Two-stage research gap validation** — Exploratory papers and prior reviews can now link directly to candidate gaps to support Stage 1 (`Justified for research`). Stage 2 (`Formally assessed`: *Supported*, *Partially supported*, *Inconclusive*, *Refuted*) uses formally included studies and preserves the original exploratory justification. Explicitly shared `readerEvidence` can be promoted to a candidate gap; private `readerNotes` are never exposed.
6. **End-to-end RQ traceability & 10-section protocol builder** — Each RQ stores an `evidencePlan` and linked `gapIds` with live counts (`gaps · extraction fields · papers · shared evidence`) and coverage warnings. The protocol builder organizes all 10 sections (`01–10`) with `Builder`, `Readiness`, `Preview`, and `History` views.
7. **Comprehensive mandatory core lock gate** — Locking enforces required checks identically across Beginner and Advanced modes (topic, objective, RQs, RQ evidence plans, IC/EC, search strategy, planned databases, screening mode, quality plan or justification, synthesis approach, and pending critical imported field verification). Already-locked reviews keep their lock and history and see a non-blocking **Guided upgrade checklist**.

## Migration & rollback (`0037`)

Apply [0037_exploration_protocol.sql](../drizzle/0037_exploration_protocol.sql) through the normal migration workflow before serving Release 4. The migration is strictly additive:

- New tables: `review_directions`, `review_direction_studies`, `review_direction_existing_reviews`, `review_protocol_imports`.
- Nullable / defaulted columns added to `literature_reviews`, `review_questions`, `review_existing_reviews`, and `review_gaps`.
- No existing rows are deleted or modified, and no tables are rebuilt.

To roll back the application code, leave the new tables and columns in place.

## Known limits

- PDF protocol extraction reads selectable text only; scanned PDFs fall back cleanly to structured or manual entry (no OCR).
- Protocol import parsing is deterministic/pattern-based rather than LLM-based, so non-standard layouts can always be edited manually inside the split-screen verifier.
- Production rollout and migration `0037` should only run after explicit user confirmation following local verification.

## Reproducible verification

```bash
node --import tsx --test tests/unit/protocol-readiness.test.ts tests/unit/review-templates.test.ts tests/unit/zotero-item.test.ts
node --conditions=react-server --import tsx --test tests/unit/tenancy-dal.test.ts
node ./node_modules/.bin/tsc --noEmit
node ./node_modules/.bin/eslint .
node ./node_modules/.bin/next build
node ./node_modules/.bin/playwright test tests/e2e/reviews-release4.spec.ts tests/e2e/reviews.spec.ts tests/e2e/reviews-release1.spec.ts tests/e2e/reviews-release2.spec.ts tests/e2e/reviews-phase2.spec.ts tests/e2e/reviews-phase3.spec.ts tests/e2e/reviews-phase4.spec.ts tests/e2e/reviews-phase5.spec.ts --workers=2 --timeout=60000
```
