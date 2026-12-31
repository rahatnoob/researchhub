// =============================================================
// Venues, submissions, manuscript uploads, supervisor approval
// Every test starts from freshly seeded data.
// =============================================================

import type { Page } from "@playwright/test";
import { WORKER_ORIGIN, expect, test, dbQuery, getId, login, makePdf, resetDb, switchUser, unique, userId, watchForErrors } from "./helpers";

const FEDIOT = "FedIoT-IDS: Federated Intrusion Detection for Smart Homes"; // NSL, arif is author #1

test.beforeEach(async () => {
  await resetDb();
});

// ---------- small helpers ----------

// Arif starts a paper in Network Security Lab with Tanvir as co-author
async function createPaper(page: Page, title: string) {
  await page.goto("/t/default/submissions");
  await page.getByRole("link", { name: "New submission" }).click();
  await page.getByLabel("Group").selectOption({ label: "Network Security Lab" });
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Project").selectOption({ label: "IoT Intrusion Detection with Federated Learning" });
  await page.getByLabel("Venue").selectOption({ label: "IEEE Access" });
  await page.getByLabel("Tanvir Ahmed").check();
  await page.getByRole("button", { name: "Create submission" }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

async function upload(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, note = "") {
  await page.getByLabel("Manuscript PDF").setInputFiles(file);
  if (note) await page.getByLabel("Note (optional)").fill(note);
  await page.getByRole("button", { name: "Upload version" }).click();
}

const pdf = (name = "paper.pdf") => ({ name, mimeType: "application/pdf", buffer: makePdf(name) });

// Click a pipeline button that needs no extra input
async function act(page: Page, label: string) {
  await page.getByRole("button", { name: label, exact: true }).click();
}

const currentStep = (page: Page) => page.getByRole("list", { name: "Pipeline" }).locator('[aria-current="step"]');

async function status(title: string) {
  const [row] = await dbQuery("select status, approved_by_id, submitted_at, doi from submissions where title = ?", [title]);
  return row;
}

// Change the hidden "action" of a pipeline form that IS on the page,
// then submit it: what a user tampering with the page could do.
async function forceAction(page: Page, visibleButton: string, action: string) {
  const button = page.getByRole("button", { name: visibleButton, exact: true });
  await button.evaluate((el, a) => {
    (el.closest("form")!.querySelector('input[name="action"]') as HTMLInputElement).value = a;
  }, action);
  await button.click();
}

// ---------- tests ----------

test.describe("arif's paper", () => {
  test("creates a submission with a co-author, uploads a PDF and sends it for review", async ({ page }) => {
    const title = unique("Federated Anomaly Scoring");
    await login(page, "arif@lab.test");
    await createPaper(page, title);
    await expect(currentStep(page)).toHaveText("Drafting");
    const authors = page.getByRole("definition").filter({ has: page.getByRole("list") }).first();
    await expect(authors.getByRole("listitem").nth(0)).toContainText("Arif Hasan (corresponding)");
    await expect(authors.getByRole("listitem").nth(1)).toContainText("Tanvir Ahmed");

    // Can't send for review before uploading
    await expect(page.getByRole("button", { name: "Send for internal review" })).toHaveCount(0);
    await expect(page.getByText("Upload a manuscript PDF first.")).toBeVisible();

    await upload(page, pdf("draft one.pdf"), "First draft");
    await expect(page.getByText("Version 1 uploaded")).toBeVisible();
    await expect(page.getByRole("listitem", { name: "Version 1" })).toContainText("draft one.pdf");

    await act(page, "Send for internal review");
    await expect(currentStep(page)).toHaveText("Internal review");
    expect((await status(title)).status).toBe("internal_review");
  });

  test("Mark as submitted isn't offered before approval, and the server refuses it", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/submissions/${await getId("submissions", "title", FEDIOT)}`); // seeded in internal review
    await expect(currentStep(page)).toHaveText("Internal review");
    await expect(page.getByRole("button", { name: "Mark as submitted" })).toHaveCount(0);
    await expect(page.getByText("The supervisor must approve it first.")).toBeVisible();

    // Load kamal's view (it has an Approve button), then press it as arif...
    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await switchUser(page, "arif@lab.test");
    await act(page, "Approve");
    await expect(page.getByRole("alert").filter({ hasText: "Only the group's supervisor can do that." })).toBeVisible();
    // ...and with its hidden action changed to "mark_submitted"
    await forceAction(page, "Approve", "mark_submitted");
    await expect(page.getByRole("alert").filter({ hasText: "The supervisor must approve it first." })).toBeVisible();

    const row = await status(FEDIOT);
    expect(row.status).toBe("internal_review");
    expect(row.approved_by_id).toBeNull();
  });

  test("kamal requests changes: back to drafting, with the comment visible", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/submissions/${await getId("submissions", "title", FEDIOT)}`);
    await page.getByRole("button", { name: "Request changes", exact: true }).click(); // a dialog
    // Spaces get past the browser's "required" check; the server refuses them
    await page.getByLabel("What should change?").fill("   ");
    await page.getByRole("button", { name: "Confirm: Request changes" }).click();
    await expect(page.getByText("Explain what needs to change")).toBeVisible();
    await page.getByLabel("What should change?").fill("Add an ablation study.");
    await page.getByRole("button", { name: "Confirm: Request changes" }).click();
    await expect(currentStep(page)).toHaveText("Drafting");
    await expect(page.getByRole("listitem", { name: "Comment by Dr. Kamal Hossain" }).filter({ hasText: "Add an ablation study." })).toBeVisible();

    const notes = await dbQuery("select id from notifications where user_id = ? and message like ?", [userId("arif"), "%requested changes on%"]);
    expect(notes).toHaveLength(1);
  });

  test("the full cycle: approve, submit, revise, resubmit, accept, publish", async ({ page, context }) => {
    test.setTimeout(90_000);
    const title = unique("Robust Federated IDS");
    await login(page, "arif@lab.test");
    await createPaper(page, title);
    const url = page.url();
    await upload(page, pdf("v1.pdf"));
    await expect(page.getByText("Version 1 uploaded")).toBeVisible();
    await act(page, "Send for internal review");
    await expect(currentStep(page)).toHaveText("Internal review");

    // Kamal sends it back once, arif resends, kamal approves
    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await page.getByRole("button", { name: "Request changes", exact: true }).click(); // a dialog
    await page.getByLabel("What should change?").fill("Tighten the abstract.");
    await page.getByRole("button", { name: "Confirm: Request changes" }).click();
    await expect(currentStep(page)).toHaveText("Drafting");
    await switchUser(page, "arif@lab.test");
    await page.reload();
    await act(page, "Send for internal review");
    await expect(currentStep(page)).toHaveText("Internal review");
    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await act(page, "Approve");
    await expect(page.getByText(/Approved by Dr\. Kamal Hossain on/)).toBeVisible();

    // Arif submits it and records a major revision
    await switchUser(page, "arif@lab.test");
    await page.reload();
    await act(page, "Mark as submitted");
    await expect(currentStep(page)).toHaveText("Submitted");
    expect((await status(title)).submitted_at).not.toBeNull();
    await act(page, "Mark under review");
    await expect(currentStep(page)).toHaveText("Under review");

    // A second tab, still showing the "Record decision" form, for the forced resubmit below
    const stale = await context.newPage();
    await stale.route((u) => u.pathname.endsWith("/live"), (r) => r.fulfill({ status: 204 }));
    await stale.goto(url);

    await page.getByRole("button", { name: "Record decision", exact: true }).click(); // a dialog
    await page.getByLabel("Decision", { exact: true }).selectOption({ label: "Major revision" });
    await page.getByLabel("Reviewer comments (optional)").fill("R1: more baselines please.");
    await page.getByRole("button", { name: "Confirm: Record decision" }).click();
    await expect(currentStep(page)).toHaveText("Revision");
    await expect(page.getByRole("listitem", { name: "Round 1" })).toContainText("Major revision");

    // Resubmitting is refused until a new version is uploaded
    await expect(page.getByRole("button", { name: "Resubmit" })).toHaveCount(0);
    await expect(page.getByText("Upload a revised version before resubmitting.")).toBeVisible();
    await stale.getByRole("button", { name: "Record decision", exact: true }).click(); // a dialog
    await stale.getByLabel("Decision", { exact: true }).selectOption({ label: "Accept" }); // the field is required
    await forceAction(stale, "Confirm: Record decision", "resubmit");
    await expect(stale.getByRole("alert").filter({ hasText: "Upload a revised version before resubmitting." })).toBeVisible();
    await stale.close();
    expect((await status(title)).status).toBe("revision");

    // After v2, resubmitting works
    await upload(page, pdf("v2.pdf"), "Added baselines");
    await expect(page.getByText("Version 2 uploaded")).toBeVisible();
    await act(page, "Resubmit");
    await expect(currentStep(page)).toHaveText("Under review");

    await page.getByRole("button", { name: "Record decision", exact: true }).click(); // a dialog
    await page.getByLabel("Decision", { exact: true }).selectOption({ label: "Accept" });
    await page.getByRole("button", { name: "Confirm: Record decision" }).click();
    await expect(currentStep(page)).toHaveText("Accepted");
    await expect(page.getByRole("listitem", { name: "Round 2" })).toContainText("Accept");

    await page.getByRole("button", { name: "Mark published", exact: true }).click(); // a dialog
    await page.getByLabel("DOI").fill("not a doi");
    await page.getByRole("button", { name: "Confirm: Mark published" }).click();
    await expect(page.getByText("Enter a DOI like")).toBeVisible();
    await page.getByLabel("DOI").fill("10.1109/ACCESS.2027.424242");
    await page.getByRole("button", { name: "Confirm: Mark published" }).click();
    await expect(currentStep(page)).toHaveText("Published");
    const row = await status(title);
    expect(row.status).toBe("published");
    expect(row.doi).toBe("10.1109/ACCESS.2027.424242");
  });
});

