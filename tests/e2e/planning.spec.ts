// Timeline, start dates, reports + CSV, checklists, attachments,
// reordering cards inside a kanban column.
import { existsSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { WORKER_UPLOADS_DIR, column, dbQuery, expect, getGroupId, getId, login, resetDb, switchUser, test } from "./helpers";

const PROJECT = "IoT Intrusion Detection with Federated Learning"; // Network Security Lab (kamal)
const REVIEW_TASK = "Preprocess CIC-IoT-2023 dataset"; // arif's, 2 of 3 checklist items done
const TODO_A = "Train centralised CNN baseline"; // arif's, To do, position 0
const TODO_B = "Draft methodology section"; // arif's, To do, position 1

test.beforeEach(async () => {
  await resetDb();
});

async function openTask(page: Page, title: string) {
  await page.goto(`/t/default/tasks/${await getId("tasks", "title", title)}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082", "hex");

// ---------------------------------------------------------------- timeline
test.describe("timeline", () => {
  test("the project timeline shows task bars, milestones and today; bars open the task", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", PROJECT)}`);
    await page.getByRole("navigation", { name: "Project views" }).getByRole("link", { name: "Timeline" }).click();
    const timeline = page.getByRole("region", { name: "Project timeline" });
    await expect(timeline.getByRole("link", { name: new RegExp(`^${REVIEW_TASK}: .* to .*, In review`) })).toBeVisible();
    await expect(timeline.getByRole("img", { name: /^Milestone Baseline experiments/ })).toBeVisible();
    await expect(timeline.getByRole("img", { name: /^Milestone Literature review, .*completed/ })).toBeVisible();
    await expect(timeline.getByTestId("today-line")).toBeVisible();
    await expect(column(page, "To do")).toHaveCount(0); // the board isn't shown

    // Month zoom draws the same bars narrower
    const weekWidth = (await timeline.locator("[data-timeline-bar]").first().boundingBox())!.width;
    await page.getByRole("link", { name: "Months" }).click();
    await expect(page).toHaveURL(/zoom=month/);
    const monthWidth = (await timeline.locator("[data-timeline-bar]").first().boundingBox())!.width;
    expect(monthWidth).toBeLessThan(weekWidth);

    await timeline.getByRole("link", { name: new RegExp(`^${REVIEW_TASK}:`) }).click();
    await expect(page.getByRole("heading", { level: 1, name: REVIEW_TASK })).toBeVisible();
  });

  test("the timeline scrolls inside its own box on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", PROJECT)}?view=timeline`);
    await expect(page.getByRole("region", { name: "Project timeline" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("the group page shows projects as bars with their milestones", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    await page.goto(`/t/default/groups/${await getGroupId("Network Security Lab")}`);
    const timeline = page.getByRole("region", { name: "Group timeline" });
    await expect(timeline.getByRole("link", { name: new RegExp(`^${PROJECT}:`) })).toBeVisible();
    await expect(timeline.getByRole("img", { name: /^Milestone Paper draft/ })).toBeVisible();
  });

  test("start dates: editable inline, and never after the due date", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await openTask(page, TODO_A);
    const [row] = await dbQuery("select due_date from tasks where title = ?", [TODO_A]);
    const due = new Date(Number(row.due_date) * 1000);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

    const start = page.getByLabel("Start date").first(); // the inline field (the edit form has one too)
    await start.fill(iso(new Date(due.getTime() + 3 * 86400_000)));
    await start.press("Enter");
    await expect(page.getByRole("status")).toContainText("on or before the due date");
    expect((await dbQuery("select start_date from tasks where title = ?", [TODO_A]))[0].start_date).toBeNull();

    await start.fill(iso(new Date(due.getTime() - 5 * 86400_000)));
    await start.press("Enter");
    await expect.poll(async () => (await dbQuery("select start_date from tasks where title = ?", [TODO_A]))[0].start_date).not.toBeNull();
  });
});

// ---------------------------------------------------------------- reports
test.describe("reports", () => {
  test("the supervisor sees the group report; members are refused", async ({ page }) => {
    const groupId = await getGroupId("Network Security Lab");
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/groups/${groupId}`);
    await page.getByRole("link", { name: "Report", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Report: Network Security Lab" })).toBeVisible();
    const summary = page.getByRole("list", { name: "Summary" });
    await expect(summary.getByRole("listitem", { name: "Projects: 2" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Overdue tasks" }).or(page.getByText("Nothing is overdue"))).toBeVisible();
    await expect(page.getByRole("button", { name: "Print / Save as PDF" })).toBeVisible();
    // Date range
    await page.getByLabel("From").fill("2020-01-01");
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page).toHaveURL(/from=2020-01-01/);

    await switchUser(page, "arif@lab.test");
    await page.goto(`/t/default/groups/${groupId}/report`);
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto(`/t/default/groups/${groupId}`);
    await expect(page.getByRole("link", { name: "Report", exact: true })).toHaveCount(0);
  });

  test("CSV downloads are permission-checked and safe from formula injection", async ({ page }) => {
    const groupId = await getGroupId("Network Security Lab");
    await dbQuery("update tasks set title = ? where title = ?", ['=HYPERLINK("http://evil.example","click")', TODO_B]);
    await dbQuery("update users set name = ? where id = 'user-tanvir'", ["তানভীর আহমেদ"]);
    await login(page, "kamal@lab.test");

    const res = await page.request.get(`/api/t/default/reports/${groupId}/tasks`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/csv");
    expect(res.headers()["content-disposition"]).toContain("attachment");
    const bytes = await res.body();
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM
    const csv = bytes.toString("utf8");
    expect(csv).toContain('"Group","Project","Task","Status"');
    expect(csv).toContain(`"${TODO_A}"`);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(csv).not.toContain('"=HYPERLINK');
    expect(csv).not.toContain("Scrape 5,000 news articles"); // another group's task
    expect(csv).toContain("তানভীর আহমেদ");

    const members = await (await page.request.get(`/api/t/default/reports/${groupId}/members`)).text();
    expect(members).toContain("arif@lab.test");
    expect(members).not.toContain("sadia@lab.test");
    expect((await page.request.get(`/api/t/default/reports/${groupId}/submissions`)).status()).toBe(200);
    expect((await page.request.get(`/api/t/default/reports/all/tasks`)).status()).toBe(403); // department: admins only
    expect((await page.request.get(`/api/t/default/reports/${groupId}/passwords`)).status()).toBe(404);

    await switchUser(page, "arif@lab.test");
    expect((await page.request.get(`/api/t/default/reports/${groupId}/tasks`)).status()).toBe(403);
    await switchUser(page, "nusrat@lab.test");
    expect((await page.request.get(`/api/t/default/reports/${groupId}/members`)).status()).toBe(403);
    await page.context().clearCookies();
    expect((await page.request.get(`/api/t/default/reports/${groupId}/tasks`)).status()).toBe(401);
  });

  test("the admin sees the department report", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.getByRole("link", { name: "Reports" }).click();
    await expect(page.getByRole("heading", { name: "Workspace report" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Summary" }).getByRole("listitem", { name: /^Projects: [3-9]/ })).toBeVisible();
    const csv = await (await page.request.get("/api/t/default/reports/all/tasks")).text();
    expect(csv).toContain("Scrape 5,000 news articles");
    expect(csv).toContain(TODO_A);
    await page.goto("/t/default/dashboard");
    await switchUser(page, "kamal@lab.test");
    await page.goto("/t/default/admin/reports");
    await expect(page).toHaveURL(/\/forbidden$/);
  });
});

// ---------------------------------------------------------------- checklists
test.describe("checklists", () => {
  test("the assignee adds, ticks, reorders and deletes items; the card shows progress", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, REVIEW_TASK);
    await expect(page.getByRole("heading", { name: "Checklist (2/3)" })).toBeVisible();
    await page.getByLabel("New checklist item").fill("Share the notebook");
    await page.getByRole("button", { name: "Add item" }).click();
    await expect(page.getByRole("heading", { name: "Checklist (2/4)" })).toBeVisible();

    const list = page.getByRole("list", { name: "Checklist" });
    await list.getByRole("checkbox", { name: "Share the notebook" }).check();
    await expect(page.getByRole("heading", { name: "Checklist (3/4)" })).toBeVisible();
    await expect.poll(async () => (await dbQuery("select done from task_checklist_items where text = 'Share the notebook'"))[0].done).toBe(1);

    await list.getByRole("button", { name: 'Move "Share the notebook" up' }).click();
    await expect(list.getByRole("listitem").nth(2)).toContainText("Share the notebook");
    await page.reload();
    await expect(page.getByRole("list", { name: "Checklist" }).getByRole("listitem").nth(2)).toContainText("Share the notebook");

    await page.getByRole("list", { name: "Checklist" }).getByRole("button", { name: 'Delete "Remove duplicate flows"' }).click();
    await expect(page.getByRole("heading", { name: "Checklist (2/3)" })).toBeVisible();

    // The kanban card shows it
    await page.goto(`/t/default/projects/${await getId("projects", "title", PROJECT)}`);
    await expect(column(page, "In review").getByLabel("Checklist 2 of 3 done")).toBeVisible();
  });

  test("other group members can't change the checklist (the server refuses)", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    await openTask(page, REVIEW_TASK);
    await expect(page.getByRole("checkbox", { name: "Report class distribution" })).toBeDisabled();
    await expect(page.getByLabel("New checklist item")).toHaveCount(0);

    // Arif's page, Tanvir's cookie
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await openTask(page, REVIEW_TASK);
    await switchUser(page, "tanvir@lab.test");
    await page.getByRole("checkbox", { name: "Report class distribution" }).check();
    await expect(page.getByRole("status")).toContainText("can't change this checklist");
    await page.getByRole("button", { name: 'Delete "Normalise features"' }).click();
    expect(await dbQuery("select * from task_checklist_items where text = 'Normalise features'")).toHaveLength(1);
    expect((await dbQuery("select done from task_checklist_items where text = 'Report class distribution'"))[0].done).toBe(0);
  });
});

