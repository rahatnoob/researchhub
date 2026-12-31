import { unzipSync, strFromU8 } from "fflate";
// =============================================================
// SYSTEMATIC LITERATURE REVIEWS (Phase 4) — E2E tests
// Covers quality appraisal rubric/chart, interactive taxonomy
// builder, comparability guardrail, synthesis charts, Option C
// hybrid venues, manuscript outline, §28 checklist, exports
// (quality-svg, synthesis-svg, markdown, latex, vosviewer-csv),
// Promote to Paper Submission, and cross-tenant isolation.
// =============================================================

import { expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

test.describe("Systematic literature reviews (Phase 4)", () => {
  test.beforeEach(async () => {
    await resetDb();
    await lockTestProtocol("review-uav-vio");
  });

  test("manages quality appraisal, nested taxonomy, comparability view & synthesis charts", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(tPath("/reviews/review-uav-vio/synthesis"));

    // Quality appraisal rubric & chart render with seeded QA1–QA8
    await expect(page.getByText("Quality appraisal rubric (8 criteria)")).toBeVisible();
    await expect(page.getByRole("img", { name: /Quality appraisal chart across 1 stud/ })).toBeVisible();

    // Add custom criterion — code auto-assigned as QA9 without manual typing
    await page.locator("#qa-question").fill("Is real-UAV onboard power measured?");
    await page.getByRole("button", { name: "Add criterion" }).click();
    await expect(page.getByText("Added quality criterion QA9")).toBeVisible();
    await expect(page.getByText("Quality appraisal rubric (9 criteria)")).toBeVisible();

    // Update P001 quality judgment and save
    await page.getByRole("button", { name: "Save quality for P001" }).click();
    await expect(page.getByText("Quality appraisal saved for P001")).toBeVisible();

    // Taxonomy builder: add child category and assign P001
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=taxonomy"));
    await expect(
      page.getByLabel("Taxonomy tree").locator("span").filter({ hasText: /^Feature-based VIO$/ }),
    ).toBeVisible();
    await page.locator("#tax-name").fill("Sliding-window Optimization");
    await page.locator("#tax-parent").selectOption({ label: "Feature-based VIO" });
    await page.getByRole("button", { name: "Add category" }).click();
    await expect(page.getByText('Added category "Sliding-window Optimization"')).toBeVisible();

    const p001Item = page.locator("li").filter({ hasText: "VINS-Mono" }).last();
    await p001Item.getByLabel("Sliding-window Optimization").check();
    await p001Item.getByRole("button", { name: "Save tags" }).click();
    await expect(page.getByText("P001 taxonomy saved")).toBeVisible();

    await page.reload();
    await expect(
      page.getByLabel("Taxonomy tree").locator("span").filter({ hasText: /^Sliding-window Optimization$/ }),
    ).toBeVisible();

    // Comparison matrix & synthesis approach
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=compare&scope=all"));
    await expect(page.getByText(/Comparability warning \(Principle #10\)/)).toBeVisible();
    await page.locator("#syn-approach").selectOption("thematic");
    await page.getByRole("button", { name: "Save synthesis approach" }).click();
    await expect(page.getByText("Synthesis approach saved")).toBeVisible();

    // Charts & reporting completeness matrix
    await page.goto(tPath("/reviews/review-uav-vio/synthesis?view=charts"));
    await expect(page.getByRole("heading", { name: "Studies by publication year" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Reporting completeness & NR matrix/ })).toBeVisible();
  });

  test("updates hybrid venue policy, drafts manuscript, exports all Phase 4 formats, promotes to submission & isolates tenants", async ({
    page,
  }) => {
    await login(page, "kamal@lab.test");

    // Option C Part A: edit tenant-wide venue review policy on /t/default/venues
    await page.goto(tPath("/venues"));
    await expect(page.getByRole("row", { name: /IEEE Access/ }).getByText("Accepts SLRs")).toBeVisible();
    const row = page.getByRole("row", { name: /Computers & Security/ });
    await row.getByRole("link", { name: "Edit" }).click();
    await page.locator("details summary", { hasText: "Systematic review policy" }).click();
    await page.locator("#venue-accepts-reviews").selectOption("conditional");
    await page.locator("#venue-indexing").fill("SCIE, Scopus");
    await page.getByRole("button", { name: "Save venue" }).click();
    await expect(page).toHaveURL(/\/t\/default\/venues$/);
    await expect(page.getByRole("row", { name: /Computers & Security/ }).getByText("Conditional")).toBeVisible();

    // Manuscript & Venues page: add custom target venue, save draft, check §28 item
    await page.goto(tPath("/reviews/review-uav-vio/manuscript"));
    await page.locator("#tv-name").fill("Drones");
    await page.locator("#tv-accepts").selectOption("yes");
    await page.locator("#tv-indexing").fill("SCIE, Scopus");
    await page.getByRole("button", { name: "Add target venue" }).click();
    await expect(page.getByText('Added "Drones" to target venues')).toBeVisible();

    await page.getByText("Edit Drones", { exact: true }).click();
    const editor = page.locator("details").filter({ has: page.getByText("Edit Drones", { exact: true }) });
    await editor.getByLabel("Venue name (inherits if linked)").fill("Drones Journal");
    await editor.getByRole("button", { name: "Save target venue" }).click();
    await expect(page.getByText("Edit Drones Journal", { exact: true })).toBeVisible();
    await page.locator("#ms-funding").fill("No funding received.");
    await page
      .locator("#ms-conclusion")
      .fill("Real-UAV energy evaluation requires standardized reporting & 100% transparency.");
    await page.getByRole("button", { name: "Save manuscript draft" }).click();
    await expect(page.getByText("Manuscript draft saved")).toBeVisible();

    await page.getByRole("button", { name: /Check: Final manuscript/i }).click();
    await expect(page.getByRole("button", { name: /Uncheck: Final manuscript/i })).toBeVisible();

    // Verify all 5 Phase 4 export API formats
    const qaSvg = await page.request.get(tApi("/reviews/review-uav-vio/export?format=quality-svg"));
    expect(qaSvg.ok()).toBe(true);
    expect(await qaSvg.text()).toContain("Study Quality Appraisal Summary");

    const synSvg = await page.request.get(tApi("/reviews/review-uav-vio/export?format=synthesis-svg"));
    expect(synSvg.ok()).toBe(true);
    expect(await synSvg.text()).toContain("Studies by Taxonomy Category");

    const mdRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown"));
    expect(mdRes.ok()).toBe(true);
    expect(await mdRes.text()).toContain("Real-UAV energy evaluation requires standardized reporting & 100% transparency.");

    const texRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=latex"));
    expect(texRes.ok()).toBe(true);
    const tex = await texRes.text();
    expect(tex).toContain("\\documentclass");
    expect(tex).toContain("\\& 100\\% transparency");

    const vosRes = await page.request.get(tApi("/reviews/review-uav-vio/export?format=vosviewer-csv"));
    expect(vosRes.ok()).toBe(true);
    const vos = await vosRes.text();
    expect(vos).toContain("Author Keywords");
    expect(vos).toContain("Feature-based VIO");

    const zip = await page.request.get(tApi("/reviews/review-uav-vio/export?format=bundle"));
    expect(zip.ok()).toBe(true);
    const files = unzipSync(await zip.body());
    expect(strFromU8(files["manuscript.tex"])).toContain("No funding received.");
    expect(strFromU8(unzipSync(files["manuscript.docx"])["word/document.xml"])).toContain("No funding received.");
    expect(strFromU8(unzipSync(files["evidence.xlsx"])["xl/workbook.xml"])).toContain("Extraction");
    expect(strFromU8(files["PRISMA.csv"])).toContain("Reported");
    const snapshot = await page.request.get(tApi("/reviews/review-uav-vio/export?format=json"));
    expect((await snapshot.json()).review.manuscriptDraft.funding).toBe("No funding received.");
    await expect(page.getByText("Version history (1)")).toBeVisible();
    // Promote to Paper Submission
    await page.getByRole("button", { name: "Promote to paper submission" }).click();
    await expect(page.getByText(/Promoted to paper submission \(1 included reference copied\)/)).toBeVisible();
    await page.getByRole("link", { name: /Open paper submission/ }).click();
    await expect(page).toHaveURL(/\/t\/default\/submissions\/[a-f0-9-]+$/);
    await expect(page.getByText("VINS-Mono")).toBeVisible();

    // Cross-tenant isolation check
    await page.context().clearCookies();
    await login(page, "bio-admin@bio.test");
    expect((await page.request.get(tApi("/reviews/review-uav-vio/export?format=markdown", "bio-lab"))).status()).toBe(404);
    expect((await page.request.get(tApi("/reviews/review-uav-vio/export?format=latex", "default"))).status()).toBe(403);
    await page.goto(tPath("/reviews/review-uav-vio/synthesis", "bio-lab"));
    await expect(page.getByText(/doesn't exist/i)).toBeVisible();
  });
});
