import { dbQuery, expect, login, resetDb, tPath, test } from "./helpers";

test.describe("SLR Release 4 — Exploration, Gaps & Protocol Redesign", () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test("3-path onboarding and split-screen protocol import keep verification separate from locking", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/new"));

    await page.getByRole("button", { name: /I have an existing protocol/ }).click();
    await page.getByRole("button", { name: /Structured guided entry/ }).click();
    await page.getByLabel("Core research problem / topic").fill("Evaluating tinyML inference latency on ARM Cortex-M nodes.");
    await page.getByLabel("Working title").fill("TinyML Latency SLR");
    await page.getByRole("button", { name: "Create review" }).click();

    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+\/protocol\/import\?method=structured$/);
    const reviewId = page.url().split("/reviews/")[1].split("/")[0];

    await page.locator("#protocol-text").fill(
      [
        "--- Page 1 ---",
        "Title: TinyML Latency Systematic Review",
        "Topic: Evaluating tinyML inference latency on ARM Cortex-M nodes.",
        "Objective: Quantify inference latency and memory footprints across edge ML frameworks.",
        "Registry: OSF Registries",
        "--- Page 2 ---",
        "RQ1: Which quantization schemes minimize latency on Cortex-M?",
        "IC1: Evaluates quantized models on ARM Cortex-M hardware.",
      ].join("\n"),
    );
    await page.getByRole("button", { name: "Extract & review" }).click();
    await expect(page.getByText(/Original document/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: /Critical fields/i })).toBeVisible();

    // Apply stays disabled while critical fields are unverified
    const applyBtn = page.getByRole("button", { name: "Apply verified protocol fields" });
    await expect(applyBtn).toBeDisabled();

    // Bulk confirm routine metadata only (critical pending remains > 0)
    await page.getByRole("button", { name: /Confirm routine metadata/ }).click();
    await expect(page.getByText(/Critical fields still require individual verification/i)).toBeVisible();
    await expect(applyBtn).toBeDisabled();

    // Individually confirm all remaining suggested critical fields
    for (let i = 0; i < 6; i++) {
      const confirmBtn = page.getByRole("button", { name: "Confirm", exact: true }).first();
      if ((await confirmBtn.count()) === 0) break;
      await confirmBtn.click();
      await page.waitForTimeout(150);
    }

    await expect(applyBtn).toBeEnabled();
    await applyBtn.click();
    await expect(page.getByText(/Verified protocol fields applied\./i)).toBeVisible();

    // Protocol remains unlocked after applying import
    const [row] = await dbQuery("SELECT protocol_locked_at, objective FROM literature_reviews WHERE id = ?", [reviewId]);
    expect(row.protocol_locked_at).toBeNull();
    expect(String(row.objective)).toContain("Quantify inference latency");
  });

  test("candidate directions compare side-by-side, archive cleanly, and spawn separate reviews without private notes", async ({
    page,
  }) => {
    await login(page, "arif@lab.test");
    await dbQuery(
      `INSERT INTO reader_notes(id,tenant_id,owner,paper,version,page,quote,body,kind,created_at,revision)
       VALUES('note-secret-1','tenant-default','user-arif','ref-uav-1','v1',1,'secret quote','TOP SECRET PRIVATE NOTE','note',unixepoch(),1)`,
    );
    await page.goto(tPath("/reviews/review-uav-vio/explore?tab=directions"));

    await page.getByText("+ New candidate direction").click();
    await page.locator("#new-dir-title").fill("Underwater visual-inertial SLAM");
    await page.locator("#new-dir-problem").fill("Comparing low-visibility underwater SLAM pipelines.");
    await page.getByRole("button", { name: "Add direction" }).click();
    await expect(page.getByRole("heading", { name: "Underwater visual-inertial SLAM" })).toBeVisible();

    // Switch to Compare matrix view
    await page.getByRole("button", { name: /Compare \(/ }).click();
    await expect(page.getByRole("columnheader", { name: /Underwater visual-inertial SLAM/ })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: /Resource-constrained UAV VIO/ })).toBeVisible();

    // Back to Cards and link an existing study without creating duplicate review_studies rows
    await page.getByRole("button", { name: "Cards", exact: true }).click();
    const [{ n: beforeCount }] = await dbQuery(
      "SELECT count(*) as n FROM review_studies WHERE review_id = 'review-uav-vio'",
    );
    const uwCard = page.locator("div.rounded-lg").filter({ hasText: "Underwater visual-inertial SLAM" }).first();
    await uwCard.locator("select[name='studyId']").selectOption({ index: 1 });
    await uwCard.locator("select[name='relevance']").selectOption("medium");
    await uwCard.getByRole("button", { name: "Link paper" }).click();
    await expect(uwCard.getByText("Paper linked to direction").or(uwCard.getByText("Linked papers (1)"))).toBeVisible();

    const [{ n: afterCount }] = await dbQuery(
      "SELECT count(*) as n FROM review_studies WHERE review_id = 'review-uav-vio'",
    );
    expect(Number(afterCount)).toBe(Number(beforeCount));

    // Spawn a separate review from the candidate direction and verify private notes never copy
    page.once("dialog", (d) => d.accept());
    await uwCard.getByRole("button", { name: "Start separate review" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+\/explore$/);
    const spawnedId = page.url().split("/reviews/")[1].split("/")[0];
    expect(spawnedId).not.toBe("review-uav-vio");
    const spawnedContent = await page.content();
    expect(spawnedContent).not.toContain("TOP SECRET PRIVATE NOTE");
  });

  test("two-stage gap validation accepts exploratory papers and existing reviews use neutral defaults", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/landscape"));

    // Fixed neutral defaults on Add Existing Review form
    await expect(page.locator("#exrev-type")).toHaveValue("unverified");
    await expect(page.locator("#exrev-decision")).toHaveValue("not_assessed");

    // Verify privacy boundary: private reader_notes never leak; explicitly shared reader_evidence can propose a gap
    const [p1Row] = await dbQuery(
      "SELECT s.id AS studyId, r.group_id AS groupId, r.tenant_id AS tenantId FROM review_studies s JOIN literature_reviews r ON r.id = s.review_id WHERE s.review_id = 'review-uav-vio' AND s.paper_code = 'P001'",
    );
    await dbQuery(
      `INSERT INTO reader_notes(id,tenant_id,owner,paper,version,page,quote,body,kind,created_at,revision)
       VALUES('note-private-r4',?,'user-arif','ref-uav-1','v1',2,'priv quote','PRIVATE DO NOT LEAK','note',unixepoch(),1)`,
      [String(p1Row.tenantId)],
    );
    await dbQuery(
      `INSERT INTO reader_evidence(id,tenant_id,owner,note_id,study_id,group_id,version,page,quote,body,revision,created_at)
       VALUES('ev-shared-r4',?,'user-arif','note-private-r4',?,?,'v1',2,'thermal excerpt','Shared evidence about thermal drift',1,unixepoch())`,
      [String(p1Row.tenantId), String(p1Row.studyId), String(p1Row.groupId)],
    );

    // Make one study exploratory so we verify exploratory papers can link to candidate gaps
    await dbQuery(
      "UPDATE review_studies SET pool = 'exploratory', final_decision = 'pending' WHERE review_id = 'review-uav-vio' AND paper_code = 'P002'",
    );
    await page.goto(tPath("/reviews/review-uav-vio/explore?tab=gaps"));

    // Privacy check: private note text must never appear; shared evidence proposal button must work
    expect(await page.content()).not.toContain("PRIVATE DO NOT LEAK");
    const sharedEvRow = page.locator("div").filter({ hasText: "Shared evidence about thermal drift" }).filter({ has: page.getByRole("button", { name: "Propose research gap" }) }).first();
    await expect(sharedEvRow).toBeVisible();
    await sharedEvRow.getByRole("button", { name: "Propose research gap" }).click();
    await expect(page.getByText(/Candidate gap proposed from P001/)).toBeVisible();

    await page.locator("#gap-title").fill("Thermal drift on compact micro-UAVs");
    await page.getByRole("button", { name: "Add research gap" }).click();
    await expect(page.getByText("Thermal drift on compact micro-UAVs")).toBeVisible();

    const gapCard = page.locator("div.rounded-lg").filter({ hasText: "Thermal drift on compact micro-UAVs" }).first();
    const p2OptionValue = await gapCard
      .locator("select[name='studyId'] option")
      .filter({ hasText: "P002" })
      .first()
      .getAttribute("value");
    expect(p2OptionValue).toBeTruthy();

    await gapCard.locator("select[name='studyId']").selectOption(p2OptionValue!);
    await gapCard.locator("select[name='stance']").selectOption("supports");
    await gapCard.getByRole("button", { name: "Link study" }).click();
    await expect(gapCard.getByText(/\(exploratory\)/)).toBeVisible();

    // Promote exploratory gap to Justified for research (no formally included studies needed!)
    await gapCard.locator("select[name='status']").selectOption("justified");
    await gapCard.getByRole("button", { name: "Save", exact: true }).click();
    await expect(gapCard.locator("select[name='status']")).toHaveValue("justified");

    // Stage 2 formal validation: mark P001 formally included, link it as challenges, and record formally_assessed = refuted
    await dbQuery(
      "UPDATE review_studies SET pool = 'formal', final_decision = 'included' WHERE review_id = 'review-uav-vio' AND paper_code = 'P001'",
    );
    await page.reload();
    const gapCardFormal = page.locator("div.rounded-lg").filter({ hasText: "Thermal drift on compact micro-UAVs" }).first();
    const p1OptionValue = await gapCardFormal
      .locator("select[name='studyId'] option")
      .filter({ hasText: "P001" })
      .first()
      .getAttribute("value");
    expect(p1OptionValue).toBeTruthy();
    await gapCardFormal.locator("select[name='studyId']").selectOption(p1OptionValue!);
    await gapCardFormal.locator("select[name='stance']").selectOption("challenges");
    await gapCardFormal.getByRole("button", { name: "Link study" }).click();
    await expect(gapCardFormal.getByText(/Contradictory: 1/)).toBeVisible();

    await gapCardFormal.locator("select[name='status']").selectOption("formally_assessed");
    await gapCardFormal.locator("select[name='formalOutcome']").selectOption("refuted");
    await gapCardFormal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(gapCardFormal.locator("span", { hasText: /^Refuted$/ })).toBeVisible();
    await expect(gapCardFormal.locator("span", { hasText: /^Formal$/ })).toBeVisible();
  });

  test("11-item protocol readiness gate blocks incomplete locks and shows legacy upgrade notice for old locks", async ({
    page,
  }) => {
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/new"));
    await page.getByLabel("Core research problem / topic").fill("Checking Release 4 protocol readiness enforcement.");
    await page.getByLabel("Working title").fill("Readiness Gate SLR");
    await page.getByRole("button", { name: "Create review" }).click();
    await expect(page).toHaveURL(/\/t\/default\/reviews\/[a-f0-9-]+$/);
    const reviewId = page.url().split("/").pop()!;

    // Add RQ without evidence plan + IC only inside self-contained Protocol -> lock must be blocked
    await page.goto(tPath(`/reviews/${reviewId}/protocol`));
    await page.getByRole("textbox", { name: "Research question" }).fill("Which models handle noisy telemetry?");
    await page.getByRole("button", { name: "Add research question" }).click();
    await expect(page.getByText(/No evidence plan/)).toBeVisible();

    await page.goto(tPath(`/reviews/${reviewId}/protocol?view=readiness`));
    await expect(page.getByText("Protocol readiness checklist")).toBeVisible();
    await expect(page.getByText(/Evidence plan per question/)).toBeVisible();

    await page.getByRole("button", { name: "Lock protocol" }).click();
    await expect(page.getByText(/Before locking, add at least 1/i)).toBeVisible();

    // Legacy pre-R4 locked review shows non-blocking upgrade banner without breaking its lock
    await dbQuery(
      "UPDATE literature_reviews SET protocol_locked_at = unixepoch(), protocol_locked_by_id = 'user-kamal', phase = 'protocol_locked', planned_databases = NULL WHERE id = ?",
      [reviewId],
    );
    await page.goto(tPath(`/reviews/${reviewId}/protocol`));
    await expect(page.getByText("Formal protocol is locked")).toBeVisible();
    await expect(page.getByText(/Guided upgrade checklist \(non-blocking\)/)).toBeVisible();
  });

  test("saving a question draft leaves the submit button in place", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/protocol"), { waitUntil: "networkidle" });
    const button = page.getByRole("button", { name: "Add research question" });
    const offset = () =>
      button.evaluate((el) => el.getBoundingClientRect().top - el.closest("form")!.getBoundingClientRect().top);
    const before = await offset();
    await page.getByRole("textbox", { name: "Research question", exact: true }).fill("Which models handle vibration?");
    await expect(page.locator("#draft-question")).toContainText("Saved privately");
    expect(await offset()).toBeCloseTo(before, 0);
  });

  test("mobile layout has no overflow and tenant isolation blocks cross-tenant access", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(tPath("/reviews/review-uav-vio/explore"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.goto(tPath("/reviews/review-uav-vio/protocol"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.context().clearCookies();
    await login(page, "bio-admin@bio.test");
    await page.goto(tPath("/reviews/review-uav-vio/explore", "bio-lab"));
    await expect(page.getByRole("heading", { name: "That systematic review doesn't exist" })).toBeVisible();
    await page.goto(tPath("/reviews/review-uav-vio/protocol/import", "bio-lab"));
    await expect(page.getByRole("heading", { name: "That systematic review doesn't exist" })).toBeVisible();
  });
});
