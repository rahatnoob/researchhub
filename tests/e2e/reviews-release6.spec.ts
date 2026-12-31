// =============================================================
// SYSTEMATIC LITERATURE REVIEWS (Release 6) — E2E tests
// Verifies:
//   1. Pilot extraction graduation + second_reviewer mode (no self-verify)
//      + dual_independent mode (condition-aware keep-both vs conflict reconcile)
//   2. Design-specific quality appraisal (simulation vs experimental_flight)
//      excluding non-applicable studies from missing counts & preserving
//      blank ("Not assessed") vs completed "Unclear"
//   3. Structured findings per RQ, amending one cited value flags BOTH findings,
//      confirming one leaves the other pending, and purpose=final export stays
//      blocked (HTTP 409) until both findings are reviewed.
// =============================================================

import { dbQuery, expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

test.describe("Systematic literature reviews (Release 6)", () => {
  test.beforeEach(async () => {
    await resetDb();
    await lockTestProtocol("review-uav-vio");
  });

  test("supports pilot graduation, second_reviewer verification, and condition-aware dual_independent reconciliation", async ({
    page,
  }) => {
    // 1. Seeded review uses second_reviewer mode; extract a pilot value as arif
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), {
      waitUntil: "networkidle",
    });
    await page.getByRole("link", { name: "Extract", exact: true }).first().click();
    await page.getByLabel("Show all passes").check();

    const accCard = page
      .locator("div.rounded-md.border.border-slate-200")
      .filter({ hasText: "Localization Accuracy" })
      .first();
    await accCard.locator("select[name^='status__']").selectOption("extracted");
    await accCard.locator("input[name^='value__']").fill("0.12");
    await accCard.locator("input[name^='unit__']").fill("m RMSE");
    await accCard.locator("input[name^='condition__']").fill("EuRoC MH_01");
    await accCard.locator("input[name^='pilot__']").check();
    await page.getByRole("button", { name: "Save extraction values" }).click();
    await expect(page.getByText("Saved extraction data for P001")).toBeVisible();

    // Arif CANNOT self-verify in second_reviewer mode
    const verifyPanel = page.getByRole("heading", { name: /Second-reviewer verification · P001/ }).locator("..").locator("..").locator("..");
    await expect(verifyPanel.getByText("Extracted by you — a second reviewer must verify this value.").first()).toBeVisible();
    await expect(verifyPanel.getByRole("button", { name: "Verify", exact: true }).first()).toBeDisabled();

    // Pilot Calibration Bar appears on Sheet 2 and graduates pilot -> formal
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), {
      waitUntil: "networkidle",
    });
    await expect(page.getByText(/Pilot extraction active:/)).toBeVisible();
    await page.getByRole("button", { name: "Graduate pilot to formal" }).click();
    await expect(page.getByText(/Graduated .* pilot extraction value/)).toBeVisible();

    // Kamal (second distinct reviewer) verifies P001's extracted value
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), {
      waitUntil: "networkidle",
    });
    await page.getByRole("link", { name: "Extract", exact: true }).first().click();
    const kamalPanel = page.getByRole("heading", { name: /Second-reviewer verification · P001/ }).locator("..").locator("..").locator("..");
    await kamalPanel.getByRole("button", { name: "Verify", exact: true }).first().click();
    await expect(page.getByText("Value verified")).toBeVisible();
    await expect(kamalPanel.getByText("Verified", { exact: true }).first()).toBeVisible();

    // 2. Switch review to dual_independent mode and test condition-aware comparison
    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='dual_independent' WHERE id='review-uav-vio'");
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), {
      waitUntil: "networkidle",
    });
    await page.getByRole("link", { name: "Extract", exact: true }).first().click();
    await expect(page).toHaveURL(/study=/);
    const readerUrl = page.url();

    // Arif submits Localization Accuracy (MH_01 = 0.12 m RMSE)
    const arifDual = page.getByRole("heading", { name: /Dual independent extraction & reconciliation · P001/ }).locator("..").locator("..");
    await arifDual.getByLabel("Extraction field").selectOption({ label: "Localization Accuracy" });
    await arifDual.getByLabel("Independent value").fill("0.12");
    await arifDual.getByLabel("Unit (optional)").fill("m RMSE");
    await arifDual.getByLabel("Experimental condition").fill("EuRoC MH_01");
    await arifDual.getByRole("button", { name: "Submit independent extraction" }).click();
    await expect(page.getByText("Independent extraction recorded for Localization Accuracy")).toBeVisible();

    // Arif also submits Computational Efficiency (MH_01 = 25 ms) — same condition conflict test
    await arifDual.getByLabel("Extraction field").selectOption({ label: "Computational Efficiency" });
    await arifDual.getByLabel("Independent value").fill("25");
    await arifDual.getByLabel("Unit (optional)").fill("ms");
    await arifDual.getByLabel("Experimental condition").fill("EuRoC MH_01");
    await arifDual.getByRole("button", { name: "Submit independent extraction" }).click();
    await expect(page.getByText("Independent extraction recorded for Computational Efficiency")).toBeVisible();

    // Kamal submits different condition for Localization Accuracy (V1_01 = 0.18) and conflicting value for Computational Efficiency (MH_01 = 31)
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(readerUrl, { waitUntil: "networkidle" });
    const kamalDual = page.getByRole("heading", { name: /Dual independent extraction & reconciliation · P001/ }).locator("..").locator("..");

    await kamalDual.getByLabel("Extraction field").selectOption({ label: "Localization Accuracy" });
    await kamalDual.getByLabel("Independent value").fill("0.18");
    await kamalDual.getByLabel("Unit (optional)").fill("m RMSE");
    await kamalDual.getByLabel("Experimental condition").fill("EuRoC V1_01");
    await kamalDual.getByRole("button", { name: "Submit independent extraction" }).click();
    await expect(kamalDual.getByText("Different experimental conditions")).toBeVisible();

    await kamalDual.getByLabel("Extraction field").selectOption({ label: "Computational Efficiency" });
    await kamalDual.getByLabel("Independent value").fill("31");
    await kamalDual.getByLabel("Unit (optional)").fill("ms");
    await kamalDual.getByLabel("Experimental condition").fill("EuRoC MH_01");
    await kamalDual.getByRole("button", { name: "Submit independent extraction" }).click();
    await expect(kamalDual.getByText("Discrepancy", { exact: true })).toBeVisible();

    // Keep both condition-specific measurements -> saves 2 rows in review_outcomes
    await kamalDual.getByRole("button", { name: "Keep both as separate measurements" }).click();
    await expect(page.getByText("Saved both condition-specific measurements for Localization Accuracy")).toBeVisible();

    // Reconcile the Computational Efficiency conflict to 28 ms
    await kamalDual.getByLabel("Reconciled value for Computational Efficiency").fill("28");
    await kamalDual.getByRole("button", { name: "Save reconciled value" }).click();
    await expect(page.getByText("Reconciled and verified Computational Efficiency")).toBeVisible();
  });

  test("scopes design-specific quality criteria so flight experiments are not counted as missing simulation realism", async ({
    page,
  }) => {
    // Make P001 and P002 both included formal studies
    await dbQuery(
      "UPDATE review_studies SET final_decision='included' WHERE review_id='review-uav-vio' AND paper_code IN ('P001','P002')",
    );
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=quality"), { waitUntil: "networkidle" });

    // Set P001 = simulation, P002 = experimental_flight
    await page.getByLabel("Study design for P001").selectOption("simulation");
    await page.locator("form").filter({ has: page.getByLabel("Study design for P001") }).getByRole("button", { name: "Save design" }).click();
    await expect(page.getByText("Updated study design for P001")).toBeVisible();

    await page.getByLabel("Study design for P002").selectOption("experimental_flight");
    await page.locator("form").filter({ has: page.getByLabel("Study design for P002") }).getByRole("button", { name: "Save design" }).click();
    await expect(page.getByText("Updated study design for P002")).toBeVisible();

    // Add simulation-only criterion QA9
    await page.locator("#qa-question").fill("Is simulation realism adequately validated?");
    await page.getByRole("checkbox", { name: "Simulation", exact: true }).check();
    await page.getByRole("button", { name: "Add criterion" }).click();
    await expect(page.getByText("Added quality criterion QA9")).toBeVisible();

    // Verify P001 (simulation) shows QA9, while P002 (flight) excludes QA9 and counts as N/A by design
    const p001Card = page.locator("details").filter({ hasText: "Appraise P001" }).first();
    await expect(p001Card.getByText("Design-specific criteria · Simulation")).toBeVisible();
    await expect(p001Card.locator("span").filter({ hasText: /^QA9$/ })).toBeVisible();

    const p002Card = page.locator("details").filter({ hasText: "Appraise P002" }).first();
    await expect(p002Card.getByText(/Not applicable for Experimental \/ field \/ flight.*QA9/)).toBeVisible();
    await expect(p002Card.getByLabel("Judgment for P002 QA9")).toHaveCount(0);

    // Score P001 QA9 = yes, P002 QA1 = unclear (distinct from blank!)
    await p001Card.getByLabel("Judgment for P001 QA9").selectOption("yes");
    await p001Card.getByRole("button", { name: "Save quality for P001" }).click();
    await expect(page.getByText("Quality appraisal saved for P001")).toBeVisible();

    await p002Card.getByLabel("Judgment for P002 QA1").selectOption("unclear");
    await p002Card.getByRole("button", { name: "Save quality for P002" }).click();
    await expect(page.getByText("Quality appraisal saved for P002")).toBeVisible();

    // Quality distribution shows QA9 denominator is 1 (1/1 appl.), NOT 2!
    await expect(page.getByText("100% Yes (1/1 appl.)")).toBeVisible();
    await expect(page.getByText("1 N/A by design")).toBeVisible();
    // Quality concerns summary highlights P002 QA1 Unclear
    await expect(page.getByText("Quality concerns & affected findings")).toBeVisible();
  });

  test("traces an amended extraction value to two findings, confirming one leaves the other pending and blocks final export", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    // Satisfy Release 7 & stabilization final-export prerequisites so this test isolates finding-amendment impact review
    await dbQuery("UPDATE literature_reviews SET extraction_verification_mode='single' WHERE id='review-uav-vio'");
    await dbQuery("UPDATE review_extraction_values SET is_pilot=0 WHERE review_id='review-uav-vio'");
    await dbQuery("UPDATE review_studies SET final_decision='excluded_ta' WHERE review_id='review-uav-vio' AND paper_code='P002'");
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/reporting"), { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Document PRISMA reconciliation exception" }).click();
    await page.getByLabel("PRISMA reconciliation exception note").fill("Seeded aggregate counts used for isolated E2E finding impact check.");
    await page.getByRole("button", { name: "Save exception note" }).click();
    await expect(page.getByText("PRISMA reconciliation exception saved")).toBeVisible();

    // Extract P001 Localization Accuracy = 0.12 m RMSE (rev 1)
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), {
      waitUntil: "networkidle",
    });
    await page.getByRole("link", { name: "Extract", exact: true }).first().click();
    await page.getByLabel("Show all passes").check();
    const accCard = page
      .locator("div.rounded-md.border.border-slate-200")
      .filter({ hasText: "Localization Accuracy" })
      .first();
    await accCard.locator("select[name^='status__']").selectOption("extracted");
    await accCard.locator("input[name^='value__']").fill("0.12");
    await accCard.locator("input[name^='unit__']").fill("m RMSE");
    await page.getByRole("button", { name: "Save extraction values" }).click();
    await expect(page.getByText("Saved extraction data for P001")).toBeVisible();

    // Create TWO structured findings under RQ1 BOTH citing P001 Localization Accuracy
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=answers"), { waitUntil: "networkidle" });
    for (const [title, stmt] of [
      ["Finding A: Indoor drift", "Indoor drift remains below 0.15 m RMSE in EuRoC runs."],
      ["Finding B: Accuracy comparison", "Feature-based VIO achieves 0.12 m RMSE baseline accuracy."],
    ]) {
      const form = page.locator("details").filter({ hasText: "Add structured finding for RQ1" }).first();
      if (!(await form.evaluate((el) => (el as HTMLDetailsElement).open))) {
        await page.getByText("Add structured finding for RQ1").click();
      }
      await form.getByLabel("Finding title").fill(title);
      await form.getByLabel("Finding statement").fill(stmt);
      await form.getByLabel(/P001 · Localization Accuracy/).check();
      await form.getByRole("button", { name: "Add finding to RQ1" }).click();
      await expect(page.getByText(`Added finding "${title}"`)).toBeVisible();
    }

    // Final export succeeds before amendment
    const okFinal = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(okFinal.status()).toBe(200);

    // Amend P001 Localization Accuracy from 0.12 -> 0.15 (rev 1 -> rev 2)
    await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=extraction&pool=included"), {
      waitUntil: "networkidle",
    });
    await page.getByRole("link", { name: "Extract", exact: true }).first().click();
    await page.getByLabel("Show all passes").check();
    const accCardAmend = page
      .locator("div.rounded-md.border.border-slate-200")
      .filter({ hasText: "Localization Accuracy" })
      .first();
    await accCardAmend.locator("input[name^='value__']").fill("0.15");
    await page.getByRole("button", { name: "Save extraction values" }).click();
    await expect(page.getByText(/2 findings flagged for impact review/)).toBeVisible();

    // Draft export stays 200; final export is BLOCKED (409)
    expect((await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown"))).status()).toBe(200);
    const blocked1 = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(blocked1.status()).toBe(409);
    const blockedBody = await blocked1.json();
    expect(blockedBody.blockers[0].count).toBe(2);

    // Both findings show up in Impact review queue with Cited rev 1 -> Current rev 2
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=answers#impact-review"), {
      waitUntil: "networkidle",
    });
    const queue = page.locator("#impact-review");
    await expect(queue.getByText("Impact review required (2 findings)")).toBeVisible();
    await expect(queue.getByText("Finding A: Indoor drift")).toBeVisible();
    await expect(queue.getByText("Finding B: Accuracy comparison")).toBeVisible();
    await expect(queue.getByText(/Cited rev \d+.*0\.12.*→ Current rev \d+.*0\.15/).first()).toBeVisible();

    // Confirm ONLY Finding A — Finding B MUST remain pending!
    const findingAItem = queue
      .locator("div.rounded-md.border.border-amber-200")
      .filter({ hasText: "Finding A: Indoor drift" })
      .first();
    await findingAItem.getByRole("button", { name: "Confirm finding still holds" }).click();
    await expect(page.getByText(/Confirmed "Finding A: Indoor drift"/)).toBeVisible();

    // Queue now shows 1 finding remaining (Finding B still pending!)
    await expect(queue.getByText("Impact review required (1 finding)")).toBeVisible();
    await expect(queue.getByText("Finding B: Accuracy comparison")).toBeVisible();

    // Final export MUST STILL BE BLOCKED (409) because Finding B is still pending
    const blocked2 = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(blocked2.status()).toBe(409);
    const blockedBody2 = await blocked2.json();
    expect(blockedBody2.blockers[0].count).toBe(1);

    // Now confirm Finding B -> final export unlocks (200)
    const findingBItem = queue
      .locator("div.rounded-md.border.border-amber-200")
      .filter({ hasText: "Finding B: Accuracy comparison" })
      .first();
    await findingBItem.getByRole("button", { name: "Confirm finding still holds" }).click();
    await expect(page.getByText(/Confirmed "Finding B: Accuracy comparison"/)).toBeVisible();
    await expect(page.locator("#impact-review")).toHaveCount(0);

    const okFinalAfter = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown&purpose=final"));
    expect(okFinalAfter.status()).toBe(200);
  });
});