// ---------------------------------------------------------------- attachments
test.describe("attachments", () => {
  test("allowed files upload and download with safe headers; disguised files are refused", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, REVIEW_TASK);
    const input = page.getByLabel("Attach a file");

    await input.setInputFiles({ name: "chart.png", mimeType: "image/png", buffer: PNG });
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByRole("status")).toContainText('"chart.png" attached');
    await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Bangla: বাংলা\nline 2\n") });
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    const files = page.getByRole("list", { name: "Attached files" });
    await expect(files.getByRole("listitem")).toHaveCount(2);

    // An .exe renamed to .png (starts with "MZ")
    await input.setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.concat([Buffer.from("MZ\x90\x00"), Buffer.alloc(200)]) });
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByText("This file isn't really a PNG image file.")).toBeVisible();
    // A binary file named .txt, and a type that isn't allowed
    await input.setInputFiles({ name: "data.txt", mimeType: "text/plain", buffer: Buffer.from([0, 1, 2, 3, 0xff, 0xfe]) });
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByText("This file isn't really a Text file.")).toBeVisible();
    await input.setInputFiles({ name: "run.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect(page.getByText("That kind of file isn't allowed")).toBeVisible();
    await expect(files.getByRole("listitem")).toHaveCount(2);

    const [png] = await dbQuery("select id, content_type, file_path from task_attachments where file_name = 'chart.png'");
    expect(png.content_type).toBe("image/png");
    const res = await page.request.get(`/api/t/default/attachments/${png.id}`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="chart.png"/);
    expect(res.headers()["x-content-type-options"]).toBe("nosniff");
    expect(res.headers()["content-security-policy"]).toBe("sandbox");
    expect(Buffer.compare(await res.body(), PNG)).toBe(0);

    // Outsiders: 403; logged out: 401
    await switchUser(page, "sadia@lab.test");
    expect((await page.request.get(`/api/t/default/attachments/${png.id}`)).status()).toBe(403);
    await page.context().clearCookies();
    expect((await page.request.get(`/api/t/default/attachments/${png.id}`)).status()).toBe(401);
  });

  test("only the uploader or a manager deletes; deleting the task deletes its files", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, REVIEW_TASK);
    await page.getByLabel("Attach a file").setInputFiles({ name: "chart.png", mimeType: "image/png", buffer: PNG });
    await page.getByRole("button", { name: "Attach", exact: true }).click();
    const item = page.getByRole("list", { name: "Attached files" }).getByRole("listitem", { name: "chart.png" });
    await expect(item).toBeVisible();
    const [row] = await dbQuery("select file_path from task_attachments where file_name = 'chart.png'");
    const onDisk = path.join(WORKER_UPLOADS_DIR, String(row.file_path));
    expect(existsSync(onDisk)).toBe(true);

    // Tanvir (group member, not the uploader) sees no Delete, and the server refuses it
    await switchUser(page, "tanvir@lab.test");
    await item.getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/forbidden$/);
    expect(await dbQuery("select * from task_attachments where file_name = 'chart.png'")).toHaveLength(1);
    await openTask(page, REVIEW_TASK);
    await expect(page.getByRole("list", { name: "Attached files" }).getByRole("button", { name: "Delete" })).toHaveCount(0);

    // The supervisor deletes the task: the file goes too
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await openTask(page, REVIEW_TASK);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Delete task" }).click();
    await expect(page).toHaveURL(/\/t\/default\/projects\//);
    expect(await dbQuery("select * from task_attachments")).toHaveLength(0);
    expect(existsSync(onDisk)).toBe(false);
  });
});

