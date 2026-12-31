// =============================================================
// SYSTEMATIC LITERATURE REVIEWS (Phase 1) — E2E tests
// Covers creation, topic evaluation, PICOC/PCC, checklists, RQs,
// IC/EC criteria, protocol lock + change log, linked SLR project,
// and strict group & tenant isolation.
// =============================================================

import { dbQuery, expect, login, resetDb, switchUser, tApi, tPath, test } from "./helpers";

test.describe("Systematic literature reviews (Phase 1)", () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test("researcher creates a review, fills topic evaluation, PICOC, checklists, RQs & criteria", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.getByRole("link", { name: "Reviews" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews$/);

    // Seeded review is visible
    await expect(page.getByText(/Visual-Inertial Odometry for Resource-Constrained UAV Navigation/)).toBeVisible();

    // Create a brand new review
    await page.getByRole("link", { name: "New review" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews\/new$/);
    await page
      .getByLabel("Core research problem / topic")
      .fill("Evaluating lightweight anomaly detection on constrained IoT edge nodes.");
    await page.getByLabel("Working title").fill("Edge Anomaly Detection SLR");
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+$/);
    const reviewUrl = page.url();
    await expect(page.getByRole("heading", { name: "Edge Anomaly Detection SLR" })).toBeVisible();

    // New reviews start in Lean SLR mode; supervisor enables Topic coaching & beginner checklists
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(reviewUrl);
    await page.getByText("Configure optional SLR modules for researchers").click();
    await page.getByRole("checkbox", { name: /Topic coaching & beginner checklists/ }).check();
    await page.getByRole("button", { name: "Save workflow modules" }).click();
    await expect(page.getByText("Workflow modules updated")).toBeVisible();

    // Researcher now sees the coaching tools & checklists
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto(reviewUrl);

    // Save Topic Assessment (Grandma + Newspaper + Citation tests)
    await page.getByLabel("Plain-language version").fill("How can tiny sensors spot hacks without draining their battery?");
    await page
      .getByLabel("Real-world need / why it matters")
      .fill("Smart-home and industrial IoT devices face constant attacks.");
    await page.getByRole("checkbox", { name: /Missing real-world deployment evidence/ }).check();
    await page.getByRole("button", { name: "Save topic assessment" }).click();
    await expect(page.getByText("Topic assessment saved")).toBeVisible();

    // Navigate to Protocol & Criteria, add RO1/RO2, RQ1, IC1 & EC1 directly inside Protocol
    await page.goto(`${reviewUrl}/protocol`);
    await page
      .getByRole("textbox", { name: "Research objective" })
      .fill("Catalog lightweight anomaly detection architectures for edge sensors.");
    await page.getByRole("button", { name: "Add research objective" }).click();
    await expect(page.getByText("Catalog lightweight anomaly detection architectures for edge sensors.")).toBeVisible();
    await expect(page.getByLabel("Research objectives").getByText("RO1:")).toBeVisible();

    await page
      .getByRole("textbox", { name: "Research objective" })
      .fill("Synthesize accuracy versus power trade-offs on real deployments.");
    await page.getByRole("button", { name: "Add research objective" }).click();
    await expect(page.getByLabel("Research objectives").getByText("RO2:")).toBeVisible();

    await page
      .getByRole("textbox", { name: "Research question" })
      .fill("Which lightweight anomaly detectors run on microcontrollers?");
    await page.getByRole("button", { name: "Add research question" }).click();
    await expect(page.getByText("Which lightweight anomaly detectors run on microcontrollers?")).toBeVisible();
    await expect(page.getByLabel("Research questions").getByText("RQ1:")).toBeVisible();

    await page.getByLabel("Inclusion criterion").fill("Evaluates anomaly detection on IoT or edge devices.");
    await page.getByRole("button", { name: "Add IC" }).click();
    await expect(page.getByText("Evaluates anomaly detection on IoT or edge devices.")).toBeVisible();

    await page.getByLabel("Exclusion criterion").fill("Cloud-only approaches with no edge evaluation.");
    await page.getByRole("button", { name: "Add EC" }).click();
    await expect(page.getByText("Cloud-only approaches with no edge evaluation.")).toBeVisible();

    // Overview shows compact read-only summary linking to Protocol
    await page.goto(reviewUrl);
    await expect(page.getByRole("link", { name: "Edit in Protocol →" })).toBeVisible();
    await expect(page.getByLabel("Research objectives").getByText("RO1")).toBeVisible();
    await expect(page.getByLabel("Research questions").getByText("RQ1", { exact: true })).toBeVisible();

    // Toggle a preliminary checklist item
    await page.getByRole("button", { name: /Check: Find 5 foundational or influential papers/ }).click();
    await expect(page.getByRole("button", { name: /Uncheck: Find 5 foundational or influential papers/ })).toBeVisible();

    // Reload and confirm persistence
    await page.reload();
    await expect(page.getByLabel("Plain-language version")).toHaveValue(
      "How can tiny sensors spot hacks without draining their battery?",
    );
    await expect(page.getByRole("button", { name: /Uncheck: Find 5 foundational or influential papers/ })).toBeVisible();
  });

  test("enforces tenant and group isolation, server-side checks, and scoped search", async ({ page }) => {
    // 1. Mim (different group in default tenant) cannot view or see Arif's UAV review
    await login(page, "mim@lab.test");
    await page.goto(tPath("/reviews"));
    await expect(page.getByText(/Visual-Inertial Odometry for Resource-Constrained UAV Navigation/)).toHaveCount(0);
    await page.goto(tPath("/reviews/review-uav-vio"));
    await expect(page).toHaveURL(/\/t\/default\/forbidden$/);

    // 2. Bio-lab admin cannot view default tenant's review (renders 404 not-found page)
    await page.context().clearCookies();
    await login(page, "bio-admin@bio.test");
    await page.goto(tPath("/reviews/review-uav-vio", "bio-lab"));
    await expect(page.getByRole("heading", { name: "That systematic review doesn't exist" })).toBeVisible();

    // 3. Search in default tenant finds default review and never leaks bio-lab review
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    const searchUav = await page.request.get(tApi("/search?q=Odometry"));
    expect(searchUav.ok()).toBe(true);
    const uavJson = (await searchUav.json()) as { results: { type: string; title: string }[] };
    expect(uavJson.results.some((r) => r.type === "Review" && r.title.includes("Visual-Inertial Odometry"))).toBe(true);

    const searchBio = await page.request.get(tApi("/search?q=Protein"));
    const bioJson = (await searchBio.json()) as { results: { type: string; title: string }[] };
    expect(bioJson.results.some((r) => r.type === "Review")).toBe(false);

    // 4. Stale form submission after switching to non-member (Mim) is refused by the server
    await page.goto(tPath("/reviews/review-uav-vio"));
    await switchUser(page, "mim@lab.test");
    await page.getByLabel("Plain-language version").fill("Tampered text");
    await page.getByRole("button", { name: "Save topic assessment" }).click();
    await expect(page).toHaveURL(/\/forbidden$/);

    const [row] = await dbQuery("select topic_evaluation from literature_reviews where id = ?", ["review-uav-vio"]);
    expect(String(row.topic_evaluation)).not.toContain("Tampered text");
  });

  test("supervisor approves topic, locks protocol, logs post-lock amendment, and creates linked SLR project", async ({
    page,
  }) => {
    // First test lock validation on a review with 0 RQs and 0 ICs
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/new"));
    await page.getByLabel("Core research problem / topic").fill("Testing protocol lock validation requirements.");
    await page.getByLabel("Working title").fill("Empty Protocol Check");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+$/);
    const emptyId = page.url().split("/").pop()!;

    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath(`/reviews/${emptyId}/protocol`));
    await page.getByRole("button", { name: "Lock protocol" }).click();
    await expect(page.getByText(/at least 1 research question/i)).toBeVisible();

    // Now lock the seeded UAV review (already has 3 RQs and 3 ICs)
    await page.goto(tPath("/reviews/review-uav-vio/protocol"));
    await page.getByRole("button", { name: "Lock protocol" }).click();
    await expect(page.getByText("Formal protocol is locked")).toBeVisible();
    await expect(page.getByText(/Protocol locked \(3 RQs, 3 ICs\)/)).toBeVisible();

    // Post-lock criterion addition records an amendment with rationale
    await page
      .getByLabel("Inclusion criterion")
      .fill("Provides open-source evaluation scripts or reproducible benchmark config.");
    await page.locator("#inclusion-changeRationale").fill("Ensure reproducibility assessment is explicit.");
    await page.getByRole("button", { name: "Add IC" }).click();
    await expect(
      page.getByText("Added IC4: Provides open-source evaluation scripts or reproducible benchmark config."),
    ).toBeVisible();
    await expect(page.getByText(/Ensure reproducibility assessment is explicit\./)).toBeVisible();

    // Create linked SLR project with 5 milestones
    await page.goto(tPath("/reviews/review-uav-vio"));
    await page.getByRole("button", { name: "Create linked SLR project" }).click();
    await expect(page.getByRole("link", { name: /Open linked project/ })).toBeVisible();

    await page.getByRole("link", { name: /Open linked project/ }).click();
    await expect(page.getByRole("heading", { name: /Milestones \(5\)/ })).toBeVisible();
    await expect(page.getByRole("listitem", { name: /Milestone Exploratory investigation & topic approval/ })).toBeVisible();
    await expect(page.getByRole("listitem", { name: /Milestone Evidence synthesis & manuscript drafting/ })).toBeVisible();
  });
});

