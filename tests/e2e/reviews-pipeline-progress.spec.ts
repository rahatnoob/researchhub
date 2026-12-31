// =============================================================
// SLR PIPELINE PROGRESS, REVERSIBILITY, EMPTY REVIEW & LIVE SYNC
// End-to-end verification of the frozen 4-phase sidebar,
// self-contained Protocol, reversible confirmations, separate RQ
// conclusion status, empty systematic review completion, and
// two-session live updates via LiveRefresh.
// =============================================================

import {
  dbQuery,
  enableTestReviewFeatures,
  expect,
  lockTestProtocol,
  login,
  resetDb,
  tApi,
  tPath,
  test,
} from "./helpers";

test.describe("SLR pipeline progress & reversibility", () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test("renders 4-phase sidebar with Manuscript before Reporting, self-contained Protocol, amendment review, RQ auto-reopen & reporting drift", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await login(page, "kamal@lab.test");
    await enableTestReviewFeatures("review-uav-vio", {
      topicCoaching: true,
      landscapeGaps: true,
      qualityAppraisal: true,
      manuscriptWorkspace: true,
      recordManager: true,
    });

    await page.goto(tPath("/reviews/review-uav-vio"), { waitUntil: "networkidle" });
    const nav = page.getByRole("navigation", { name: "Review sections" });

    // Verify 4-phase + TOOLS group headings and Manuscript BEFORE Reporting
    await expect(nav.getByText("01  Plan")).toBeVisible();
    await expect(nav.getByText("02  Search & Select")).toBeVisible();
    await expect(nav.getByText("03  Analyze")).toBeVisible();
    await expect(nav.getByText("04  Report")).toBeVisible();
    await expect(nav.getByText("Tools")).toBeVisible();

    const navText = await nav.innerText();
    expect(navText.indexOf("Manuscript & Venues")).toBeGreaterThan(-1);
    expect(navText.indexOf("Reporting & PRISMA")).toBeGreaterThan(navText.indexOf("Manuscript & Venues"));

    // Overview shows overall progress & compact read-only summary linking to Protocol
    await expect(page.getByLabel("Review pipeline progress").getByText(/\/6 steps complete/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit in Protocol →" })).toBeVisible();

    // Lock protocol and verify StageFooter on Protocol
    await lockTestProtocol("review-uav-vio");
    await page.goto(tPath("/reviews/review-uav-vio/protocol"), { waitUntil: "networkidle" });
    await expect(page.locator('footer[aria-label="Protocol stage status"]')).toContainText(
      "Continue to Searches →",
    );

    // Simulate a post-lock protocol amendment -> Protocol switches to Needs review until acknowledged
    await dbQuery(
      `INSERT INTO review_protocol_changes (id, review_id, section, what_changed, rationale, changed_by_id, created_at)
       VALUES ('chg-test-amend', 'review-uav-vio', 'Eligibility criteria', 'Refined IC1 date window', 'Clarify scope', 'user-kamal', unixepoch())`,
    );
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#amendment-review")).toContainText("Amendment impact review required");
    await page.getByRole("button", { name: "Acknowledge amendment impact" }).click();
    await expect(page.locator("#amendment-review")).toContainText("Amendment impact acknowledged");

    // Verify RQ conclusion auto-reopening when an included study is mapped to a "no_eligible_studies" RQ
    const studyRows = await dbQuery(
      "SELECT id, paper_code FROM review_studies WHERE review_id = 'review-uav-vio' ORDER BY paper_code LIMIT 2",
    );
    const p1Id = String(studyRows[0].id);
    const p2Id = String(studyRows[1].id);
    await dbQuery(
      `UPDATE review_studies SET pool = 'formal', screening_stage = 'full_text', final_decision = 'pending', full_text_status = 'retrieved', rq_ids = '[]' WHERE id = ?`,
      [p1Id],
    );
    const rqRows = await dbQuery(
      "SELECT id FROM review_questions WHERE review_id = 'review-uav-vio' ORDER BY position LIMIT 1",
    );
    const rqId = String(rqRows[0].id);
    await dbQuery(
      `INSERT INTO review_answers (id, review_id, question_id, answer, study_ids, conclusion_status, certainty, rationale, impact_status, revision)
       VALUES ('ans-reopen', 'review-uav-vio', ?, 'No eligible studies yet.', '[]', 'no_eligible_studies', '', 'Zero studies mapped initially.', 'current', 1)`,
      [rqId],
    );

    await dbQuery("UPDATE literature_reviews SET screening_mode = 'single' WHERE id = 'review-uav-vio'");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ft&mode=focus"), { waitUntil: "networkidle" });
    const rqCheckbox = page.locator(`input[name="rqIds"][value="${rqId}"]`).first();
    if (await rqCheckbox.count()) {
      await rqCheckbox.check();
    }
    await page.locator('button[data-vote-btn="include"]').first().click();
    await expect(page.getByText(/included in review/i)).toBeVisible();

    const reopened = await dbQuery(
      "SELECT impact_status FROM review_answers WHERE id = 'ans-reopen'",
    );
    expect(String(reopened[0].impact_status)).toBe("needs_review");

    // Reporting evidence drift check: confirm reporting at 1 incl / 1 excl (0 PRISMA discrepancies),
    // then flip second study from excluded_ft to included (2 incl / 0 excl, still 0 PRISMA discrepancies)
    // and verify Reporting immediately becomes Outdated until re-confirmed.
    await dbQuery(
      "DELETE FROM review_studies WHERE review_id = 'review-uav-vio' AND id NOT IN (?, ?)",
      [p1Id, p2Id],
    );
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_extraction_values WHERE review_id = 'review-uav-vio'");
    await dbQuery(
      `INSERT INTO review_searches (id, tenant_id, review_id, phase, database_name, query_string, searched_at, records_retrieved, duplicates_removed, created_by_id, position, created_at)
       VALUES ('sr-drift-1', 'tenant-default', 'review-uav-vio', 'formal', 'Scopus', '("vio")', unixepoch(), 2, 0, 'user-kamal', 0, unixepoch())`,
    );
    await dbQuery(
      `UPDATE review_studies SET pool = 'formal', discovery_method = 'database', screening_stage = 'full_text', final_decision = 'included', full_text_status = 'retrieved' WHERE id = ?`,
      [p1Id],
    );
    await dbQuery(
      `UPDATE review_studies SET pool = 'formal', discovery_method = 'database', screening_stage = 'full_text', final_decision = 'excluded_ft', full_text_status = 'retrieved' WHERE id = ?`,
      [p2Id],
    );
    await dbQuery(
      `UPDATE review_answers SET impact_status = 'current', conclusion_status = 'answered_with_evidence', certainty = 'GRADE · Moderate', study_ids = ? WHERE id = 'ans-reopen'`,
      [JSON.stringify([p1Id])],
    );
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm reporting complete" }).click();
    await expect(page.locator("#reporting-confirmation").getByText(/Reporting confirmed complete/)).toBeVisible();

    // Flip P002 to included (still 2 screened = 2 assessed = 0 excluded + 2 included => 0 PRISMA discrepancies)
    await dbQuery(
      `UPDATE review_studies SET final_decision = 'included' WHERE id = ?`,
      [p2Id],
    );
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#reporting-confirmation")).toContainText("Reporting confirmation is outdated");
    await expect(page.getByRole("navigation", { name: "Review sections" })).toContainText("Outdated");
    await page.getByRole("button", { name: "Re-confirm reporting complete" }).click();
    await expect(page.locator("#reporting-confirmation").getByText(/Reporting confirmed complete/)).toBeVisible();
  });

  test("completes a legitimate 0-result empty systematic review end-to-end", async ({ page }) => {
    test.setTimeout(60_000);
    await login(page, "kamal@lab.test");

    await page.goto(tPath("/reviews/new"));
    await page.getByLabel("Core research problem / topic").fill("Zero-hit empty systematic review validation scenario.");
    await page.getByLabel("Working title").fill("Empty SLR Verification");
    await page.getByLabel("Screening mode").selectOption("single");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+$/);
    const reviewId = page.url().split("/").pop()!;

    // 1. Add RQ with evidence plan + IC/EC inside self-contained Protocol and complete core fields
    await page.goto(tPath(`/reviews/${reviewId}/protocol`), { waitUntil: "networkidle" });
    await page.locator("#rq-question").fill("Does any study satisfy ultra-strict criteria X?");
    await page.locator("#rq-evidence-plan").fill("Outcome metrics from qualifying field studies.");
    await page.getByRole("button", { name: "Add research question" }).click();
    await expect(page.getByText("Does any study satisfy ultra-strict criteria X?")).toBeVisible();

    await dbQuery(
      `INSERT INTO review_criteria (id, review_id, kind, code, description, position, created_at)
       VALUES ('ic-empty', ?, 'inclusion', 'IC1', 'Meets strict criteria X', 0, unixepoch()),
              ('ec-empty', ?, 'exclusion', 'EC1', 'Does not meet criteria X', 0, unixepoch())`,
      [reviewId, reviewId],
    );
    await dbQuery(
      `UPDATE literature_reviews
       SET objective = 'Verify whether any study satisfies criteria X.',
           search_strategy_notes = 'Boolean search tested in IEEE Xplore.',
           planned_databases = 'IEEE Xplore',
           quality_plan = 'Not applicable if zero studies are included.',
           synthesis_plan = 'Document zero-eligible conclusion if no studies qualify.'
       WHERE id = ?`,
      [reviewId],
    );
    await lockTestProtocol(reviewId);

    // 2. Log a legitimate 0-hit formal search and confirm Searches complete
    await page.goto(tPath(`/reviews/${reviewId}/searches`), { waitUntil: "networkidle" });
    await page.locator("#search-db").fill("IEEE Xplore");
    await page.locator("#search-query").fill('("nonexistent_token_xyz")');
    await page.locator("#search-retrieved").fill("0");
    await page.getByRole("button", { name: "Log search" }).click();
    await expect(page.getByText("Logged IEEE Xplore search")).toBeVisible();

    await page.getByRole("button", { name: "Confirm all planned sources searched" }).click();
    await expect(page.getByText("Searches confirmed complete (0 retrieved records documented)")).toBeVisible();

    // 3. Synthesis -> record "No eligible studies" conclusion (no GRADE/CERQual required)
    await page.goto(tPath(`/reviews/${reviewId}/synthesis?view=answers`), { waitUntil: "networkidle" });
    await page.getByLabel("Answer RQ1").fill("No eligible studies met the inclusion criteria across all searched databases.");
    await page.getByLabel("Rationale RQ1").fill("Confirmed 0 retrieved records after searching planned sources.");
    await page.getByRole("button", { name: "Save answer" }).click();
    await expect(page.locator("span", { hasText: /^No eligible studies$/ })).toBeVisible();

    // 4. Reporting -> document empty-review PRISMA exception, confirm reporting complete -> 6/6 steps!
    await page.goto(tPath(`/reviews/${reviewId}/reporting`), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Document PRISMA reconciliation exception" }).click();
    await page.locator('textarea[name="prismaExceptionNote"]').fill("Legitimate empty systematic review: 0 hits returned across searched databases.");
    await page.getByRole("button", { name: "Save exception note" }).click();
    await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();

    await page.getByRole("button", { name: "Confirm reporting complete" }).click();
    await expect(page.locator("#reporting-confirmation").getByText(/Reporting confirmed complete/)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Review sections" })).toContainText("6/6 steps complete");
  });

  test("updates sidebar progress live across two simultaneous researcher sessions", async ({ browser }) => {
    test.setTimeout(60_000);
    await lockTestProtocol("review-uav-vio");
    await dbQuery("DELETE FROM review_import_batches WHERE review_id = 'review-uav-vio' AND status = 'draft'");
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    const [{ cnt }] = await dbQuery(
      "SELECT COUNT(*) AS cnt FROM review_studies WHERE review_id = 'review-uav-vio' AND pool = 'formal' AND discovery_method = 'database'",
    );
    await dbQuery(
      `INSERT INTO review_searches (id, tenant_id, review_id, phase, database_name, query_string, searched_at, records_retrieved, duplicates_removed, created_by_id, position, created_at)
       VALUES ('sr-live-1', 'tenant-default', 'review-uav-vio', 'formal', 'IEEE Xplore', '("vio")', unixepoch(), ?, 0, 'user-kamal', 0, unixepoch())`,
      [Number(cnt)],
    );

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await login(pageA, "kamal@lab.test");
      await login(pageB, "arif@lab.test");

      await pageA.goto(tPath("/reviews/review-uav-vio/searches"), { waitUntil: "networkidle" });
      await pageB.goto(tPath("/reviews/review-uav-vio"), { waitUntil: "networkidle" });

      const navB = pageB.getByRole("navigation", { name: "Review sections" });
      await expect(navB).toContainText("1/6 steps complete");

      // Researcher A confirms searches complete; Researcher B's open sidebar updates live without manual reload
      await pageA.getByRole("button", { name: "Confirm all planned sources searched" }).click();
      await expect(pageA.locator("#search-confirmation").getByText(/searches confirmed complete/i)).toBeVisible();

      await expect(navB).toContainText("2/6 steps complete", { timeout: 15_000 });
      await expect(navB).toContainText("✓Searches");
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("regression: initial lock has no amendment warning, unimported hits block completion, draft package leaves reporting unconfirmed, and query edit invalidates confirmations", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, "kamal@lab.test");
    const root = tPath("/reviews/review-uav-vio");

    // 1. Locking protocol for the first time must NOT trigger an amendment warning
    await page.goto(`${root}/protocol`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Lock protocol" }).click();
    await expect(page.getByText("Formal protocol is locked")).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#amendment-review")).toHaveCount(0);
    await expect(page.locator('footer[aria-label="Protocol stage status"]')).toContainText("Complete");

    // 2. Logging 50 search results with 0 formal studies imported must NOT complete Searches, Screening, or Extraction
    await dbQuery("DELETE FROM review_studies WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("UPDATE literature_reviews SET planned_databases = 'Scopus' WHERE id = 'review-uav-vio'");
    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await page.locator("#search-db").fill("Scopus");
    await page.locator("#search-query").fill("uav AND vio");
    await page.locator("#search-retrieved").fill("50");
    await page.getByRole("button", { name: "Log search" }).click();
    await expect(page.getByText("Logged Scopus search")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm all planned sources searched" })).toBeDisabled();
    await expect(page.locator("#search-confirmation")).toContainText("Import required");

    await page.goto(`${root}/screening`, { waitUntil: "networkidle" });
    await expect(page.locator('footer[aria-label="Screening stage status"]')).not.toContainText("Complete");
    await expect(page.locator('footer[aria-label="Screening stage status"]')).not.toContainText("0 eligible");
    await expect(page.locator('footer[aria-label="Screening stage status"]')).toContainText("Import needed");

    await page.goto(`${root}/studies`, { waitUntil: "networkidle" });
    await expect(page.locator('footer[aria-label="Extraction stage status"]')).toContainText("In progress");
    await expect(page.locator('footer[aria-label="Extraction stage status"]')).not.toContainText("0 eligible");

    // 3. Archiving a draft evidence package must leave reporting_confirmed_at NULL and NOT mark Reporting outdated
    await page.goto(`${root}/reporting`, { waitUntil: "networkidle" });
    await page.locator("#pkg-label").fill("Preliminary snapshot");
    await page.locator("#pkg-kind").selectOption("draft");
    await page.getByRole("button", { name: "Create draft evidence package" }).click();
    await expect(page.getByText(/Archived draft evidence package #1/)).toBeVisible();
    const [draftRow] = await dbQuery(
      "SELECT reporting_confirmed_at, reporting_confirmed_by_id FROM literature_reviews WHERE id = 'review-uav-vio'",
    );
    expect(draftRow.reporting_confirmed_at).toBeNull();
    expect(draftRow.reporting_confirmed_by_id).toBeNull();
    await expect(page.locator("#reporting-confirmation")).not.toContainText("outdated");
    await expect(page.locator("#reporting-confirmation")).not.toContainText("Reporting confirmed complete");

    // 4. Changing a search query without changing result count invalidates BOTH search and reporting confirmations
    const refRows = await dbQuery(
      "SELECT id FROM library_references WHERE tenant_id = 'tenant-default' AND group_id = (SELECT group_id FROM literature_reviews WHERE id = 'review-uav-vio') LIMIT 1",
    );
    await dbQuery(
      `INSERT INTO review_studies (id, tenant_id, review_id, reference_id, paper_code, pool, discovery_method, screening_stage, final_decision, full_text_status, created_at, updated_at)
       VALUES ('st-qdrift', 'tenant-default', 'review-uav-vio', ?, 'P901', 'formal', 'database', 'full_text', 'included', 'retrieved', unixepoch(), unixepoch())`,
      [String(refRows[0].id)],
    );
    await dbQuery("UPDATE review_searches SET records_retrieved = 1, duplicates_removed = 0 WHERE review_id = 'review-uav-vio'");
    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm all planned sources searched" }).click();
    await expect(page.locator("#search-confirmation").getByText(/searches confirmed complete/i)).toBeVisible();

    await page.goto(`${root}/reporting`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm reporting complete" }).click();
    await expect(page.locator("#reporting-confirmation").getByText(/Reporting confirmed complete/)).toBeVisible();

    // Mutate query_string only (same records_retrieved = 1)
    await dbQuery("UPDATE review_searches SET query_string = 'uav AND slam' WHERE review_id = 'review-uav-vio'");
    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await expect(page.locator("#search-confirmation")).toContainText("Searches changed since last confirmation");

    await page.goto(`${root}/reporting`, { waitUntil: "networkidle" });
    await expect(page.locator("#reporting-confirmation")).toContainText("Reporting confirmation is outdated");
  });

  test("regression: partial import (50 retrieved, 1 imported, 0 removals) cannot complete Searches, Screening, or Extraction", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await lockTestProtocol("review-uav-vio");
    await dbQuery(
      "UPDATE literature_reviews SET planned_databases = 'Scopus', extraction_verification_mode = 'single' WHERE id = 'review-uav-vio'",
    );
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_extraction_values WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_studies WHERE review_id = 'review-uav-vio' AND paper_code != 'P001'");
    await dbQuery(
      "UPDATE review_studies SET pool = 'formal', discovery_method = 'database', final_decision = 'excluded_ta', screening_stage = 'title_abstract', full_text_status = 'unknown', rq_ids = '[]' WHERE review_id = 'review-uav-vio'",
    );
    await login(page, "kamal@lab.test");
    const root = tPath("/reviews/review-uav-vio");

    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await page.locator("#search-db").fill("Scopus");
    await page.locator("#search-query").fill("UAV AND localization");
    await page.locator("#search-retrieved").fill("50");
    await page.getByRole("button", { name: "Log search" }).click();
    await expect(page.getByText("Logged Scopus search")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm all planned sources searched" })).toBeDisabled();
    await expect(page.locator("#search-confirmation")).toContainText("Reconciliation required");

    for (const [path, stage] of [
      ["searches", "Searches"],
      ["screening", "Screening"],
      ["studies", "Extraction"],
    ] as const) {
      await page.goto(`${root}/${path}`, { waitUntil: "networkidle" });
      const footer = page.locator(`footer[aria-label="${stage} stage status"]`);
      await expect(footer).not.toContainText(/✓\s*Complete\b/);
    }
    await expect(page.locator('footer[aria-label="Extraction stage status"]')).not.toContainText("0 eligible");
  });

  test("regression: all reported results removed pre-screening (5 retrieved, 5 automation removed) allows confirmation and completes empty screening", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await lockTestProtocol("review-uav-vio");
    await dbQuery("UPDATE literature_reviews SET planned_databases = 'Scopus' WHERE id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_studies WHERE review_id = 'review-uav-vio'");
    await login(page, "kamal@lab.test");
    const root = tPath("/reviews/review-uav-vio");

    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await page.locator("#search-db").fill("Scopus");
    await page.locator("#search-query").fill("UAV AND localization");
    await page.locator("#search-retrieved").fill("5");
    if (!(await page.locator("#automationRemoved").isVisible())) {
      await page.locator("summary", { hasText: "Advanced search metadata" }).first().click();
    }
    await page.locator("#automationRemoved").fill("5");
    await page.getByRole("button", { name: "Log search" }).click();
    await expect(page.getByText("Logged Scopus search")).toBeVisible();

    const confirmBtn = page.getByRole("button", { name: "Confirm all planned sources searched" });
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();
    await expect(page.locator("#search-confirmation")).toContainText("Planned searches confirmed complete");
    await expect(page.locator("#search-confirmation")).toContainText("0 to screen");

    await page.goto(`${root}/screening`, { waitUntil: "networkidle" });
    await expect(page.locator('footer[aria-label="Screening stage status"]')).toContainText("0 eligible");
  });

  test("regression: editing an exported measurement (0.11 -> 0.45) invalidates reporting confirmation", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await lockTestProtocol("review-uav-vio");
    await dbQuery(
      "UPDATE literature_reviews SET planned_databases = 'Scopus', extraction_verification_mode = 'single' WHERE id = 'review-uav-vio'",
    );
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_extraction_values WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_studies WHERE review_id = 'review-uav-vio' AND paper_code != 'P001'");
    await dbQuery(
      "UPDATE review_studies SET pool = 'formal', discovery_method = 'database', screening_stage = 'full_text', final_decision = 'included', full_text_status = 'retrieved' WHERE review_id = 'review-uav-vio'",
    );
    await dbQuery(
      `INSERT INTO review_searches (id, tenant_id, review_id, phase, database_name, query_string, searched_at, records_retrieved, duplicates_removed, created_by_id, position, created_at)
       VALUES ('probe-run', 'tenant-default', 'review-uav-vio', 'formal', 'Scopus', 'VIO', unixepoch(), 1, 0, 'user-kamal', 0, unixepoch())`,
    );
    const [study] = await dbQuery("SELECT id FROM review_studies WHERE review_id = 'review-uav-vio'");
    const studyId = String(study.id);
    await dbQuery(
      `INSERT INTO review_outcomes (id, review_id, study_id, metric, value, unit, condition_note, quote, page, revision)
       VALUES ('probe-outcome', 'review-uav-vio', ?, 'Localization accuracy', '0.11', 'm RMSE', 'EuRoC MH01', 'Extracted from Table 1', '2', 1)`,
      [studyId],
    );

    await login(page, "kamal@lab.test");
    const root = tPath("/reviews/review-uav-vio");

    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm all planned sources searched" }).click();
    await expect(page.locator("#search-confirmation")).toContainText("Planned searches confirmed complete");

    await page.goto(`${root}/reporting`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm reporting complete" }).click();
    await expect(page.locator("#reporting-confirmation")).toContainText("Reporting confirmed complete");

    const beforeRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(beforeRes.status()).toBe(200);
    expect((await beforeRes.json()).outcomes[0].value).toBe("0.11");

    await page.goto(`${root}/studies?sheet=extraction&pool=included&study=${studyId}#repeated-outcomes`, {
      waitUntil: "networkidle",
    });
    const section = page.locator("#repeated-outcomes");
    await section.locator("summary", { hasText: "Repeated outcomes and excerpts" }).click();
    const row = section.locator("details details").filter({ hasText: "EuRoC MH01" }).first();
    await row.locator("> summary").click();
    await row.getByLabel("Measurement", { exact: true }).fill("0.45");
    await row.getByRole("button", { name: "Update measurement" }).click();
    await expect(row.locator("> summary")).toContainText("0.45");

    await page.goto(`${root}/reporting`, { waitUntil: "networkidle" });
    await expect(page.locator("#reporting-confirmation")).toContainText("Reporting confirmation is outdated");
    await expect(page.getByRole("navigation", { name: "Review sections" })).toContainText("Outdated");
  });

  test("regression: editing an exported quality-appraisal justification without changing judgment invalidates reporting confirmation", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await lockTestProtocol("review-uav-vio");
    await dbQuery(
      "UPDATE literature_reviews SET planned_databases = 'Scopus', extraction_verification_mode = 'single' WHERE id = 'review-uav-vio'",
    );
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_extraction_values WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_studies WHERE review_id = 'review-uav-vio' AND paper_code != 'P001'");
    await dbQuery(
      "UPDATE review_studies SET pool = 'formal', discovery_method = 'database', final_decision = 'included', screening_stage = 'full_text', full_text_status = 'retrieved' WHERE review_id = 'review-uav-vio'",
    );
    await dbQuery(
      `INSERT INTO review_searches (id, tenant_id, review_id, phase, database_name, query_string, searched_at, records_retrieved, duplicates_removed, created_by_id, position, created_at)
       VALUES ('qa-note-run', 'tenant-default', 'review-uav-vio', 'formal', 'Scopus', 'VIO', unixepoch(), 1, 0, 'user-kamal', 0, unixepoch())`,
    );
    await login(page, "kamal@lab.test");
    const root = tPath("/reviews/review-uav-vio");

    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm all planned sources searched" }).click();
    await expect(page.locator("#search-confirmation")).toContainText("Planned searches confirmed complete");

    await page.goto(`${root}/reporting`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Confirm reporting complete" }).click();
    const confirmation = page.locator("#reporting-confirmation");
    await expect(confirmation).toContainText("Reporting confirmed complete");

    const exportQuality = async () => {
      const res = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
      expect(res.status()).toBe(200);
      return (await res.json()).qAssessments as { criterionId: string; judgment: string; note: string | null }[];
    };
    const before = await exportQuality();
    const note = "Author correction: only the laboratory trial was blinded.";

    await page.goto(`${root}/synthesis?view=quality`, { waitUntil: "networkidle" });
    const field = page.getByLabel("Note for P001 QA1", { exact: true });
    if (!(await field.isVisible())) {
      await page.locator("summary").filter({ hasText: "Appraise P001" }).first().click();
    }
    await field.fill(note);
    await page.getByRole("button", { name: "Save quality for P001" }).click();
    await expect(page.getByText("Quality appraisal saved for P001")).toBeVisible();

    const after = await exportQuality();
    const changed = after.find((row) => row.note === note);
    expect(changed).toBeDefined();
    const old = before.find((row) => row.criterionId === changed!.criterionId);
    expect(old!.note).not.toBe(note);
    expect(old!.judgment).toBe(changed!.judgment);

    await page.goto(`${root}/reporting`, { waitUntil: "networkidle" });
    await expect(confirmation).toContainText("Reporting confirmation is outdated");
    await expect(page.getByRole("navigation", { name: "Review sections" })).toContainText("Outdated");
  });

  test("regression: partial import with the 1 imported study INCLUDED and fully extracted keeps Searches, Screening, and Extraction incomplete", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await lockTestProtocol("review-uav-vio");
    await dbQuery(
      "UPDATE literature_reviews SET planned_databases = 'Scopus', extraction_verification_mode = 'single' WHERE id = 'review-uav-vio'",
    );
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_extraction_values WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_studies WHERE review_id = 'review-uav-vio' AND paper_code != 'P001'");
    await dbQuery(
      "UPDATE review_studies SET pool = 'formal', discovery_method = 'database', final_decision = 'included', screening_stage = 'full_text', full_text_status = 'retrieved' WHERE review_id = 'review-uav-vio'",
    );
    await dbQuery(
      `INSERT INTO review_searches (id, tenant_id, review_id, phase, database_name, query_string, searched_at, records_retrieved, duplicates_removed, created_by_id, position, created_at)
       VALUES ('partial-incl-run', 'tenant-default', 'review-uav-vio', 'formal', 'Scopus', 'VIO', unixepoch(), 50, 0, 'user-kamal', 0, unixepoch())`,
    );
    await dbQuery(
      `INSERT INTO review_extraction_values (id, tenant_id, review_id, study_id, field_id, status, value, verification_status, is_pilot, created_at, updated_at)
       SELECT 'ev-' || f.id, f.tenant_id, f.review_id, s.id, f.id, 'extracted', '12', 'verified', 0, unixepoch(), unixepoch()
       FROM review_extraction_fields f
       JOIN review_studies s ON s.review_id = f.review_id
       WHERE f.review_id = 'review-uav-vio'`,
    );
    await login(page, "kamal@lab.test");
    const root = tPath("/reviews/review-uav-vio");

    const exportRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json&purpose=final"));
    expect(exportRes.status()).toBe(409);
    const blockers = (await exportRes.json()).blockers.map((b: { code: string }) => b.code);
    expect(blockers).toContain("prisma_unreconciled");

    for (const [path, stage] of [
      ["searches", "Searches"],
      ["screening", "Screening"],
      ["studies", "Extraction"],
    ] as const) {
      await page.goto(`${root}/${path}`, { waitUntil: "networkidle" });
      const footer = page.locator(`footer[aria-label="${stage} stage status"]`);
      await expect(footer).not.toContainText(/✓\s*Complete\b/);
    }
    await expect(page.locator('footer[aria-label="Extraction stage status"]')).toContainText(
      "search imports are not reconciled",
    );
  });

  test("regression: zero reported hits with one imported database record explains the excess without contradictory wording", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await lockTestProtocol("review-uav-vio");
    await dbQuery(
      "UPDATE literature_reviews SET planned_databases = 'Scopus', extraction_verification_mode = 'single' WHERE id = 'review-uav-vio'",
    );
    await dbQuery("DELETE FROM review_searches WHERE review_id = 'review-uav-vio'");
    await dbQuery("DELETE FROM review_studies WHERE review_id = 'review-uav-vio' AND paper_code != 'P001'");
    await dbQuery(
      "UPDATE review_studies SET pool = 'formal', discovery_method = 'database', final_decision = 'included', screening_stage = 'full_text', full_text_status = 'retrieved' WHERE review_id = 'review-uav-vio'",
    );
    await dbQuery(
      `INSERT INTO review_searches (id, tenant_id, review_id, phase, database_name, query_string, searched_at, records_retrieved, duplicates_removed, created_by_id, position, created_at)
       VALUES ('zero-hit-excess', 'tenant-default', 'review-uav-vio', 'formal', 'Scopus', 'VIO', unixepoch(), 0, 0, 'user-kamal', 0, unixepoch())`,
    );
    await login(page, "kamal@lab.test");
    const root = tPath("/reviews/review-uav-vio");

    await page.goto(`${root}/searches`, { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Confirm all planned sources searched" })).toBeDisabled();
    const details = await page.locator("#search-confirmation").innerText();
    const footer = await page.locator('footer[aria-label="Searches stage status"]').innerText();
    expect(details).toContain("0 retrieved in formal searches");
    expect(details).toContain("1 more than logged");
    expect(details).not.toContain("1 identified");
    expect(footer).toContain("1 more database record imported than logged");
    expect(footer).not.toContain("0 database records unaccounted");
  });
});
