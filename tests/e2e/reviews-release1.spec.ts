import { dbQuery, enableTestReviewFeatures, expect, lockTestProtocol, login, resetDb, tApi, tPath, test } from "./helpers";

const id = "review-uav-vio";
const base = "/reviews/" + id;

test.beforeEach(async ({ page }) => {
  await resetDb();
  await lockTestProtocol(id);
  await dbQuery("UPDATE literature_reviews SET phase='synthesis' WHERE id=?", [id]);
  await enableTestReviewFeatures(id, { qualityAppraisal: true });
  await login(page, "arif@lab.test");
});

test("practice stays isolated and focus follows the list across pages", async ({ page }) => {
  await dbQuery("UPDATE literature_reviews SET screening_mode='single' WHERE id=?", [id]);
  await dbQuery(`WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<28)
    INSERT INTO library_references(id,tenant_id,group_id,citation_key,title,created_at)
    SELECT 'audit-'||x,tenant_id,group_id,'audit-'||x,'Audit paper '||x,unixepoch()
    FROM literature_reviews,n WHERE id=?`, [id]);
  await dbQuery(`INSERT INTO review_studies(id,tenant_id,review_id,reference_id,paper_code,created_at,updated_at)
    SELECT id,tenant_id,?,id,citation_key,unixepoch(),unixepoch() FROM library_references WHERE id LIKE 'audit-%'`, [id]);
  await page.goto(tPath(base + "/screening"));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const bulk = page.getByRole("checkbox", { name: /for bulk screening/ });
  await button("List").click();
  await button("Next page").click();
  const first = await bulk.first().getAttribute("aria-label");
  await bulk.first().check();
  await button("Pilot").click();
  await expect(bulk).toHaveCount(0);
  await button("List").click();
  await expect(bulk.first()).not.toBeChecked();
  await expect(bulk.first()).toHaveAttribute("aria-label", first!);
  await button("Focus mode").click();
  await expect(page.getByText(/Study 26 of/)).toBeVisible();
  await page.keyboard.press("k");
  await expect(page.getByText(/Study 25 of/)).toBeVisible();
  await button("List").click();
  await expect(bulk).toHaveCount(25);
  await button("Focus mode").click();
  await expect(page.getByText(/Study 25 of/)).toBeVisible();
  await expect(page.getByText("audit-25", { exact: true })).toBeVisible();
  await page.keyboard.press("i");
  await expect(page.getByText("audit-26", { exact: true })).toBeVisible();
  await expect(page.getByText(/Study 25 of/)).toBeVisible();
});

test("later phases do not claim completion and preview files identify all records", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(tPath(base + "/synthesis?view=charts&scope=all"));
  await expect(page.getByText(/Preview all \(/)).toBeVisible();
  await expect(page.getByText("Phase · Synthesis")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await page.getByText(/✓ Screening/).count()).toBe(0);
  expect(await page.locator('a[href*="format=synthesis-svg"]').first().innerText()).toMatch(/draft/i);
  for (const format of ["synthesis-svg", "quality-svg", "vosviewer-csv"]) {
    const response = await page.request.get(tApi(base + "/export?format=" + format + "&scope=all"));
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-disposition"]).toContain("draft-all-records");
    if (format.endsWith("svg")) expect(await response.text()).toContain("Draft · All records");
  }
});

test("draft labels follow outstanding screening, not a missing full text", async ({ page }) => {
  const download = (format: string) => page.request.get(tApi(base + "/export?format=" + format));
  const draft = await download("synthesis-svg");
  expect(draft.headers()["content-disposition"]).toContain("draft-included-so-far");
  expect(await draft.text()).toContain("Draft · Included so far");
  const manuscript = await download("markdown&scope=all");
  expect(await manuscript.text()).toContain("Draft · Included so far");

  await dbQuery(`UPDATE review_studies SET screening_stage='full_text', full_text_status='not_retrieved'
    WHERE review_id=? AND pool='formal' AND final_decision='pending'`, [id]);
  const included = await download("synthesis-svg");
  expect(included.headers()["x-export-purpose"]).toBe("draft");
  expect(included.headers()["content-disposition"]).not.toContain("included-so-far");
  expect(await included.text()).not.toContain("Included so far");
});
