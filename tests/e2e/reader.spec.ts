import { mkdir, writeFile } from "node:fs/promises";
import { dbQuery, expect, login, resetDb, switchUser, test, tPath, WORKER_UPLOADS_DIR } from "./helpers";
import type { Page } from "@playwright/test";

async function sample(page: Page, text: string) {
  const blank = await page.context().newPage();
  await blank.setContent("<p>" + text + "</p>");
  const buffer = await blank.pdf();
  await blank.close();
  return buffer;
}
test.beforeEach(async ({ page }) => {
  await resetDb();
  await login(page, "arif@lab.test");
});
test("private PDF grants are explicit and revocable, evidence stays at its shared revision", async ({ page }) => {
  const pdf = await sample(page, "Reader study excerpt");
  await mkdir(WORKER_UPLOADS_DIR, { recursive: true });
  await writeFile(WORKER_UPLOADS_DIR + "/reader.pdf", pdf);
  await dbQuery(
    `insert into zotero_files (id,owner,name,personal_library,size,received,digest,parts,created_at)
 select 'reader-file',id,'reader.pdf',1,?,?,'test','["reader.pdf"]',unixepoch() from users where email='arif@lab.test'`,
    [pdf.length, pdf.length],
  );
  await page.goto(tPath("/library"));
  await page.getByText("Add personal reference", { exact: true }).click();
  await page.getByLabel("Paper title").fill("Field observations");
  await page.getByRole("button", { name: "Save to personal library" }).click();
  await expect(page.getByRole("heading", { name: "Field observations" })).toBeVisible();
  const personal = page.url();
  await page.getByText("Attach personal PDF", { exact: true }).click();
  await page.getByLabel("Personal PDF", { exact: true }).selectOption("reader-file");
  await page.getByRole("button", { name: "Attach as version" }).click();
  await expect(page.locator(".paper-text")).toContainText("Reader study excerpt");
  async function link(share: boolean) {
    await page.getByText("Link to review", { exact: true }).click();
    await page.getByLabel("Target review").selectOption("review-uav-vio");
    const box = page.getByLabel(/Also share reader.pdf/);
    await expect(box).not.toBeChecked();
    if (share) await box.check();
    await page.getByRole("button", { name: "Link citation" }).click();
    await page.waitForURL(/\?study=/);
  }
  await link(false);
  await expect(page.getByText("No PDF attached")).toBeVisible();
  const study = page.url();
  await page.goto(personal);
  await link(true);
  await expect(page).toHaveURL(study);
  const src = await page.getByText("Open original", { exact: false }).getAttribute("href");
  expect(src).toBeTruthy();
  await expect(page.locator(".paper-text")).toContainText("Reader study excerpt");
  await page.getByLabel("New private note").fill("Initial result");
  await expect(page.getByText("Private draft saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("New private note")).toHaveValue("Initial result");
  await page.getByRole("button", { name: "Save private note" }).click();
  await page.getByRole("button", { name: "Review before sharing" }).click();
  await page.getByRole("button", { name: "Share evidence" }).click();
  await expect(page.getByText("Shared at this revision")).toBeVisible();
  expect(await dbQuery("select revision from reader_drafts")).toHaveLength(0);
  await page.getByText("Edit private note").click();
  await page.getByLabel("Edit note text").fill("Confidential revision");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Confidential revision", { exact: true }).first()).toBeVisible();
  await switchUser(page, "kamal@lab.test");
  await page.goto(study);
  expect((await page.request.get(src!)).status()).toBe(200);
  await expect(page.getByText("No private notes yet.")).toBeVisible();
  await page.getByRole("button", { name: /Shared evidence/ }).click();
  await expect(page.getByText("Initial result")).toBeVisible();
  await expect(page.getByText("Confidential revision")).toHaveCount(0);
  await switchUser(page, "mim@lab.test");
  expect((await page.request.get(src!)).status()).toBe(404);
  await switchUser(page, "arif@lab.test");
  await page.goto(personal);
  await page.getByRole("button", { name: /Revoke PDF access/ }).click();
  await expect(page.getByText("PDF access revoked")).toBeVisible();
  await switchUser(page, "kamal@lab.test");
  expect((await page.request.get(src!)).status()).toBe(404);
});
test("replacing the study PDF keeps highlights on the original version", async ({ page }) => {
  await page.goto(tPath("/reviews/review-uav-vio/studies?sheet=inventory"));
  await page
    .getByRole("row", { name: /VINS-Mono/ })
    .getByRole("link", { name: "4-Pass Read", exact: true })
    .click();
  await expect(page.getByText("Private study PDF", { exact: true })).toBeVisible();
  const inventory = page.url();
  async function upload(name: string, button: string) {
    await page
      .locator('input[type="file"][name="file"]')
      .setInputFiles({ name: name + ".pdf", mimeType: "application/pdf", buffer: await sample(page, name) });
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(page.getByText("Uploaded PDF for P001")).toBeVisible();
    await page.getByText("Open research reader").click();
  }
  await upload("Original", "Upload PDF");
  const passage = page.locator(".paper-text span").first();
  await expect(passage).toHaveText("Original");
  await passage.dblclick();
  await expect(page.getByText(/Review selection/)).toBeVisible();
  expect(await dbQuery("select id from reader_notes")).toHaveLength(0);
  await page.getByRole("button", { name: "Save highlight" }).click();
  await expect(page.getByText("Saved privately")).toBeVisible();
  await page.goto(inventory);
  await upload("Revised", "Replace PDF");
  await expect(page.getByLabel("PDF version").locator("option")).toHaveCount(2);
  await page.getByLabel("PDF version").selectOption({ index: 0 });
  await expect(page.locator(".paper-text")).toHaveText("Revised");
  await page.getByText(/Other version/).click();
  await expect(page.locator(".paper-text")).toHaveText("Original");
});

test("narrow screens keep library controls accessible and stale drafts cannot overwrite edits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(tPath("/library"));
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await fits();
  await page.getByText("Add personal reference", { exact: true }).click();
  await page.getByLabel("Paper title").fill("Mobile research");
  await page.getByRole("button", { name: "Save to personal library" }).click();
  await expect(page.getByRole("heading", { name: "Mobile research" })).toBeVisible();
  await fits();
  await page.getByText("Organize & rate", { exact: true }).click();
  await page.getByLabel("Private collection").fill("Methods");
  await page.getByLabel("My relevance").selectOption("5");
  await page.getByRole("button", { name: "Save preferences" }).click();
  await expect.poll(async () => (await dbQuery("select rating from reading_lists"))[0]?.rating).toBe(5);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("New private note")).toBeVisible();
  await page.getByLabel("New private note").fill("First draft");
  await expect(page.getByText("Private draft saved")).toBeVisible();
  await other.getByLabel("New private note").fill("Concurrent edit");
  await expect(other.getByText(/This note changed elsewhere/)).toBeVisible();
  expect(await dbQuery("select body from reader_drafts")).toEqual([{ body: "First draft" }]);
  await other.close();
  await page.goto(tPath("/library"));
  await page.getByRole("link", { name: "Methods", exact: true }).click();
  await expect(page.getByRole("listitem", { name: "Mobile research" })).toBeVisible();
});