test("clear review search and stage together on a phone", async ({ page }) => {
  await resetDb();
  await login(page, "arif@lab.test");
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto(tPath("/reviews?stage=completed&q=unmatched"));
  await expect(page.getByText(/No reviews match/)).toBeVisible();
  await page.getByRole("link", { name: "Clear search and filters" }).click();
  await expect(page).toHaveURL(/\/t\/default\/reviews$/);
  await expect(page.getByLabel("Search reviews")).toHaveValue("");
  await expect(page.getByText(/Visual-Inertial Odometry for Resource-Constrained UAV Navigation/)).toBeVisible();
});

test("manager reorders questions, preserves the locked version and archives a protocol copy", async ({ page }) => {
  await resetDb();
  await login(page, "kamal@lab.test");
  const base = tPath("/reviews/review-uav-vio");
  await page.goto(base + "/protocol");
  await page.getByRole("button", { name: "Lock protocol" }).click();
  await expect(page.getByText("Original protocol v1.0")).toBeVisible();
  await page.getByRole("link", { name: "Manage records" }).click();
  await expect(page).toHaveURL(/\/manage$/);
  const first = page.locator("details").filter({ hasText: "RQ1" }).first();
  await first.locator("summary").click();
  await first.getByRole("textbox", { name: "Question", exact: true }).fill("Which methods report memory usage?");
  await first.getByLabel("Position").fill("2");
  await first.getByLabel("Amendment rationale").fill("Clarify measurement scope");
  const code = first.getByRole("textbox", { name: "Code", exact: true });
  await code.fill("RQ2");
  await first.getByRole("button", { name: "Save changes" }).click();
  await expect(first.getByRole("alert")).toContainText("already in use");
  await expect(first.getByRole("textbox", { name: "Question", exact: true })).toHaveValue(
    "Which methods report memory usage?",
  );
  await code.fill("RQ1");
  await first.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Changes saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator("summary").filter({ hasText: "2. RQ1" })).toContainText("memory usage");
  await page.goto(base + "/protocol");
  await expect(page.getByText("Clarify measurement scope")).toBeVisible();
  await page.getByText("Original protocol v1.0").click();
  await expect(page.getByTestId("protocol-baseline")).toContainText("RQ1");
  await expect(page.getByTestId("protocol-baseline")).not.toContainText("Which methods report memory usage?");
  await page.goto(base + "/manage");
  await page.getByRole("button", { name: "Duplicate protocol" }).click();
  await expect(page.getByRole("heading", { name: /Copy of Visual/ })).toBeVisible();
  await page.getByRole("link", { name: "Manage records" }).click();
  await page.getByRole("button", { name: "Archive review" }).click();
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();
  await page.goto(tPath("/reviews?archived=yes"));
  await page.getByRole("link", { name: /Copy of Visual/ }).click();
  await page.getByRole("link", { name: "Manage records" }).click();
  await page.getByRole("button", { name: "Restore review" }).click();
  await expect(page.getByRole("heading", { name: /Copy of Visual/ })).toBeVisible();
  await expect(page.getByText("Archived", { exact: true })).toHaveCount(0);
});