// Security review fix: the approval belongs to the PDF the supervisor read
test.describe("approval is for the version the supervisor saw", () => {
  // Stop live updates on a page, so it keeps showing what it showed (a stale tab)
  const keepStale = (page: Page) => page.route((url) => url.pathname.endsWith("/live"), (route) => route.fulfill({ status: 204 }));

  test("a new upload after approval clears it, and a stale 'Mark as submitted' is refused", async ({ page, context }) => {
    const url = `/t/default/submissions/${await getId("submissions", "title", FEDIOT)}`; // seeded in internal review, v1 uploaded
    await login(page, "kamal@lab.test");
    await page.goto(url);
    await act(page, "Approve");
    await expect(page.getByText(/Approved by Dr\. Kamal Hossain on/)).toBeVisible();

    // Arif has the approved page open in a second tab (it offers "Mark as submitted")...
    await switchUser(page, "arif@lab.test");
    await page.reload();
    const stale = await context.newPage();
    await keepStale(stale);
    await stale.goto(url);
    await expect(stale.getByRole("button", { name: "Mark as submitted", exact: true })).toBeVisible();

    // ...and uploads a different PDF in the first tab
    await upload(page, pdf("swapped.pdf"));
    await expect(page.getByText("Version 2 uploaded. The approval was cleared")).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark as submitted" })).toHaveCount(0);
    await expect(page.getByText("The supervisor must approve it first.")).toBeVisible();
    expect((await status(FEDIOT)).approved_by_id).toBeNull();
    const notes = await dbQuery("select id from notifications where user_id = ? and message like ?", [userId("kamal"), "%uploaded after your approval%"]);
    expect(notes).toHaveLength(1);

    // The stale tab's button is refused by the server
    await act(stale, "Mark as submitted");
    await expect(stale.getByRole("alert").filter({ hasText: "The supervisor must approve it first." })).toBeVisible();
    expect((await status(FEDIOT)).status).toBe("internal_review");

    // Kamal approves the new version; now it can be submitted
    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await act(page, "Approve");
    await expect(page.getByText(/Approved by Dr\. Kamal Hossain on/)).toBeVisible();
    await switchUser(page, "arif@lab.test");
    await page.reload();
    await act(page, "Mark as submitted");
    await expect(currentStep(page)).toHaveText("Submitted");
  });

  test("Approve is refused if a newer version arrived after the page was opened", async ({ page, browser, browserErrors }) => {
    const url = `/t/default/submissions/${await getId("submissions", "title", FEDIOT)}`;
    await login(page, "kamal@lab.test");
    await keepStale(page);
    await page.goto(url);

    // Meanwhile arif uploads v2 on his own computer
    const arifContext = await browser.newContext({ baseURL: WORKER_ORIGIN });
    await watchForErrors(arifContext, browserErrors);
    const arif = await arifContext.newPage();
    await login(arif, "arif@lab.test");
    await arif.goto(url);
    await upload(arif, pdf("late-change.pdf"));
    await expect(arif.getByText("Version 2 uploaded")).toBeVisible();
    await arifContext.close();

    // Kamal's page still shows v1: approving from it is refused
    await act(page, "Approve");
    await expect(page.getByRole("alert").filter({ hasText: "A new version was uploaded since you opened this page." })).toBeVisible();
    expect((await status(FEDIOT)).approved_by_id).toBeNull();
  });
});

