import { dbQuery, expect, getGroupId, getId, login, makePdf, resetDb, switchUser, test, unique, userId } from "./helpers";

const FEDIOT = "FedIoT-IDS: Federated Intrusion Detection for Smart Homes";
const BANGLA_FAKE = "A Benchmark Dataset for Bangla Fake News Detection";
const NETSEC = "Network Security Lab";
const APPLIED_AI = "Applied AI Lab";
const REVIEW_TASK = "Preprocess CIC-IoT-2023 dataset";

test.beforeEach(async () => {
  await resetDb();
});

test.describe("Batch 2 — Core Research Workflow CRUD", () => {
  test("comments: author edits their own comment, other user cannot, delete logs activity", async ({ page }) => {
    const taskId = await getId("tasks", "title", REVIEW_TASK);
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/tasks/${taskId}`);

    const body = unique("Initial note");
    await page.getByLabel("Add a comment").fill(body);
    await page.getByRole("button", { name: "Post comment" }).click();
    const mine = page.getByRole("listitem", { name: "Comment by Arif Hasan" }).filter({ hasText: body });
    await expect(mine).toBeVisible();

    await mine.getByRole("button", { name: "Edit" }).click();
    const updated = unique("Edited note");
    await mine.getByLabel("Edit comment").fill(updated);
    await mine.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("listitem", { name: "Comment by Arif Hasan" }).filter({ hasText: updated })).toBeVisible();

    // Kamal can moderate (delete) but cannot edit Arif's comment
    await switchUser(page, "kamal@lab.test");
    await page.reload();
    const asKamal = page.getByRole("listitem", { name: "Comment by Arif Hasan" }).filter({ hasText: updated });
    await expect(asKamal.getByRole("button", { name: "Edit" })).toHaveCount(0);
    page.once("dialog", (d) => d.accept());
    await asKamal.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText(updated)).toHaveCount(0);

    const logs = await dbQuery("select action from activity_logs where action like ?", ["%deleted a comment%"]);
    expect(logs.length).toBeGreaterThan(0);
  });

  test("checklists: assignee edits item text inline", async ({ page }) => {
    const taskId = await getId("tasks", "title", REVIEW_TASK);
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/tasks/${taskId}`);

    const list = page.getByRole("list", { name: "Checklist" });
    await list.getByRole("button", { name: 'Edit "Normalise features"' }).click();
    await list.getByLabel("Edit checklist item").fill("Standardise all numeric features");
    await list.getByRole("button", { name: "Save" }).click();
    await expect(list.getByText("Standardise all numeric features")).toBeVisible();

    const rows = await dbQuery("select id from task_checklist_items where text = ?", ["Standardise all numeric features"]);
    expect(rows).toHaveLength(1);
  });

  test("submissions: admin creates without group membership, edits venue in internal review, reorders co-authors, edits/deletes version & decision, deletes paper", async ({
    page,
  }) => {
    const title = unique("Admin-Led Cross-Lab Study");
    await login(page, "admin@lab.test");
    await page.goto("/t/default/submissions");
    await page.getByRole("link", { name: "New submission" }).click();
    await page.getByLabel("Group").selectOption({ label: NETSEC });
    await page.getByLabel("Title").fill(title);
    // Select two co-authors and swap order
    await page.getByLabel("Arif Hasan").check();
    await page.getByLabel("Tanvir Ahmed").check();
    await page.getByRole("button", { name: "Move Tanvir Ahmed earlier" }).click();
    await page.getByRole("button", { name: "Create submission" }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();

    const authors = await dbQuery(
      "select user_id, author_order from submission_authors where submission_id = ? order by author_order asc",
      [await getId("submissions", "title", title)],
    );
    expect(authors.map((a) => a.user_id)).toEqual([userId("admin"), userId("tanvir"), userId("arif")]);

    // Upload two versions, edit note on v1, delete v1
    await page.getByLabel("Manuscript PDF").setInputFiles({ name: "v1.pdf", mimeType: "application/pdf", buffer: makePdf("v1") });
    await page.getByLabel("Note (optional)").fill("Initial upload");
    await page.getByRole("button", { name: "Upload version" }).click();
    await expect(page.getByText("Version 1 uploaded")).toBeVisible();

    await page.getByLabel("Edit note for v1").click();
    await page.getByRole("listitem", { name: "Version 1" }).getByLabel("Note for v1").fill("Updated v1 note");
    await page.getByRole("listitem", { name: "Version 1" }).getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("listitem", { name: "Version 1" })).toContainText("Updated v1 note");

    await page.getByLabel("Manuscript PDF").setInputFiles({ name: "v2.pdf", mimeType: "application/pdf", buffer: makePdf("v2") });
    await page.getByRole("button", { name: "Upload version" }).click();
    await expect(page.getByText("Version 2 uploaded")).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await page.getByLabel("Delete v1").click();
    await expect(page.getByRole("listitem", { name: "Version 1" })).toHaveCount(0);

    // Move to internal_review WITHOUT a venue, then set venue in Edit details (auto-open)
    await page.getByRole("button", { name: "Send for internal review", exact: true }).click();
    await expect(page.getByText("Choose a venue in Edit details before marking this paper as submitted.")).toBeVisible();
    await page.getByLabel("Venue").selectOption({ label: "IEEE Access" });
    await page.getByRole("button", { name: "Save details" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

    // Approve → submit → under review → record decision with date → edit decision → delete decision
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByText(/Approved by Lab Admin on/)).toBeVisible();
    await page.getByRole("button", { name: "Mark as submitted", exact: true }).click();
    await page.getByRole("button", { name: "Mark under review", exact: true }).click();
    await page.getByRole("button", { name: "Record decision", exact: true }).click();
    await page.getByLabel("Decision", { exact: true }).selectOption({ label: "Minor revision" });
    await page.getByLabel("Date received (optional)").fill("2026-10-15");
    await page.getByRole("button", { name: "Confirm: Record decision" }).click();
    const round1 = page.getByRole("listitem", { name: "Round 1" });
    await expect(round1).toContainText("Minor revision");
    await expect(round1).toContainText("v2");

    await round1.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("dialog").getByLabel("Round decision").selectOption({ label: "Accept" });
    await page.getByRole("dialog").getByRole("button", { name: "Save decision" }).click();
    await expect(round1).toContainText("Accept");
    await expect(page.getByRole("list", { name: "Pipeline" }).locator('[aria-current="step"]')).toHaveText("Accepted");

    page.once("dialog", (d) => d.accept());
    await round1.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("listitem", { name: "Round 1" })).toHaveCount(0);

    // Delete submission
    const submissionId = await getId("submissions", "title", title);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete submission" }).click();
    await expect(page).toHaveURL(/\/t\/default\/submissions$/);
    expect(await dbQuery("select id from submissions where id = ?", [submissionId])).toHaveLength(0);
  });

  test("groups: direct add workspace member, toggle co-lead role, leave group, and move project between groups", async ({ page }) => {
    const netsecId = await getGroupId(NETSEC);
    const appliedId = await getGroupId(APPLIED_AI);
    await login(page, "admin@lab.test");
    await page.goto(`/t/default/groups/${netsecId}`);

    // Direct add Mim (active in workspace, not in NetSec)
    await page.getByRole("button", { name: "Add member" }).click();
    await page.getByRole("dialog").getByLabel("Workspace member").selectOption({ value: userId("mim") });
    await page.getByRole("dialog").getByRole("button", { name: "Add to group" }).click();
    const mimRow = page.getByRole("row", { name: /Mim Akter/ });
    await expect(mimRow).toBeVisible();

    // Promote Mim to co-lead then back to member
    await mimRow.getByRole("button", { name: "Make co-lead" }).click();
    await expect(mimRow).toContainText("co-lead");
    await mimRow.getByRole("button", { name: "Set member" }).click();
    await expect(mimRow).toContainText("member");

    // Mim leaves group on her own
    await switchUser(page, "mim@lab.test");
    await page.goto(`/t/default/groups/${netsecId}`);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Leave group" }).click();
    await expect(page).toHaveURL(/\/t\/default\/groups$/);
    expect(
      await dbQuery("select user_id from group_members where group_id = ? and user_id = ?", [netsecId, userId("mim")]),
    ).toHaveLength(0);

    // Admin moves "Botnet Traffic Dataset Survey" (no submissions) to Applied AI Lab
    await switchUser(page, "admin@lab.test");
    const botnetId = await getId("projects", "title", "Botnet Traffic Dataset Survey");
    await page.goto(`/t/default/projects/${botnetId}/edit`);
    await page.getByLabel("Target group").selectOption({ value: appliedId });
    await page.getByRole("button", { name: "Move project" }).click();
    await expect(page.getByRole("status").filter({ hasText: `Moved project to ${APPLIED_AI}` })).toBeVisible();
    const [moved] = await dbQuery("select group_id from projects where id = ?", [botnetId]);
    expect(moved.group_id).toBe(appliedId);

    // Dashboard "Your groups" link works for researcher
    await switchUser(page, "arif@lab.test");
    await page.goto("/t/default/dashboard");
    await page.getByRole("link", { name: NETSEC }).click();
    await expect(page).toHaveURL(new RegExp(`/t/default/groups/${netsecId}$`));
  });

  test("notifications: toggle read/unread, filter Unread, delete single, clear read", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto("/t/default/notifications");

    // Seed an extra read notification for arif
    const [arif] = await dbQuery("select id from users where email = 'arif@lab.test'");
    const [t] = await dbQuery("select id from tenants where slug = 'default'");
    await dbQuery(
      "insert into notifications (id, tenant_id, user_id, message, link, read, created_at) values (?, ?, ?, ?, ?, ?, ?)",
      ["notif-b2-unread", String(t.id), String(arif.id), "Batch 2 unread alert", `/t/default/submissions/${await getId("submissions", "title", FEDIOT)}`, 0, Date.now()],
    );
    await dbQuery(
      "insert into notifications (id, tenant_id, user_id, message, link, read, created_at) values (?, ?, ?, ?, ?, ?, ?)",
      ["notif-b2-read", String(t.id), String(arif.id), "Batch 2 already read", `/t/default/submissions/${await getId("submissions", "title", BANGLA_FAKE)}`, 1, Date.now() - 1000],
    );
    await page.reload();

    const unreadRow = page.getByRole("listitem").filter({ hasText: "Batch 2 unread alert" });
    await expect(unreadRow).toBeVisible();
    await unreadRow.getByRole("button", { name: "Mark read" }).click();
    await expect(unreadRow.getByRole("button", { name: "Mark unread" })).toBeVisible();

    await unreadRow.getByRole("button", { name: "Mark unread" }).click();
    await expect(unreadRow.getByRole("button", { name: "Mark read" })).toBeVisible();

    await page.getByRole("navigation", { name: "Filter notifications" }).getByRole("link", { name: /Unread/ }).click();
    await expect(page.getByText("Batch 2 unread alert")).toBeVisible();
    await expect(page.getByText("Batch 2 already read")).toHaveCount(0);

    await page.getByRole("button", { name: "Clear read" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Cleared read notifications" })).toBeVisible();
    expect(await dbQuery("select id from notifications where id = 'notif-b2-read'")).toHaveLength(0);

    await unreadRow.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Batch 2 unread alert")).toHaveCount(0);
    expect(await dbQuery("select id from notifications where id = 'notif-b2-unread'")).toHaveLength(0);
  });

  test("venues & library: edit venue with removed type; export selected disabled at 0; manager bulk delete", async ({ page }) => {
    // Update tenant venueTypes to drop "conference"
    await dbQuery("update tenants set venue_types = ? where slug = 'default'", [JSON.stringify(["journal"])]);
    const confId = await getId("venues", "name", "IEEE International Conference on Communications (ICC)");

    await login(page, "admin@lab.test");
    await page.goto(`/t/default/venues/${confId}/edit`);
    await page.getByLabel("Publisher").fill("IEEE ComSoc");
    await page.getByRole("button", { name: "Save venue" }).click();
    await expect(page).toHaveURL(/\/t\/default\/venues$/);
    const [updated] = await dbQuery("select publisher, type from venues where id = ?", [confId]);
    expect(updated.publisher).toBe("IEEE ComSoc");
    expect(updated.type).toBe("conference");

    // Library selection bar
    const netsecId = await getGroupId(NETSEC);
    await page.goto(`/t/default/groups/${netsecId}/library`);
    await expect(page.getByRole("button", { name: "Export selected (.bib)" })).toBeDisabled();
    await page.getByLabel("Select all").check();
    await expect(page.getByRole("button", { name: "Export selected (.bib)" })).toBeEnabled();
    await expect(page.getByRole("button", { name: /Delete selected \(2\)/ })).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Delete selected \(2\)/ }).click();
    await expect(page.getByRole("status")).toContainText("Deleted 2 references");
    expect(await dbQuery("select id from library_references where group_id = ?", [netsecId])).toHaveLength(0);
  });
});
