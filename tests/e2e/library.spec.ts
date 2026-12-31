// The reference library — add by hand / DOI (Crossref mocked),
// BibTeX import with preview, export round trip, permissions, and
// attaching references to papers.
import type { Page } from "@playwright/test";
import { dbQuery, expect, forceSelect, getGroupId, getId, login, resetDb, switchUser, test } from "./helpers";

const NETSEC = "Network Security Lab"; // kamal; arif, tanvir
const PAPER = "FedIoT-IDS: Federated Intrusion Detection for Smart Homes"; // arif's paper
const MOCK_DOI = "10.1109/ACCESS.2020.2977007"; // known to CROSSREF_MODE=mock

test.beforeEach(async () => {
  await resetDb();
});

async function openLibrary(page: Page, group = NETSEC) {
  await page.goto(`/t/default/groups/${await getGroupId(group)}/library`);
  await expect(page.getByRole("heading", { name: `Library: ${group}` })).toBeVisible();
}

const refs = (page: Page) => page.getByRole("list", { name: "References" });
const dialog = (page: Page) => page.getByRole("dialog");

async function importFile(page: Page, content: string, name = "refs.bib") {
  await page.getByRole("button", { name: "Import .bib" }).click();
  await dialog(page).getByLabel("BibTeX file (.bib)").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(content) });
}

test.describe("adding references", () => {
  test("by hand, with a generated citation key that can be copied", async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await login(page, "arif@lab.test");
    await openLibrary(page);
    await expect(refs(page).getByRole("listitem")).toHaveCount(2);
    await page.getByRole("button", { name: "Add by hand" }).click();
    await dialog(page).getByLabel("Title").fill("Deep learning for intrusion detection: a survey");
    await dialog(page).getByLabel("Authors").fill("Hasan, Arif and Hossain, Kamal");
    await dialog(page).getByLabel("Year").fill("2025");
    await dialog(page).getByRole("button", { name: "Add reference" }).click();
    await expect(page.getByRole("status")).toContainText('Added "hasan2025deep"');
    const item = refs(page).getByRole("listitem", { name: "Deep learning for intrusion detection: a survey" });
    await expect(item).toContainText("hasan2025deep");
    await item.getByRole("button", { name: "Copy citation key hasan2025deep" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("hasan2025deep");

    // Bad input is refused by the server's checks
    await page.getByRole("button", { name: "Add by hand" }).click();
    await dialog(page).getByLabel("Title").fill("Another");
    await dialog(page).getByLabel("Year").fill("20x5");
    await dialog(page).getByLabel("Link").fill("https://ok.example");
    await dialog(page).getByRole("button", { name: "Add reference" }).click();
    await expect(dialog(page).getByText("Enter a year like 2024")).toBeVisible();
  });

  test("by DOI (Crossref, mocked); duplicates and bad DOIs are refused", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openLibrary(page);
    await page.getByRole("button", { name: "Add by DOI" }).click();
    await dialog(page).getByLabel("DOI").fill(`https://doi.org/${MOCK_DOI}`);
    await dialog(page).getByRole("button", { name: "Look up and add" }).click();
    await expect(page.getByRole("status")).toContainText("Added \"Federated Learning for Intrusion Detection in IoT Networks\"");
    const [row] = await dbQuery("select citation_key, doi, authors, year, entry_type from library_references where doi = ?", [MOCK_DOI]);
    expect(row).toMatchObject({ citation_key: "rahman2020federated", authors: "Rahman, Sawsan and Islam, Tariq", year: 2020, entry_type: "article" });

    await page.getByRole("button", { name: "Add by DOI" }).click();
    await dialog(page).getByLabel("DOI").fill(MOCK_DOI.toLowerCase());
    await dialog(page).getByRole("button", { name: "Look up and add" }).click();
    await expect(dialog(page).getByText("A reference with this DOI is already in the library")).toBeVisible();
    await dialog(page).getByLabel("DOI").fill("10.9999/does-not-exist");
    await dialog(page).getByRole("button", { name: "Look up and add" }).click();
    await expect(dialog(page).getByText("No paper was found for that DOI.")).toBeVisible();
    // Not a DOI (e.g. an address the server would fetch): refused before any lookup
    await dialog(page).getByLabel("DOI").fill("http://169.254.169.254/latest/meta-data");
    await dialog(page).getByRole("button", { name: "Look up and add" }).click();
    await expect(dialog(page).getByText("Enter a DOI like")).toBeVisible();
  });
});