test.describe("uploads", () => {
  test("a non-PDF and a fake PDF are both rejected", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/submissions/${await getId("submissions", "title", FEDIOT)}`);
    await upload(page, { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("just some notes") });
    await expect(page.getByText("Only PDF files can be uploaded")).toBeVisible();
    // A text file renamed to .pdf: the browser calls it a PDF, but it doesn't start with %PDF
    await upload(page, { name: "fake.pdf", mimeType: "application/pdf", buffer: Buffer.from("this is not really a pdf") });
    await expect(page.getByText("Only PDF files can be uploaded")).toBeVisible();
    const id = await getId("submissions", "title", FEDIOT);
    expect(await dbQuery("select id from manuscript_versions where submission_id = ?", [id])).toHaveLength(1); // only the seeded v1
  });
});

test.describe("access", () => {
  test("mim can't open the submission and gets 403 from its file URL", async ({ page }) => {
    const id = await getId("submissions", "title", FEDIOT);
    const [version] = await dbQuery("select id from manuscript_versions where submission_id = ?", [id]);
    await login(page, "mim@lab.test");
    await page.goto(`/t/default/submissions/${id}`);
    await expect(page).toHaveURL(/\/forbidden$/);
    const res = await page.request.get(`/api/t/default/files/${version.id}`);
    expect(res.status()).toBe(403);
  });

  test("arif can download his own version", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/submissions/${await getId("submissions", "title", FEDIOT)}`);
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("listitem", { name: "Version 1" }).getByRole("link", { name: "Download" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("fediot-ids-v1.pdf");

    const href = await page.getByRole("listitem", { name: "Version 1" }).getByRole("link", { name: "Download" }).getAttribute("href");
    const res = await page.request.get(href!);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/pdf");
    expect((await res.body()).subarray(0, 4).toString()).toBe("%PDF");
  });

  test("logged-out file requests get 401", async ({ page }) => {
    const [version] = await dbQuery("select id from manuscript_versions limit 1");
    const res = await page.request.get(`/api/t/default/files/${version.id}`);
    expect(res.status()).toBe(401);
  });
});

