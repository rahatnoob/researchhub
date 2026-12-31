import { dbQuery, expect, login, resetDb, switchUser, test, tPath, WORKER_ORIGIN } from "./helpers";
const path = tPath("/library/zotero");
test.beforeEach(async ({ page }) => {
  await resetDb();
  await login(page, "arif@lab.test");
  await page.goto(tPath("/library"));
  await page.getByRole("link", { name: "Connect Zotero" }).click();
  await expect(page.getByRole("heading", { name: "Connect Zotero" })).toBeVisible();
});
test("OAuth connects once, filters libraries and collections and opens imported notes", async ({ page }) => {
  const callback = WORKER_ORIGIN + "/api/zotero/callback?oauth_token=test-request&oauth_verifier=approved";
  expect((await page.request.get(callback)).status()).toBe(400);
  await page.route("https://www.zotero.org/oauth/authorize**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("oauth_token")).toBe("test-request");
    expect(params.get("write_access")).toBe("0");
    await route.fulfill({ status: 302, headers: { location: callback } });
  });
  await page.getByRole("button", { name: "Continue to Zotero" }).click();
  await expect(page.getByText("Library tester")).toBeVisible();
  expect((await page.request.get(callback)).status()).toBe(400);
  const rows = await dbQuery("select sealed,account from zotero_connections");
  expect(rows).toHaveLength(1);
  expect(rows[0].sealed).not.toContain("fixture-connected");
  expect(rows[0].account).toBe("4321");
  await expect(page.getByText("Hidden group")).toHaveCount(0);
  await page.getByRole("link", { name: "Test lab" }).click();
  await expect(page.getByText(/No matching references/)).toBeVisible();
  await page.getByRole("link", { name: "My library" }).click();
  await expect(page.getByText("Field observations")).toBeVisible();
  await page.getByLabel("Collection", { exact: true }).selectOption({ label: "Fieldwork" });
  await page.getByLabel("Search Zotero").fill("Palmer");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/collection=COLL1234.*Palmer/);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("link", { name: /Open reader/ }).click();
  await expect(page.locator("article p").filter({ hasText: "A private annotation" })).toBeVisible();
  await page.getByText("Sync with Zotero", { exact: true }).click();
  await expect(page.getByLabel("Zotero API key")).toHaveCount(0);
  await page.getByRole("button", { name: "Sync item" }).click();
  await expect(page.getByText(/Reference synced/).first()).toBeVisible();
  await dbQuery("update personal_papers set checked_at=0,title='Older title'");
  await dbQuery("update reader_notes set body='Private edit',baseline='<p>Old note</p>'");
  await page.goto(path);
  await expect
    .poll(async () => (await dbQuery("select title from personal_papers"))[0].title, { timeout: 12000 })
    .toBe("Field observations");
  await expect(page.getByText(/Note conflict/).first()).toBeVisible();
  expect(await dbQuery("select body from reader_notes")).toEqual([{ body: "Private edit" }]);
  await page.getByRole("button", { name: "Pause refresh" }).click();
  await expect(page.getByRole("button", { name: "Resume refresh" })).toBeVisible();
  await switchUser(page, "kamal@lab.test");
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Connect Zotero" })).toBeVisible();
  await expect(page.getByText("Field observations")).toHaveCount(0);
});
test("one-time key connection supports read-only access, refuses writes and disconnects", async ({ page }) => {
  if (process.env.PW_ZOTERO_KEY_ONLY) {
    await expect(page.getByText("Continue to Zotero")).toHaveCount(0);
    await expect(page.getByText("Connect once with a Zotero key")).toBeVisible();
  } else await page.getByText("Use an API key instead").click();
  await page.getByLabel("Zotero connection key").fill("fixtureReadOnlyKey123");
  await page.getByRole("button", { name: "Connect account" }).click();
  await expect(page.getByText(/Read only/)).toBeVisible();
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await page.getByRole("link", { name: /Open reader/ }).click();
  await page.getByText("Sync with Zotero", { exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("Do not send");
  await page.getByLabel(/Send title/).check();
  await page.getByRole("button", { name: "Sync item" }).click();
  await expect(page.getByText(/connection is read-only/)).toBeVisible();
  await page.goto(path);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connect Zotero" })).toBeVisible();
  expect(await dbQuery("select account from zotero_connections")).toHaveLength(0);
  expect(await dbQuery("select title from personal_papers")).toEqual([{ title: "Field observations" }]);
});