test.describe("BibTeX import and export", () => {
  test("preview, then import; duplicates by key or DOI are skipped", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    await openLibrary(page);
    await importFile(
      page,
      `@article{new2024one, title={First {N}ew Paper}, author={One, A.}, year={2024}, journal={J}, doi={10.1234/new.1}}
@inproceedings{mcmahan2017communication, title={Same key as the library}, author={X}, year={2017}}
@misc{other2023, title={Same DOI twice}, author={Y}, year={2023}, doi={10.1234/NEW.1}}
@book{book2022, title={A Book about M{\\"u}ller \\& Co}, author={Z}, year={2022}, publisher={Pub}}`,
    );
    const preview = dialog(page).getByRole("list", { name: "Import preview" });
    await expect(preview.getByRole("listitem")).toHaveCount(4);
    await expect(dialog(page).getByText("4 entries found: 2 new, 2 duplicates.")).toBeVisible();
    await expect(preview.getByText("Skipped: Key already in the library")).toBeVisible();
    await expect(preview.getByText("Skipped: Same DOI already in the library")).toBeVisible();
    // Nothing saved yet
    expect(await dbQuery("select * from library_references where citation_key = 'new2024one'")).toHaveLength(0);

    await dialog(page).getByRole("button", { name: "Import 2 references" }).click();
    await expect(page.getByRole("status")).toContainText("Imported 2 references, skipped 2 duplicates.");
    await expect(refs(page).getByRole("listitem", { name: "A Book about Müller & Co" })).toBeVisible();
    await expect(refs(page).getByRole("listitem", { name: "First New Paper" })).toBeVisible();
  });

  test("@string macros and bare words (as in IEEE exports) are understood", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    await openLibrary(page);
    await importFile(
      page,
      `@string{ieeeacc = "IEEE Access"}
@STRING{ proc = {Proc. } # ieeeacc }
@article{macro2024, title={Macro Paper}, author={Mac, A.}, journal=ieeeacc, month=jan, year=2024}
@inproceedings{unknown2023, title={Unknown Macro}, author={Un, K.}, booktitle=IEEE_J_COM, year=2023}`,
    );
    await expect(dialog(page).getByText("2 entries found: 2 new, 0 duplicates.")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Import 2 references" }).click();
    await expect(page.getByRole("status")).toContainText("Imported 2 references");
    const rows = await dbQuery("select citation_key, venue from library_references where citation_key in ('macro2024', 'unknown2023') order by citation_key");
    expect(rows).toEqual([
      { citation_key: "macro2024", venue: "IEEE Access" },
      { citation_key: "unknown2023", venue: "IEEE_J_COM" },
    ]);

    // A macro "bomb" (a long value used thousands of times) is refused
    const bomb = `@string{a = "${"x".repeat(1990)}"}\n@article{g, ${Array.from({ length: 100_000 }, (_, i) => `f${i}=a`).join(",")}}`;
    await dialog(page).getByLabel("BibTeX file (.bib)").setInputFiles({ name: "bomb.bib", mimeType: "text/plain", buffer: Buffer.from(bomb) });
    await expect(dialog(page).getByText("macros make it too large")).toBeVisible();
  });

  test("the import step itself is rate-limited, not only the preview (security review 3)", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    await openLibrary(page);
    await importFile(page, "@misc{limited2024, title={Rate Limited}, year={2024}}");
    await expect(dialog(page).getByText("1 entry found: 1 new, 0 duplicates.")).toBeVisible();
    // Use up this hour's allowance (60) after the preview
    await dbQuery("update rate_limits set count = 60 where key = 'bibImport:user-tanvir'");
    await dialog(page).getByRole("button", { name: "Import 1 reference" }).click();
    await expect(dialog(page).getByText("You've made too many BibTeX imports for now")).toBeVisible();
    expect(await dbQuery("select * from library_references where citation_key = 'limited2024'")).toHaveLength(0);
  });

  test("a broken or abusive file shows a friendly error and saves nothing", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openLibrary(page);
    await importFile(page, "@article{broken, title={No closing brace");
    await expect(dialog(page).getByText(/This doesn't look like a valid BibTeX file/)).toBeVisible();
    await dialog(page).getByLabel("BibTeX file (.bib)").setInputFiles({ name: "deep.bib", mimeType: "text/plain", buffer: Buffer.from(`@article{k, title={${"{".repeat(50)}x${"}".repeat(50)}}}`) });
    await expect(dialog(page).getByText("nested too deeply")).toBeVisible();
    await dialog(page).getByLabel("BibTeX file (.bib)").setInputFiles({ name: "notes.bib", mimeType: "text/plain", buffer: Buffer.from("just some notes") });
    await expect(dialog(page).getByText("No BibTeX entries were found")).toBeVisible();
    const many = Array.from({ length: 1100 }, (_, i) => `@misc{k${i}, title={T${i}}}`).join("\n");
    await dialog(page).getByLabel("BibTeX file (.bib)").setInputFiles({ name: "many.bib", mimeType: "text/plain", buffer: Buffer.from(many) });
    await expect(dialog(page).getByText("more than 1000 entries")).toBeVisible();
    expect(await dbQuery("select * from library_references where group_id = ?", [await getGroupId(NETSEC)])).toHaveLength(2);
  });

  test("export is valid BibTeX that imports back unchanged (round trip)", async ({ page }) => {
    const tricky = "Results: 50% of {nodes} & $cost_1 ~ #2";
    await dbQuery("update library_references set title = ? where citation_key = 'neto2023ciciot'", [tricky]);
    await login(page, "admin@lab.test");
    const exported = await (await page.request.get(`/api/t/default/library/export?group=${await getGroupId(NETSEC)}`)).text();
    expect(exported).toContain("@inproceedings{mcmahan2017communication,");
    expect(exported).toContain("title = {Results: 50\\% of \\{nodes\\} \\& \\$cost\\_1 \\textasciitilde{} \\#2}");

    // Import the export into the other group's library
    await openLibrary(page, "Applied AI Lab");
    await importFile(page, exported, "export.bib");
    await dialog(page).getByRole("button", { name: "Import 2 references" }).click();
    await expect(page.getByRole("status")).toContainText("Imported 2 references");
    const back = await dbQuery("select title, authors, year, venue, pages from library_references where group_id = ? and citation_key in ('neto2023ciciot', 'mcmahan2017communication') order by citation_key", [await getGroupId("Applied AI Lab")]);
    const original = await dbQuery("select title, authors, year, venue, pages from library_references where group_id = ? order by citation_key", [await getGroupId(NETSEC)]);
    expect(back).toEqual(original);
    expect(back[1].title).toBe(tricky);
  });

  test("export selected only", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openLibrary(page);
    await refs(page).getByLabel("Select neto2023ciciot").check();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export selected (.bib)" }).click();
    const file = await download;
    const text = await (await import("node:fs/promises")).readFile((await file.path())!, "utf8");
    expect(text).toContain("neto2023ciciot");
    expect(text).not.toContain("mcmahan2017communication");
  });
});

