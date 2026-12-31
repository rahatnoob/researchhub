import { enableTestReviewFeatures, lockTestProtocol } from "./helpers";
// =============================================================
// SYSTEMATIC LITERATURE REVIEWS (Phase 2) — E2E tests
// Covers search log, RIS batch import & deduplication, exploratory
// → formal promotion, single-reviewer screening w/ mandatory EC,
// dual-blind vote blinding & conflict resolution, PRISMA 2020 SVG,
// checklist notes, and cross-tenant export isolation.
// =============================================================

import { expect, login, resetDb, tApi, tPath, test } from "./helpers";

test.describe("Systematic literature reviews (Phase 2)", () => {
  test.beforeEach(async () => {
    await resetDb();
    await lockTestProtocol("review-uav-vio");
  });

  test("logs database search, previews & imports RIS with dedup, and promotes exploratory study", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/searches"));

    // Log a formal search
    await page.locator("#search-db").fill("Web of Science");
    await page.locator("#search-query").fill('TS=("UAV" AND "visual-inertial odometry")');
    await page.locator("#search-retrieved").fill("10");
    await page.getByRole("button", { name: "Log search" }).click();
    await expect(page.getByText("Logged Web of Science search")).toBeVisible();

    // Paste RIS with 2 fresh entries + 1 consistent duplicate DOI matching seeded P001 (10.1109/TRO.2018.2853729)
    const risBatch = [
      "TY  - JOUR",
      "TI  - VINS-Mono: A Robust and Versatile Monocular Visual-Inertial State Estimator",
      "PY  - 2018",
      "DO  - 10.1109/TRO.2018.2853729",
      "ER  - ",
      "TY  - CONF",
      "TI  - TinyVIO: Ultra-Low-Power Odometry for Micro-UAVs",
      "AU  - Rahman, A.",
      "PY  - 2025",
      "DO  - 10.1109/TEST.2025.0001",
      "AB  - Runs at 120 Hz on an embedded ARM Cortex-M7.",
      "ER  - ",
      "TY  - JOUR",
      "TI  - Event-Based Visual-Inertial Navigation Survey",
      "AU  - Kim, S.",
      "PY  - 2024",
      "DO  - 10.1109/TEST.2024.0002",
      "ER  - ",
    ].join("\n");

    await page.locator("#import-text").fill(risBatch);
    await page.getByRole("button", { name: "Preview & check duplicates" }).click();
    await expect(page.getByText("Preview: 2 new · 1 duplicate skipped")).toBeVisible();
    await expect(page.getByText("Duplicate DOI")).toBeVisible();

    await page.getByRole("button", { name: "Import 2 new studies" }).click();
    await expect(page.getByRole("main").getByText("Imported 2 studies, skipped 1 duplicate.")).toBeVisible();
    const studyPool = page.getByLabel("Study pool");
    await expect(studyPool.getByText("TinyVIO: Ultra-Low-Power Odometry for Micro-UAVs")).toBeVisible();
    await expect(studyPool.getByText("P005")).toBeVisible();
    await expect(studyPool.getByText("P006")).toBeVisible();

    // Promote exploratory P004 to formal pool (resets decision to pending)
    await page.goto(tPath("/reviews/review-uav-vio/searches?pool=exploratory"));
    await expect(page.getByLabel("Study pool").getByText("P004")).toBeVisible();
    await page.getByRole("button", { name: "Promote to formal" }).click();
    await expect(page.getByText("P004 moved to formal pool (pending screening)")).toBeVisible();
  });

  test("single-reviewer screening enforces mandatory full-text EC, updates PRISMA 2020 & exports", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/new"));
    await page.getByLabel("Core research problem / topic").fill("Evaluating single-reviewer screening and PRISMA 2020 counts.");
    await page.getByLabel("Working title").fill("PRISMA Single Reviewer Check");
    await page.getByLabel("Screening mode").selectOption("single");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+$/);
    const reviewId = page.url().split("/").pop()!;

    // Add 1 RQ + 1 EC in self-contained Protocol
    await page.goto(tPath(`/reviews/${reviewId}/protocol`));
    await page.getByRole("textbox", { name: "Research question" }).fill("What methods are evaluated?");
    await page.getByRole("button", { name: "Add research question" }).click();
    await expect(page.getByText("What methods are evaluated?")).toBeVisible();

    await page.locator("#exclusion-description").fill("No quantitative metrics reported.");
    await page.getByRole("button", { name: "Add EC" }).click();
    await expect(page.getByText("No quantitative metrics reported.")).toBeVisible();

    await lockTestProtocol(reviewId);
    await enableTestReviewFeatures(reviewId, { prismaChecklist: true });
    // Import 2 studies (log a formal search run first per Release 5 traceability)
    await page.goto(tPath(`/reviews/${reviewId}/searches`));
    await page.locator("#search-db").fill("IEEE Xplore");
    await page.locator("#search-query").fill('("alpha" OR "beta")');
    await page.locator("#search-retrieved").fill("2");
    await page.getByRole("button", { name: "Log search" }).click();
    await expect(page.getByText("Logged IEEE Xplore search")).toBeVisible();
    const ris = [
      "TY  - JOUR",
      "TI  - Study Alpha With Metrics",
      "PY  - 2024",
      "DO  - 10.1000/alpha.2024",
      "ER  - ",
      "TY  - JOUR",
      "TI  - Study Beta Without Metrics",
      "PY  - 2025",
      "DO  - 10.1000/beta.2025",
      "ER  - ",
    ].join("\n");
    await page.locator("#import-text").fill(ris);
    await page.getByRole("button", { name: "Preview & check duplicates" }).click();
    await page.getByRole("button", { name: "Import 2 new studies" }).click();
    await expect(page.getByRole("main").getByText("Imported 2 studies.")).toBeVisible();

    // Stage 1: advance both to full-text
    await page.goto(tPath(`/reviews/${reviewId}/screening?view=ta`));
    await page.getByRole("button", { name: "List", exact: true }).click();
    const selectVisible = page.getByRole("checkbox", { name: /Select all visible/ });
    await selectVisible.check();
    await expect(page.locator('input[name="studyIds"]')).toHaveCount(2);
    const search = page.getByLabel("Filter screening queue");
    await search.fill("no results here");
    await expect(page.getByText("0 of 2 studies shown")).toBeVisible();
    await expect(page.locator('input[name="studyIds"]')).toHaveCount(0);
    await page.getByRole("button", { name: "Clear queue filters" }).click();
    await expect(search).toHaveValue("");
    await search.fill("Alpha");
    await selectVisible.check();
    await expect(page.locator('input[name="studyIds"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByText("0 of 1 studies shown")).toBeVisible();
    await page.reload();
    await expect(search).toHaveValue("Alpha");
    await page.getByRole("button", { name: "Clear queue filters" }).click();
    await expect(page.getByText("Study Beta Without Metrics")).toBeVisible();
    await page.getByRole("button", { name: "Send to full text" }).first().click();
    await expect(page.getByText("P002 advanced to full-text screening")).toBeVisible();

    // Stage 2: verify exclude without predefined EC is refused (even with free-text note)
    await page.goto(tPath(`/reviews/${reviewId}/screening?view=ft`));
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(
      page.getByRole("alert").filter({ hasText: /requires selecting a predefined exclusion criterion \(EC\)/i }),
    ).toBeVisible();

    // Include P001
    await page.getByRole("button", { name: "Include" }).first().click();
    await expect(page.getByText("P001 included in review")).toBeVisible();

    // Exclude P002 with EC1
    await page.locator("select[name='criterionId']").first().selectOption({ index: 1 });
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(page.getByText("P002 excluded at full-text stage")).toBeVisible();

    // Verify PRISMA 2020 diagram and checklist persistence
    await page.goto(tPath(`/reviews/${reviewId}/screening?view=prisma`));
    await expect(page.getByRole("img", { name: /PRISMA 2020 flow diagram: 1 studies included/i })).toBeVisible();
    await page.getByRole("button", { name: /Check PRISMA: 1\. Identify the report/i }).click();
    await expect(page.getByRole("button", { name: /Uncheck PRISMA: 1\. Identify the report/i })).toBeVisible();

    const firstNoteInput = page.getByLabel(/Location note for 1\. Identify the report/i);
    await firstNoteInput.fill("Title page, p. 1");
    await page.getByRole("button", { name: "Save note" }).first().click();
    await expect(page.getByText("Location note saved").first()).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/Location note for 1\. Identify the report/i)).toHaveValue("Title page, p. 1");

    // Verify export API formats (prisma-svg, bib, ris)
    const svgRes = await page.request.get(tApi(`/reviews/${reviewId}/export?format=prisma-svg`));
    expect(svgRes.ok()).toBe(true);
    expect(await svgRes.text()).toContain("Total n = 1");

    const bibRes = await page.request.get(tApi(`/reviews/${reviewId}/export?format=bib&pool=included`));
    expect(bibRes.ok()).toBe(true);
    expect(await bibRes.text()).toContain("Study Alpha With Metrics");

    const risRes = await page.request.get(tApi(`/reviews/${reviewId}/export?format=ris&pool=included`));
    expect(risRes.ok()).toBe(true);
    expect(await risRes.text()).toContain("TY  - JOUR");
  });

  test("dual-blind hides peer vote until user votes, flags conflict, resolves, and isolates cross-tenant exports", async ({ page }) => {
    // 1. Kamal opens seeded UAV review (Arif already voted 'include' on P002)
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ta"));
    await expect(page.getByText("1 vote recorded (hidden until you vote)")).toBeVisible();
    await expect(page.getByText("Arif Hasan:")).toHaveCount(0);

    // Kamal votes 'exclude' → conflict triggered!
    await page.getByRole("button", { name: "Exclude" }).first().click();
    await expect(page.getByText(/Conflict recorded on P002/)).toBeVisible();

    // Resolve conflict as advance to full-text
    await page.goto(tPath("/reviews/review-uav-vio/screening?view=conflicts"));
    await expect(page.getByText("P002", { exact: true })).toBeVisible();
    await expect(page.getByRole("list").getByText("Arif Hasan")).toBeVisible();
    await expect(page.getByRole("list").getByText("Dr. Kamal Hossain")).toBeVisible();
    // Direct adjudication without escalation or override must be refused first
    await page.getByRole("button", { name: "Resolve conflict" }).click();
    await expect(page.getByText(/Manager override|Request adjudication/i).first()).toBeVisible();

    // Discard preserved draft if shown, then resolve via documented manager override
    const discardBtn = page.getByRole("button", { name: "Discard draft" });
    if (await discardBtn.isVisible().catch(() => false)) {
      await discardBtn.click();
    }
    await page.getByLabel(/Override consensus workflow/).check();
    await page.getByLabel("Resolution note").first().fill("Manager override to advance P002 to full-text.");
    await page.getByRole("button", { name: "Resolve conflict" }).click();
    await expect(page.getByText("Conflict resolved for P002")).toBeVisible();

    await page.goto(tPath("/reviews/review-uav-vio/screening?view=ft"));
    await expect(page.getByText("P002", { exact: true })).toBeVisible();

    // 2. Cross-tenant export refusal
    await page.context().clearCookies();
    await login(page, "bio-admin@bio.test");
    const wrongTenant = await page.request.get(tApi("/reviews/review-uav-vio/export?format=prisma-svg", "bio-lab"));
    expect(wrongTenant.status()).toBe(404);
    const foreignSlug = await page.request.get(tApi("/reviews/review-uav-vio/export?format=bib", "default"));
    expect(foreignSlug.status()).toBe(403);
  });
});
