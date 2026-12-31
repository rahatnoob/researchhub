// =============================================================
// SYSTEMATIC LITERATURE REVIEWS (Phase 3) — E2E tests
// Covers 3-sheet paper tracker, extraction templates & custom
// fields, Starter mode toggle, 4-pass reading drawer w/ NR/NA &
// pilot flag, citation lineage, Review-of-Reviews matrix, gap
// verification Principle #3 warning, formula-safe CSV exports,
// and cross-tenant isolation.
// =============================================================

import { dbQuery, enableTestReviewFeatures, lockTestProtocol, expect, login, resetDb, tApi, tPath, test } from "./helpers";

test.describe("Systematic literature reviews (Phase 3)", () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test("applies domain template, adds custom field, saves 4-pass extraction (extracted/NR/NA/pilot), lineage & Starter mode", async ({
    page,
  }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/new"));
    await page.getByLabel("Core research problem / topic").fill("Testing Phase 3 extraction tracker and 4-pass reading.");
    await page.getByLabel("Working title").fill("Phase 3 Tracker Verification");
    await page.getByLabel("Screening mode").selectOption("single");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+$/);
    const reviewId = page.url().split("/").pop()!;
    await lockTestProtocol(reviewId);
    await enableTestReviewFeatures(reviewId, { advancedExtraction: true, landscapeGaps: true });

    // Import 2 studies (log a formal search run first per Release 5 traceability)
    await page.goto(tPath(`/reviews/${reviewId}/searches`));
    await page.locator("#search-db").fill("Scopus");
    await page.locator("#search-query").fill("embedded VIO");
    await page.locator("#search-retrieved").fill("2");
    await page.getByRole("button", { name: "Log search" }).click();
    await expect(page.getByText("Logged Scopus search")).toBeVisible();
    const ris = [
      "TY  - JOUR",
      "TI  - Alpha Embedded VIO",
      "AU  - Doe, Jane",
      "PY  - 2024",
      "DO  - 10.1000/p3.alpha",
      "ER  - ",
      "TY  - CONF",
      "TI  - Beta Chased Study",
      "AU  - Ali, Reza",
      "PY  - 2025",
      "DO  - 10.1000/p3.beta",
      "ER  - ",
    ].join("\n");
    await page.locator("#import-text").fill(ris);
    await page.getByRole("button", { name: "Preview & check duplicates" }).click();
    await page.getByRole("button", { name: "Import 2 new studies" }).click();
    await expect(page.getByRole("main").getByText("Imported 2 studies.")).toBeVisible();

    // Sheet 2: apply UAV/VIO template (16 fields) and add 1 custom field (17 total)
    await page.goto(tPath(`/reviews/${reviewId}/studies?sheet=extraction`));
    await page.locator("#tpl-select").selectOption("uav_vio");
    await page.getByRole("button", { name: "Apply template" }).click();
    await expect(page.getByText(/Applied "UAV \/ Robotics \/ VIO" \(16 fields/)).toBeVisible();

    await page.locator("#field-label").fill("Open-source code?");
    await page.locator("#field-pass").selectOption("3");
    await page.locator("#field-type").selectOption("boolean");
    await page.getByRole("button", { name: "Add field" }).click();
    await expect(page.getByText('Added field "Open-source code?"')).toBeVisible();
    await expect(page.getByText("Manage extraction schema (17 fields)")).toBeVisible();

    // Open 4-Pass Reader on P001
    await page.getByRole("link", { name: "Extract", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "Alpha Embedded VIO" })).toBeVisible();

    // Show all passes so we can fill Extracted (with unit, condition, source, pilot), NR, and NA in one save
    await page.getByLabel("Show all passes").check();

    // Localization Accuracy -> Extracted with unit, condition, source, pilot
    const accCard = page
      .locator("div.rounded-md.border.border-slate-200")
      .filter({ hasText: "Localization Accuracy" })
      .first();
    await accCard.locator("select[name^='status__']").selectOption("extracted");
    await accCard.locator("input[name^='value__']").fill("0.12");
    await accCard.locator("input[name^='unit__']").fill("m RMSE");
    await accCard.locator("input[name^='condition__']").fill("EuRoC V1_01");
    await accCard.locator("input[name^='source__']").fill("Table I, p. 5");
    await accCard.locator("input[name^='pilot__']").check();

    // Power Consumption -> NR
    const pwrCard = page.locator("div.rounded-md.border.border-slate-200").filter({ hasText: "Power Consumption" }).first();
    await pwrCard.locator("select[name^='status__']").selectOption("nr");
    await pwrCard.locator("input[name^='source__']").fill("Checked §IV — not reported");

    // Memory Usage -> NA
    const memCard = page.locator("div.rounded-md.border.border-slate-200").filter({ hasText: "Memory Usage" }).first();
    await memCard.locator("select[name^='status__']").selectOption("na");

    await page.getByRole("button", { name: "Save extraction values" }).click();
    await expect(page.getByText("Saved extraction data for P001")).toBeVisible();

    // Save reading progress & Sheet 3 gap notes (including formula injection payload to test CSV sanitization!)
    await page.locator("#study-meta-reading-status").selectOption("full_text_read");
    await page.locator("#study-meta-pass").selectOption("3");
    await page.locator("#study-meta-relevance").selectOption("high");
    await page.locator("#study-meta-limitations").fill('=HYPERLINK("http://evil.example","click")');
    await page.locator("#study-meta-potential-gap").fill("Missing energy telemetry on flight hardware.");
    await page.getByRole("button", { name: "Save reading & gap notes" }).click();
    await expect(page.getByText("Saved reading & gap notes for P001")).toBeVisible();

    // Reload Sheet 2 and verify persisted Extracted, NR, NA, Pilot, and Starter mode toggle
    await page.goto(tPath(`/reviews/${reviewId}/studies?sheet=extraction`));
    await expect(page.getByText("0.12 m RMSE [EuRoC V1_01] (Table I, p. 5)")).toBeVisible();
    await expect(page.getByText("Pilot", { exact: true })).toBeVisible();
    await expect(page.getByText("NR", { exact: true })).toBeVisible();
    await expect(page.getByText("NA", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: /Starter mode \(5\)/ }).click();
    await expect(page.getByText(/Starter mode \(§17\):/)).toBeVisible();
    await expect(page.locator("th", { hasText: "Power Consumption" })).toHaveCount(0);

    // Link P002 citation lineage -> seeded from P001 and verify on Sheet 1
    await page.goto(tPath(`/reviews/${reviewId}/studies?sheet=inventory`));
    await page.getByRole("link", { name: "4-Pass Read" }).nth(1).click();
    await page.locator("#study-meta-discovery").selectOption("backward_citation");
    await page.locator("#study-meta-seeded").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Save reading & gap notes" }).click();
    await expect(page.getByText("Saved reading & gap notes for P002")).toBeVisible();

    await page.goto(tPath(`/reviews/${reviewId}/studies?sheet=inventory`));
    await expect(page.getByText("Seeded from P001")).toBeVisible();
    await expect(page.getByLabel("Pass completed for P001")).toHaveValue("3");

    // Verify formula-safe CSV exports
    const invRes = await page.request.get(tApi(`/reviews/${reviewId}/export?format=csv-inventory`));
    expect(invRes.ok()).toBe(true);
    expect(await invRes.text()).toContain("Seeded From");

    const extFullRes = await page.request.get(tApi(`/reviews/${reviewId}/export?format=csv-extraction`));
    expect(extFullRes.ok()).toBe(true);
    const extFullText = await extFullRes.text();
    expect(extFullText).toContain("0.12 m RMSE [EuRoC V1_01] (Table I, p. 5)");
    expect(extFullText).toContain('"NR"');
    expect(extFullText).toContain('"NA"');

    const extStarterRes = await page.request.get(tApi(`/reviews/${reviewId}/export?format=csv-extraction&starter=1`));
    expect(extStarterRes.ok()).toBe(true);
    expect(await extStarterRes.text()).not.toContain("Power Consumption");

    const gapsRes = await page.request.get(tApi(`/reviews/${reviewId}/export?format=csv-gaps`));
    expect(gapsRes.ok()).toBe(true);
    const gapsText = await gapsRes.text();
    expect(gapsText).toContain("\"'=HYPERLINK");

    await page.goto(tPath(`/reviews/${reviewId}/studies?sheet=extraction`));
    const trigger = page.getByText("0.12 m RMSE [EuRoC V1_01] (Table I, p. 5)");
    await trigger.click();
    const editor = page.getByRole("dialog");
    const value = editor.getByLabel("Reported value");
    await expect(value).toBeFocused();
    await value.fill("invalid");
    await editor.getByRole("button", { name: "Save cell" }).click();
    await expect(editor.getByText(/numeric field/)).toBeVisible();
    await expect(value).toHaveValue("invalid");
    await editor.getByRole("button", { name: "NR (Not Reported)" }).click();
    await editor.getByRole("button", { name: "Extracted" }).click();
    await expect(value).toHaveValue("invalid");
    page.once("dialog", (prompt) => prompt.dismiss());
    await page.keyboard.press("Escape");
    await expect(value).toHaveValue("invalid");
    await editor.getByRole("button", { name: "Clear", exact: true }).click();
    await editor.getByRole("button", { name: "Clear cell", exact: true }).click();
    await expect(editor).toBeHidden();
    await page.reload();
    await expect(trigger).toHaveCount(0);
    await expect(page.getByText("NR", { exact: true })).toBeVisible();
  });

  test("manages Review-of-Reviews matrix, enforces Principle #3 corroboration warning, and isolates cross-tenant access", async ({
    page,
  }) => {
    await login(page, "arif@lab.test");
    // Make the three studies eligible for formal gap verification.
    await dbQuery("update review_studies set final_decision='included' where review_id='review-uav-vio' and pool='formal'");
    await page.goto(tPath("/reviews/review-uav-vio/landscape"));

    // Verify pinned Proposed Review row & seeded Principle #3 warning on Gap 2
    await expect(page.getByText("Proposed Review", { exact: true })).toBeVisible();
    await expect(page.getByText(/Single-paper limitation — needs corroboration \(1 supporting/)).toBeVisible();
    await expect(page.getByText(/Corroborated \(2 supporting · 1 challenging\)/)).toBeVisible();

    // Add a new existing review with separate coverage dates vs publication year
    await page.locator("#exrev-title").fill("Onboard Perception for Micro Aerial Vehicles");
    await page.locator("#exrev-authors").fill("Patel et al. (2024)");
    await page.locator("#exrev-pubyear").fill("2024");
    await page.locator("#exrev-covstart").fill("2016");
    await page.locator("#exrev-covend").fill("2021");
    await page.locator("#exrev-dim-0").fill("Yes");
    await page.locator("#exrev-dim-3").fill("Limited");
    await page.getByRole("button", { name: "Add existing review" }).click();
    await expect(page.getByText("Added Patel et al. (2024) to comparison matrix")).toBeVisible();

    await page.reload();
    await expect(page.getByText("Patel et al. (2024)")).toBeVisible();
    await expect(page.getByText("2016–2021")).toBeVisible();
    await expect(page.getByText("3y search lag")).toBeVisible();

    // Create a candidate gap, verify single-paper warning, then corroborate with 2nd supporting + 1 challenging study
    await page.locator("#gap-title").fill("Lack of outdoor rain robustness benchmarks");
    await page.locator("#gap-signal").selectOption("Missing deployment evidence");
    await page.getByRole("button", { name: "Add research gap" }).click();
    await expect(page.getByText("Research gap added")).toBeVisible();

    const newGapCard = page
      .locator("div.rounded-lg")
      .filter({ hasText: "Lack of outdoor rain robustness benchmarks" })
      .first();
    await newGapCard.locator("select[name='studyId']").selectOption({ index: 1 });
    await newGapCard.locator("select[name='stance']").selectOption("supports");
    await newGapCard.getByRole("button", { name: "Link study" }).click();
    await expect(
      newGapCard.getByText(/Single-paper limitation — needs corroboration \(1 supporting · 0 challenging\)/),
    ).toBeVisible();

    await newGapCard.locator("select[name='studyId']").selectOption({ index: 2 });
    await newGapCard.locator("select[name='stance']").selectOption("supports");
    await newGapCard.getByRole("button", { name: "Link study" }).click();
    await expect(newGapCard.getByText(/Corroborated \(2 supporting\)/)).toBeVisible();

    await newGapCard.locator("select[name='studyId']").selectOption({ index: 3 });
    await newGapCard.locator("select[name='stance']").selectOption("challenges");
    await newGapCard.getByRole("button", { name: "Link study" }).click();
    await expect(newGapCard.getByText(/Corroborated \(2 supporting · 1 challenging\)/)).toBeVisible();

    // Existing-reviews CSV contains Proposed Review row + new entry
    const erCsvRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=csv-existing-reviews"));
    expect(erCsvRes.ok()).toBe(true);
    const erCsv = await erCsvRes.text();
    expect(erCsv).toContain("Patel et al. (2024)");
    expect(erCsv).toContain("Proposed Review:");

    // Cross-tenant isolation check
    await page.context().clearCookies();
    await login(page, "bio-admin@bio.test");
    expect((await page.request.get(tApi("/reviews/review-uav-vio/export?format=csv-extraction", "bio-lab"))).status()).toBe(
      404,
    );
    expect((await page.request.get(tApi("/reviews/review-uav-vio/export?format=csv-gaps", "default"))).status()).toBe(403);
    await page.goto(tPath("/reviews/review-uav-vio/studies", "bio-lab"));
    await expect(page.getByText(/doesn't exist/i)).toBeVisible();
  });
});

test("linked observations, paired appraisal, descriptive statistics and RQ certainty", async ({ page }) => {
  await resetDb();
  await login(page, "arif@lab.test");
  await lockTestProtocol("review-uav-vio");
  const base = tPath("/reviews/review-uav-vio");
  await page.goto(base + "/studies?sheet=extraction&pool=included");
  await page.getByRole("link", { name: "Extract", exact: true }).first().click();
  await expect(page).toHaveURL(/study=/);
  const reader = page.url();
  await page.getByText(/Repeated outcomes and excerpts/).click();
  await page.getByLabel("Outcome or metric", { exact: true }).fill("Latency");
  await page.getByLabel("Measurement", { exact: true }).fill("17");
  await page.getByLabel("Measurement unit", { exact: true }).fill("ms");
  await page.getByLabel("Dataset / hardware / time point").fill("Trial A");
  await page.getByRole("button", { name: "Add measurement" }).click();
  await expect(page.getByText("Repeated outcomes and excerpts (1)")).toBeVisible();
  await page.getByText("Independent extraction and appraisal").click();
  await page.getByLabel("Independent judgment").selectOption("yes");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Submit independent quality" }).click();
  await expect(page.getByText(/Waiting for a second reviewer/)).toBeVisible();
  await page.context().clearCookies();
  await login(page, "kamal@lab.test");
  await page.goto(reader);
  await page.getByText("Independent extraction and appraisal").click();
  await page.getByLabel("Independent judgment").selectOption("no");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Submit independent quality" }).click();
  await expect(page.getByText(/· Discrepancy/)).toBeVisible();
  await page.goto(base + "/synthesis?view=compare");
  await expect(page.getByText(/Latency · ms · Trial A/)).toBeVisible();
  await page.goto(base + "/synthesis?view=answers");
  const answer = page.locator("form").filter({ has: page.getByLabel("Answer RQ1", { exact: true }) });
  await answer.getByRole("checkbox", { name: "P001" }).check();
  await answer.getByLabel("Answer RQ1").fill("Observed in one study");
  await answer.getByLabel("Certainty").selectOption("GRADE · Low");
  await answer.getByPlaceholder("Reasons for certainty and limitations").fill("Indirectness");
  await answer.getByRole("button", { name: "Save answer" }).click();
  await expect(page.getByText("Observed in one study [P001]")).toBeVisible();
});
