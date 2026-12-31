import { dbQuery, expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

const review = "/reviews/review-uav-vio";
const screen = tPath(review + "/screening?view=ta");
const endpoint = tApi(review + "/workspace");

test.beforeEach(async ({ page }) => {
  await resetDb();
  await lockTestProtocol("review-uav-vio");
  await login(page, "kamal@lab.test");
  await page.goto(screen);
});

test("recover a private rationale after a failed save and submit exactly once", async ({ page }) => {
  await page.getByText("Add exclusion criterion / note").click();
  let failed = false;
  await page.route("**/workspace", async (route) => {
    if (!failed && route.request().postDataJSON().kind === "draft") {
      failed = true;
      return route.fulfill({ status: 429 });
    }
    await route.continue();
  });
  const note = page.getByLabel("Exclusion / decision note");
  await note.fill("Needs a closer look");
  await page.getByRole("button", { name: "Retry save" }).click();
  await expect(page.getByText("Saved privately")).toBeVisible();
  await expect(page.locator('[name="reason"]').first()).toHaveValue("Needs a closer look");
  expect(await dbQuery("SELECT * FROM review_screening_votes WHERE reason=?", ["Needs a closer look"])).toHaveLength(0);
  await page.reload();
  await page.getByRole("button", { name: "Restore draft" }).click();
  await page.getByText("Add exclusion criterion / note").click();
  await expect(note).toHaveValue("Needs a closer look");
  await page.getByRole("button", { name: "Send to full text" }).first().click();
  await expect
    .poll(
      async () =>
        (await dbQuery("SELECT * FROM review_screening_votes WHERE reason=?", ["Needs a closer look"])).length,
    )
    .toBe(1);
  expect(await dbQuery("SELECT * FROM review_workspace_state WHERE key LIKE 'draft:%'")).toHaveLength(0);
});

test("mode, criteria, private drafts and resume are personal across collaborators", async ({ page }) => {
  const criteria = page.getByRole("button", { name: /Protocol eligibility criteria/ });
  await expect(criteria).toHaveAttribute("aria-expanded", "true");
  await page.getByLabel("Experience mode").selectOption("Advanced");
  await expect(criteria).toHaveAttribute("aria-expanded", "false");
  await criteria.click();
  await page.getByLabel("Filter screening queue").fill("P002");
  await page.getByText("Add exclusion criterion / note").click();
  await page.getByLabel("Exclusion / decision note").fill("Private observation");
  await expect(page.getByText("Saved privately")).toBeVisible();
  await page.goto(tPath(review));
  await expect(page.getByText("Recommended next")).toBeVisible();
  await page.getByText("Resume screening").click();
  await expect(page.getByLabel("Filter screening queue")).toHaveValue("P002");
  await expect(page.getByLabel("Experience mode")).toHaveValue("Advanced");
  await expect(criteria).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Private draft available")).toBeVisible();
  await expect(page.getByText("P002", { exact: true })).toBeInViewport();
  await page.context().clearCookies();
  await login(page, "arif@lab.test");
  await page.goto(screen);
  await expect(page.getByLabel("Experience mode")).toHaveValue("Beginner");
  await expect(page.getByText("Private draft available")).toHaveCount(0);
  expect(await page.content()).not.toContain("Private observation");
});

test("concurrent private edit cannot replace a newer draft", async ({ page, browserErrors }) => {
  const peer = await page.context().newPage();
  await peer.goto(screen);
  for (const tab of [page, peer]) await tab.getByText("Add exclusion criterion / note").click();
  await page.getByLabel("Exclusion / decision note").fill("Original");
  await expect(page.getByText("Saved privately")).toBeVisible();
  await peer.getByLabel("Exclusion / decision note").fill("Stale");
  await expect(peer.getByText(/Draft changed in another tab/)).toBeVisible();
  const [row] = await dbQuery("SELECT value FROM review_workspace_state WHERE key LIKE 'draft:%'");
  expect(row.value).toContain("Original");
  expect(row.value).not.toContain("Stale");
  // Only the deliberate 409 from this stale tab is expected.
  const conflict = browserErrors.findIndex(
    (error) => error === peer.url() + ": Failed to load resource: the server responded with a status of 409 (Conflict)",
  );
  if (conflict !== -1) browserErrors.splice(conflict, 1);
  await peer.close();
});

test.describe("small touch screen", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("navigate by touch and keyboard from a deep link", async ({ page }) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Hide queue" }).tap();
    await page.getByRole("button", { name: /Review sections/ }).tap();
    const overview = page.getByRole("link", { name: "Overview", exact: true });
    await overview.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Recommended next")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect
      .poll(async () => (await dbQuery("SELECT value FROM review_workspace_state WHERE key='preferences'"))[0]?.value)
      .toContain('"queue":false');
    const response = await page.request.post(endpoint, { data: { kind: "resume", value: "//other.test" } });
    expect(response.status()).toBe(400);
  });
});