// ---------------------------------------------------------------- reordering
test.describe("reordering cards", () => {
  async function todoOrder() {
    return (await dbQuery("select title from tasks where status = 'todo' and project_id = (select id from projects where title = ?) order by position, created_at", [PROJECT])).map((r) => r.title);
  }

  test("Move up / Move down reorders a column and persists", async ({ page }) => {
    expect(await todoOrder()).toEqual([TODO_A, TODO_B]);
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", PROJECT)}`);
    const todo = column(page, "To do");
    await todo.getByLabel(`Move "${TODO_A}" to`).selectOption("down");
    await expect(todo.locator("[data-task-card]").first()).toHaveAttribute("data-task-card", TODO_B);
    await expect.poll(todoOrder).toEqual([TODO_B, TODO_A]);
    await page.reload();
    await expect(column(page, "To do").locator("[data-task-card]").first()).toHaveAttribute("data-task-card", TODO_B);
  });

  test("dragging a card onto another in the same column puts it there", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", PROJECT)}`);
    const todo = column(page, "To do");
    await todo.locator(`[data-task-card="${TODO_B}"]`).dragTo(todo.locator(`[data-task-card="${TODO_A}"]`));
    await expect.poll(todoOrder).toEqual([TODO_B, TODO_A]);
  });

  test("someone who can't move the task can't reorder it (server refusal)", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", PROJECT)}`);
    await switchUser(page, "tanvir@lab.test");
    await column(page, "To do").getByLabel(`Move "${TODO_A}" to`).selectOption("down");
    await expect(page.getByText("Only the assignee or the supervisor can move this task.")).toBeVisible();
    expect(await todoOrder()).toEqual([TODO_A, TODO_B]);
  });
});