test("pre-lock work stays exploratory and managers can limit criteria to a screening stage", async ({ page }) => {
  await resetDb();
  await login(page, "kamal@lab.test");
  const root = tPath("/reviews/review-uav-vio");
  await page.goto(root + "/searches");
  await expect(page.locator("#import-pool")).toHaveValue("exploratory");
  await expect(page.locator("#search-phase")).toHaveValue("exploratory");
  await expect(page.locator('#import-pool option[value="formal"]')).toHaveCount(0);
  await page.goto(root + "/protocol");
  await page.locator("#exclusion-description").fill("No benchmark results in full text");
  await page.locator("#exclusion-stage").selectOption("Full text");
  await page.getByRole("button", { name: "Add EC" }).click();
  await expect(page.getByText("No benchmark results in full text", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Lock protocol" }).click();
  await expect(page.getByText("Formal protocol is locked")).toBeVisible();
  await page.goto(root + "/screening?view=ta");
  await expect(page.getByLabel("Filter screening queue")).toBeVisible();
  await expect(page.locator("select[name=criterionId] option").filter({ hasText: "No benchmark results" })).toHaveCount(0);
  await page.goto(root + "/searches");
  await expect(page.locator("#import-pool")).toHaveValue("formal");
});

test("new reviews default to lean SLR and only supervisors can configure optional modules", async ({ page }) => {
  await resetDb();

  // 1. Researcher creates a new review — starts in Lean SLR mode without supervisor module controls
  await login(page, "arif@lab.test");
  await page.goto(tPath("/reviews/new"));
  await expect(page.getByText("Optional SLR modules (supervisor configuration)")).toHaveCount(0);
  await page
    .getByLabel("Core research problem / topic")
    .fill("Comparing lightweight cryptographic protocols for battery-powered wearables.");
  await page.getByLabel("Working title").fill("Lean Default SLR");
  await page.getByRole("button", { name: "Create review" }).click();
  await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+$/);
  const reviewUrl = page.url();
  const reviewId = reviewUrl.split("/").pop()!;

  // Core 6 steps + Overview visible; optional tabs and coaching forms hidden
  const nav = page.getByRole("navigation", { name: "Review sections" });
  await expect(nav.getByRole("link", { name: /Overview/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Protocol/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Searches/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Screening/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Extraction/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Synthesis/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Reporting & PRISMA/ })).toBeVisible();
  await expect(nav.getByRole("link", { name: /Landscape & Gaps/ })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: /Manuscript & Venues/ })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: /Manage records/ })).toHaveCount(0);
  await expect(page.getByLabel("Plain-language version")).toHaveCount(0);
  await expect(page.getByText("Configure optional SLR modules for researchers")).toHaveCount(0);

  // Disabled module routes show a clean notice without Enable button for researchers
  await page.goto(`${reviewUrl}/landscape`);
  await expect(page.getByRole("heading", { name: /Landscape & gap matrices is turned off/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Enable Landscape & gap matrices/ })).toHaveCount(0);

  // Screening hides 42-item PRISMA checklist while keeping live PRISMA flow diagram
  await page.goto(`${reviewUrl}/screening?view=prisma`);
  await expect(page.getByRole("img", { name: /PRISMA 2020 flow diagram/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /Check PRISMA:/i })).toHaveCount(0);

  // Synthesis defaults to Taxonomy / Charts & VOSviewer and links final handoff to Reporting
  await page.goto(`${reviewUrl}/synthesis`);
  await expect(page.getByRole("link", { name: /Quality Appraisal/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Statistics/ })).toHaveCount(0);
  await page.getByRole("link", { name: /Charts & VOSviewer/ }).click();
  await expect(page.getByRole("heading", { name: "Final publication exports & submission handoff" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Reporting & PRISMA →" })).toBeVisible();

  // 2. Supervisor enables selected optional modules and verifies 1-click enable on disabled route
  await page.context().clearCookies();
  await login(page, "kamal@lab.test");
  await page.goto(reviewUrl);
  await page.getByText("Configure optional SLR modules for researchers").click();
  await page.getByRole("checkbox", { name: /Topic coaching & beginner checklists/ }).check();
  await page.getByRole("checkbox", { name: /Landscape & gap matrices/ }).check();
  await page.getByRole("button", { name: "Save workflow modules" }).click();
  await expect(page.getByText("Workflow modules updated")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Topic & Checklists" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Landscape & Gaps" })).toBeVisible();

  await page.goto(`${reviewUrl}/manuscript`);
  await page.getByRole("button", { name: "Enable Manuscript editor & target venues" }).click();
  await expect(nav.getByRole("link", { name: "Manuscript & Venues" })).toBeVisible();

  // 3. Researcher now sees enabled modules and saves topic evaluation
  await page.context().clearCookies();
  await login(page, "arif@lab.test");
  await page.goto(reviewUrl);
  await expect(nav.getByRole("link", { name: "Landscape & Gaps" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Manuscript & Venues" })).toBeVisible();
  await page.getByLabel("Plain-language version").fill("How do smartwatches keep health data private?");
  await page.getByRole("button", { name: "Save topic assessment" }).click();
  await expect(page.getByText("Topic assessment saved")).toBeVisible();

  // 4. Supervisor collapses back to Lean SLR without deleting saved topic evaluation
  await page.context().clearCookies();
  await login(page, "kamal@lab.test");
  await page.goto(reviewUrl);
  await page.getByText("Configure optional SLR modules for researchers").click();
  await page.getByRole("button", { name: /Lean SLR/ }).click();
  await page.getByRole("button", { name: "Save workflow modules" }).click();
  await expect(page.getByText("Workflow modules updated")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Landscape & Gaps" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Manuscript & Venues" })).toHaveCount(0);

  const [savedRow] = await dbQuery("select topic_evaluation from literature_reviews where id = ?", [reviewId]);
  expect(String(savedRow.topic_evaluation)).toContain("smartwatches keep health data private");

  // 5. Server-side authorization guard blocks researcher from submitting supervisor module form
  await page.goto(reviewUrl);
  await page.getByText("Configure optional SLR modules for researchers").click();
  await page.getByRole("button", { name: /Full Formal/ }).click();
  await switchUser(page, "arif@lab.test");
  await page.getByRole("button", { name: "Save workflow modules" }).click();
  await expect(page).toHaveURL(/\/forbidden$/);

  const [afterTamper] = await dbQuery("select enabled_features from literature_reviews where id = ?", [reviewId]);
  expect(String(afterTamper.enabled_features)).not.toContain('"landscapeGaps":true');
});