test("a paper decided elsewhere retains the unsent rationale", async ({ page }) => {
  await page.getByText("Add exclusion criterion / note").click();
  await page.getByLabel("Exclusion / decision note").fill("Retain this justification");
  await expect(page.getByText("Saved privately")).toBeVisible();
  await dbQuery("UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id=? AND paper_code='P002'", [
    "review-uav-vio",
  ]);
  await page.getByRole("button", { name: "Send to full text" }).first().click();
  await expect(page.getByText(/no longer pending at that stage/).first()).toBeVisible();
  await page.goto(tPath(review));
  await page.getByText("Private draft · vote").click();
  await expect(page.getByText(/Retain this justification/)).toBeVisible();
  expect(
    await dbQuery("SELECT * FROM review_screening_votes WHERE reason=?", ["Retain this justification"]),
  ).toHaveLength(0);
});

test("recover a protocol amendment without publishing or changing the lock", async ({ page }) => {
  await page.goto(tPath(review + "/protocol"), { waitUntil: "networkidle" });
  const field = page.getByLabel(/Search strategy notes/);
  await field.clear();
  await field.fill("Proposed search expansion");
  await expect(field).toHaveValue("Proposed search expansion");
  await expect(page.getByText("Saved privately")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Restore draft" }).click();
  await expect(field).toHaveValue("Proposed search expansion");
  const [row] = await dbQuery(
    "SELECT search_strategy_notes, protocol_locked_at FROM literature_reviews WHERE id='review-uav-vio'",
  );
  expect(row.search_strategy_notes).not.toBe("Proposed search expansion");
  expect(row.protocol_locked_at).toBeTruthy();
});

test("an old workspace cannot save a draft under another collaborator's session", async ({ page }) => {
  const response = await page.request.post(endpoint, {
    headers: { "X-Review-Owner": "user-arif" },
    data: { kind: "draft", key: "scope", revision: null, value: { base: {}, edits: { topic: ["private"] }, path: "" } },
  });
  expect(response.status()).toBe(403);
  expect(await dbQuery("SELECT * FROM review_workspace_state WHERE key LIKE 'draft:%'")).toHaveLength(0);
});

test("scope and framework fields remain editable with an unrecovered private draft", async ({ page }) => {
  await page.goto(tPath(review + "/protocol"), { waitUntil: "networkidle" });
  const topicField = page.getByLabel("Core research problem / topic");
  const contributionField = page.getByLabel(/Intended contribution \(§4\)/);
  const draftBanner = page.locator("#draft-scope");
  const saveButton = page.getByRole("button", { name: "Save scope & framework" });

  await topicField.fill("Draft topic before reload");
  await expect(draftBanner).toContainText("Saved privately");

  await page.reload({ waitUntil: "networkidle" });
  await expect(draftBanner).toContainText("Private draft available");

  const inertCount = await draftBanner.evaluate((el) => el.closest("form")!.querySelectorAll("[inert]").length);
  expect(inertCount).toBe(0);

  // Bypass HTML5 required check on the locked-protocol rationale field so the submit event reaches DraftStatus.
  await draftBanner.evaluate((el) => {
    el.closest("form")!.noValidate = true;
  });
  await saveButton.click();
  await expect(draftBanner).toBeFocused();
  await draftBanner.evaluate((el) => {
    el.closest("form")!.noValidate = false;
  });

  await contributionField.fill("Clarifying benchmark trade-offs for MCU platforms.");
  await topicField.fill("Updated scope topic directly edited");
  await expect(contributionField).toHaveValue("Clarifying benchmark trade-offs for MCU platforms.");
  await expect(topicField).toHaveValue("Updated scope topic directly edited");
  await expect(draftBanner).not.toContainText("Private draft available");
  await expect(draftBanner).toContainText("Saved privately");

  await page.locator("form").filter({ has: draftBanner }).locator('[name="changeRationale"]').fill("Refining scope directly");
  await saveButton.click();
  await expect
    .poll(async () => {
      const [row] = await dbQuery("SELECT topic, intended_contribution FROM literature_reviews WHERE id = ?", [
        "review-uav-vio",
      ]);
      return row;
    })
    .toMatchObject({
      topic: "Updated scope topic directly edited",
      intended_contribution: "Clarifying benchmark trade-offs for MCU platforms.",
    });
  await expect
    .poll(async () => (await dbQuery("SELECT * FROM review_workspace_state WHERE key = 'draft:scope'")).length)
    .toBe(0);
});