test.describe("library permissions", () => {
  test("outsiders get nothing; only the adder or a manager edits and deletes", async ({ page }) => {
    const netsec = await getGroupId(NETSEC);
    await login(page, "sadia@lab.test"); // Applied AI Lab only
    await page.goto(`/t/default/groups/${netsec}/library`);
    await expect(page).toHaveURL(/\/forbidden$/);
    expect((await page.request.get(`/api/t/default/library/export?group=${netsec}`)).status()).toBe(403);
    await page.goto("/t/default/library");
    await expect(refs(page).getByRole("listitem", { name: /BanglaBERT/ })).toBeVisible();
    await expect(page.getByText("mcmahan2017communication")).toHaveCount(0);

    // Tanvir (member) didn't add kamal's reference: no Edit/Delete, and the server refuses
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await openLibrary(page);
    const arifs = refs(page).getByRole("listitem", { name: /CICIoT2023/ });
    const kamals = refs(page).getByRole("listitem", { name: /Communication-Efficient/ });
    await expect(arifs.getByRole("button", { name: "Edit" })).toBeVisible(); // arif added it
    await expect(kamals.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await switchUser(page, "tanvir@lab.test");
    page.once("dialog", (d) => d.accept());
    await arifs.getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/forbidden$/);
    expect(await dbQuery("select * from library_references where citation_key = 'neto2023ciciot'")).toHaveLength(1);

    // The supervisor can delete anyone's
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await openLibrary(page);
    page.once("dialog", (d) => d.accept());
    await refs(page).getByRole("listitem", { name: /CICIoT2023/ }).getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("status")).toContainText('Deleted "neto2023ciciot"');
  });

  test("the /library page filters by group and searches", async ({ page }) => {
    await login(page, "tanvir@lab.test"); // in both labs
    await page.goto("/t/default/library");
    await expect(refs(page).getByRole("listitem")).toHaveCount(3);
    await page.getByRole("navigation", { name: "Filter by group" }).getByRole("link", { name: "Applied AI Lab" }).click();
    await expect(refs(page).getByRole("listitem")).toHaveCount(1);
    await page.getByRole("navigation", { name: "Filter by group" }).getByRole("link", { name: "All my groups" }).click();
    // Wait for the full list, or the search could still run inside the old group filter
    await expect(refs(page).getByRole("listitem")).toHaveCount(3);
    await page.getByLabel("Search references").fill("decentralized");
    await expect(refs(page).getByRole("listitem")).toHaveCount(1);
    await expect(refs(page)).toContainText("mcmahan2017communication");
  });
});