test.describe("venues", () => {
  test("kamal adds a venue", async ({ page }) => {
    const name = unique("Journal of Network Security");
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/venues");
    await page.getByRole("button", { name: "Add venue" }).click(); // opens the dialog
    await page.getByLabel("Venue name").fill(name);
    await page.getByLabel("Type", { exact: true }).selectOption("journal");
    await page.getByLabel("Quartile").selectOption("Q2");
    await page.getByLabel("Publisher").fill("Springer");
    await page.getByRole("button", { name: "Create venue" }).click();
    await expect(page.getByText(`${name} added`)).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Q2");
  });

  test("filters and deadline labels", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto("/t/default/venues");
    await page.getByRole("link", { name: "Conference", exact: true }).click(); // type names come from Settings
    await expect(page.getByRole("row", { name: /IEEE Access/ })).toHaveCount(0);
    await expect(page.getByRole("row", { name: /ICCIT/ })).toContainText(/\d+ days left/); // deadline in 25 days
  });

  test("arif sees no add/edit controls, and a forced add is refused", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto("/t/default/venues");
    await expect(page.getByText("Add venue")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);

    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await switchUser(page, "arif@lab.test");
    await page.getByRole("button", { name: "Add venue" }).click(); // opens the dialog
    await page.getByLabel("Venue name").fill("Sneaky Venue");
    await page.getByRole("button", { name: "Create venue" }).click();
    await expect(page).toHaveURL(/\/forbidden$/);
    expect(await dbQuery("select id from venues where name = 'Sneaky Venue'")).toHaveLength(0);
  });

  test("deleting a venue that's in use is blocked; an unused one can be deleted", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/venues");
    const used = page.getByRole("row", { name: /IEEE Access/ });
    await expect(used.getByText("In use")).toBeVisible();
    await expect(used.getByRole("button", { name: "Delete" })).toHaveCount(0);

    // Force it: point an unused venue's Delete form at IEEE Access
    const usedId = await getId("venues", "name", "IEEE Access");
    const unused = page.getByRole("row", { name: /IEEE International Conference on Communications/ });
    await unused.getByRole("button", { name: "Delete" }).evaluate((el, id) => {
      (el.closest("form")!.querySelector('input[name="venueId"]') as HTMLInputElement).value = id;
    }, usedId);
    page.once("dialog", (d) => d.accept());
    await unused.getByRole("button", { name: "Delete" }).click();
    await page.waitForLoadState("networkidle");
    expect(await dbQuery("select id from venues where name = 'IEEE Access'")).toHaveLength(1);

    // A real delete of the unused venue works
    await page.reload();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("row", { name: /IEEE International Conference on Communications/ }).getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("row", { name: /IEEE International Conference on Communications/ })).toHaveCount(0);
  });
});

