# SLR Studio workspace · Release 2

The review index and creation screen use the tenant layout. Opening an existing review switches to the Studio workspace. All existing review paths still work. The three navigation groups organize tools. The current phase badge reflects the team’s declared phase, and the dashboard counts reflect the formal records.

| Dashboard | Focus mode |
| --- | --- |
| ![Studio dashboard with an unfinished vote](screenshots/slr-studio-dashboard.png) | ![Abstract, criteria, and draft recovery](screenshots/slr-studio-screening.png) |

## Using the workspace

- **Overview** recommends a next action. Managers see unresolved screening conflicts first. Assigned papers take priority over private drafts and guided steps. Resume opens the most recently visited review section with its saved URL filters.
- **Beginner** adds phase guidance and opens eligibility criteria by default. **Advanced** hides the guidance and starts with criteria closed. Each researcher can override the criteria, queue, sidebar and density settings across reviews in that workspace. These settings leave review modules and permissions unchanged.
- **Focus mode** opens by default for titles and abstracts. Select a paper from the queue, or use J and K to move. Switch to List for bulk actions. Pilot decisions stay in the current tab. The URL retains formal queue filters and paper identity, so check the search terms before sharing a link.
- **Private drafts** save after a short pause. Wait for “Saved privately” before leaving. Restore a draft to continue editing, or discard it. Reviewers must submit explicitly to change the shared record. A failed private save offers a retry. If another tab saved a newer draft, copy any local changes before reloading.
- **Stale decisions** are rejected when the study has moved on or the reviewer’s previous decision has changed. The dashboard keeps the private text accessible even if the paper is no longer in the queue.

## Data and deployment

Apply [migration 0032](../drizzle/0032_review_workspace.sql) through the existing migration process before deploying this code. It adds a single table and two indexes. There is no review backfill, protocol relock or change to historical votes. Rolling back the application can leave this table in place.

The API derives identity from the session and checks review access. Settings are scoped to a tenant and user. Drafts and resume paths also carry the review ID. Draft keys identify the activity and, where applicable, the record and stage. Concurrent changes use a revision token. A successful screening vote consumes its private draft in the same transaction. Other forms clear their private drafts after the corresponding server action succeeds.

## Coverage and limits

Draft capture covers named editable controls in the review’s topic, protocol, search log, screening, extraction, appraisal, gap, synthesis, submission preparation and record editing forms. File inputs, import previews, administrative toggles, comments and practice votes are outside draft capture. Private saves require a connection and a request below the endpoint’s 60,000-character limit. Complex editors may need the same fields visible for restoration. The dashboard exposes the draft text for manual recovery.

Draft revision checks protect concurrent edits to the same personal draft. Shared records retain their individual server-side validation and version checks. This release does not introduce a universal revision scheme for all shared records or implement the later evidence-impact and publication checks.

Run `npm run test:e2e -- tests/e2e/reviews --timeout=60000 --workers=2` for the review suite, including the [Release 2 scenarios](../tests/e2e/reviews-release2.spec.ts). Playwright builds the application and uses isolated, migrated worker databases.