test.describe("references on papers", () => {
  test("an author attaches a reference; outsiders can't see or export them", async ({ page }) => {
    const paperId = await getId("submissions", "title", PAPER);
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/submissions/${paperId}`);
    const card = page.getByRole("list", { name: "Attached references" });
    await expect(card.getByRole("listitem")).toHaveCount(1);
    // A reference from ANOTHER group's library is refused
    const [other] = await dbQuery("select id from library_references where citation_key = 'bhattacharjee2022banglabert'");
    await forceSelect(page.getByLabel("Attach from the group library"), String(other.id));
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Choose a reference from this group's library.");
    expect(await dbQuery("select * from submission_references where reference_id = ?", [String(other.id)])).toHaveLength(0);

    const [neto] = await dbQuery("select id from library_references where citation_key = 'neto2023ciciot'");
    await page.getByLabel("Attach from the group library").selectOption(String(neto.id));
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByRole("status")).toContainText('Attached "neto2023ciciot"');
    await expect(card.getByRole("listitem")).toHaveCount(2);

    const bib = await (await page.request.get(`/api/t/default/library/export?submission=${paperId}`)).text();
    expect(bib).toContain("@inproceedings{mcmahan2017communication,");
    expect(bib).toContain("@article{neto2023ciciot,");


    // Mim (Applied AI Lab) can't see the paper or its references
    await switchUser(page, "mim@lab.test");
    expect((await page.request.get(`/api/t/default/library/export?submission=${paperId}`)).status()).toBe(403);
    await page.goto(`/t/default/submissions/${paperId}`);
    await expect(page).toHaveURL(/\/forbidden$/);
  });

  test("a project shows its references and exports them", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    const projectId = await getId("projects", "title", "IoT Intrusion Detection with Federated Learning");
    await page.goto(`/t/default/projects/${projectId}`);
    await expect(page.getByRole("list", { name: "Attached references" }).getByRole("listitem", { name: /Communication-Efficient/ })).toBeVisible();
    const bib = await (await page.request.get(`/api/t/default/library/export?project=${projectId}`)).text();
    expect(bib).toContain("mcmahan2017communication");
    await switchUser(page, "sadia@lab.test");
    expect((await page.request.get(`/api/t/default/library/export?project=${projectId}`)).status()).toBe(403);
  });
});