test.describe("notifications and dashboards", () => {
  test("sending for review notifies kamal", async ({ page }) => {
    const title = unique("Edge IDS Benchmark");
    await login(page, "arif@lab.test");
    await createPaper(page, title);
    await upload(page, pdf());
    await expect(page.getByText("Version 1 uploaded")).toBeVisible();
    await act(page, "Send for internal review");
    await expect(currentStep(page)).toHaveText("Internal review");

    await switchUser(page, "kamal@lab.test");
    await page.goto("/t/default/notifications");
    await page.getByRole("button", { name: `Arif Hasan sent "${title}" for internal review (unread)` }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    // ...and it's on his dashboard's "Papers waiting for your approval"
    await page.goto("/t/default/dashboard");
    await expect(page.getByRole("link", { name: title })).toBeVisible();
  });

  test("arif's dashboard shows his submissions and upcoming deadlines", async ({ page }) => {
    await login(page, "arif@lab.test");
    const mine = page.getByRole("listitem").filter({ hasText: FEDIOT });
    await expect(mine.getByText("Internal review")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upcoming deadlines" })).toBeVisible();
    await expect(page.getByRole("link", { name: /ICCIT/ })).toBeVisible();
  });

  test("mim sees only her groups' papers on /submissions", async ({ page }) => {
    await login(page, "mim@lab.test");
    await page.goto("/t/default/submissions");
    await expect(page.getByRole("link", { name: /Bangla Fake News/ })).toBeVisible();
    await expect(page.getByRole("link", { name: FEDIOT })).toHaveCount(0);
  });
});
