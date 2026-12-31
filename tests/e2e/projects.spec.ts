// =============================================================
// Projects, milestones, tasks, kanban board
// Every test starts from freshly seeded data.
// =============================================================

import type { Page } from "@playwright/test";
import { expect, test, column, dbQuery, forceSelect, getId, login, resetDb, switchUser, unique, userId } from "./helpers";

const IOT = "IoT Intrusion Detection with Federated Learning";
const FAKE_NEWS = "Bangla Fake News Detection with LLMs";

test.beforeEach(async () => {
  await resetDb();
});

async function openProject(page: Page, title: string) {
  await page.goto(`/t/default/projects/${await getId("projects", "title", title)}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

// The card for a task on the board
const card = (page: Page, title: string) => page.getByRole("listitem").filter({ hasText: title });

test.describe("viewing projects", () => {
  test("arif sees the IoT project but not Bangla Fake News", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto("/t/default/projects");
    await expect(page.getByRole("link", { name: new RegExp(IOT) })).toBeVisible();
    await expect(page.getByRole("link", { name: new RegExp(FAKE_NEWS) })).toHaveCount(0);
    // Researchers don't manage a group, so no "New project"
    await expect(page.getByRole("link", { name: "New project" })).toHaveCount(0);
  });

  test("the status filter works", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/projects");
    await page.getByRole("link", { name: "Planning", exact: true }).click();
    await expect(page.getByRole("link", { name: /Botnet Traffic Dataset Survey/ })).toBeVisible();
    await expect(page.getByRole("link", { name: new RegExp(IOT) })).toHaveCount(0);
    await page.getByRole("link", { name: "Completed", exact: true }).click();
    await expect(page.getByText("No projects with this status.")).toBeVisible();
  });

  test("mim opening the IoT project's URL gets No access", async ({ page }) => {
    const id = await getId("projects", "title", IOT);
    await login(page, "mim@lab.test");
    await page.goto(`/t/default/projects/${id}`);
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();
  });

  test("researchers can't open /projects/new", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto("/t/default/projects/new");
    await expect(page).toHaveURL(/\/forbidden$/);
  });
});

test.describe("kamal creates projects", () => {
  test("a new project with two members appears on /projects", async ({ page }) => {
    const title = unique("Zero-Day Detection");
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/projects");
    await page.getByRole("link", { name: "New project" }).click();
    await page.getByLabel("Group").selectOption({ label: "Network Security Lab" });
    await page.getByLabel("Title").fill(title);
    await page.getByLabel("Status").selectOption({ label: "Active" });
    await page.getByLabel("Start date").fill("2027-01-01");
    await page.getByLabel("End date").fill("2027-06-30");
    await page.getByLabel("Arif Hasan").check();
    await page.getByLabel("Tanvir Ahmed").check();
    await page.getByRole("button", { name: "Create project" }).click();

    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    // Kamal (supervisor and creator) plus the two chosen members
    await expect(page.getByRole("heading", { name: "Members (3)" })).toBeVisible();
    await expect(page.getByRole("listitem", { name: "Member Arif Hasan" })).toBeVisible();
    await expect(page.getByRole("listitem", { name: "Member Tanvir Ahmed" })).toBeVisible();

    await page.goto("/t/default/projects");
    await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  });

  test("an end date before the start date is rejected", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/projects/new");
    await page.getByLabel("Group").selectOption({ label: "Network Security Lab" });
    await page.getByLabel("Title").fill(unique("Backwards Project"));
    await page.getByLabel("Start date").fill("2027-06-01");
    await page.getByLabel("End date").fill("2027-01-01");
    await page.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByText("The end date can't be before the start date")).toBeVisible();
    await expect(page).toHaveURL(/\/t\/default\/projects\/new$/);
  });

  test("delete is blocked on a project with a linked submission", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await openProject(page, IOT);
    await expect(page.getByText(/1 paper submission is linked/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete project" })).toBeDisabled();
  });
});

test.describe("arif on the IoT board", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "arif@lab.test");
    await openProject(page, IOT);
  });

  test("adds a task and moves it To do → In progress → In review", async ({ page }) => {
    const title = unique("Tune learning rate");
    await page.getByRole("button", { name: "Add task" }).click(); // opens the dialog
    await page.getByLabel("Task title").fill(title);
    await page.getByLabel("Assignee").selectOption({ label: "Arif Hasan" });
    await page.getByLabel("Priority").selectOption({ label: "High" });
    await page.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText(`Task "${title}" added`)).toBeVisible();

    const task = column(page, "To do").getByRole("listitem").filter({ hasText: title });
    await expect(task).toBeVisible();

    await card(page, title).getByLabel(/^Move/).selectOption({ label: "In progress" });
    await expect(column(page, "In progress").getByText(title)).toBeVisible();
    await card(page, title).getByLabel(/^Move/).selectOption({ label: "In review" });
    await expect(column(page, "In review").getByText(title)).toBeVisible();

    // The card moves optimistically. Reloading before the action commits can cancel it.
    await expect.poll(async () => {
      const [row] = await dbQuery("select status from tasks where title = ?", [title]);
      return row?.status;
    }).toBe("in_review");
    await page.reload();
    await expect(column(page, "In review").getByText(title)).toBeVisible();
  });

  test("drags a task to another column", async ({ page }) => {
    const title = "Draft methodology section";
    await card(page, title).dragTo(column(page, "In progress"));
    await expect(column(page, "In progress").getByText(title)).toBeVisible();
    await page.reload();
    await expect(column(page, "In progress").getByText(title)).toBeVisible();
    const [row] = await dbQuery("select status from tasks where title = ?", [title]);
    expect(row.status).toBe("in_progress");
  });

  test("Done isn't offered, and the server refuses it when forced", async ({ page }) => {
    const title = "Preprocess CIC-IoT-2023 dataset"; // in review, assigned to arif
    const move = card(page, title).getByLabel(/^Move/);
    await expect(move.locator("option", { hasText: "Done" })).toHaveCount(0);

    await forceSelect(move, "done");
    await expect(page.getByRole("alert").filter({ hasText: "Only the supervisor can move a task to or from Done." })).toBeVisible();
    await expect(column(page, "In review").getByText(title)).toBeVisible(); // jumped back
    const [row] = await dbQuery("select status from tasks where title = ?", [title]);
    expect(row.status).toBe("in_review");
  });

  test("can't move someone else's task", async ({ page }) => {
    // Tanvir's task has no Move menu for arif
    await expect(card(page, "Set up Flower federated learning framework").getByLabel(/^Move/)).toHaveCount(0);
  });

  test("sees no milestone controls, and the server refuses a forced one", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Add milestone" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Mark complete" })).toHaveCount(0);

    // Load kamal's version of the page, then click as arif
    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await switchUser(page, "arif@lab.test");
    await page.getByRole("listitem", { name: "Milestone Baseline experiments" }).getByRole("button", { name: "Mark complete" }).click();
    await expect(page).toHaveURL(/\/forbidden$/);
    const [row] = await dbQuery("select completed from milestones where title = 'Baseline experiments'");
    expect(Number(row.completed)).toBe(0);
  });
});

test.describe("kamal reviews tasks", () => {
  test("moves arif's In-review task to Done, and arif is notified", async ({ page }) => {
    const title = "Preprocess CIC-IoT-2023 dataset";
    await login(page, "kamal@lab.test");
    await openProject(page, IOT);
    await card(page, title).getByLabel(/^Move/).selectOption({ label: "Done" });
    await expect(column(page, "Done").getByText(title)).toBeVisible();
    await page.reload();
    await expect(column(page, "Done").getByText(title)).toBeVisible();

    const notes = await dbQuery("select message from notifications where user_id = ? and message like ?", [
      userId("arif"),
      `%marked "${title}" as Done`,
    ]);
    expect(notes).toHaveLength(1);
  });

  test("sends a task back to In progress from the task page", async ({ page }) => {
    const title = "Preprocess CIC-IoT-2023 dataset";
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/tasks/${await getId("tasks", "title", title)}`);
    await page.getByRole("button", { name: "Request changes" }).click();
    await expect(page.getByText("In progress", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Move to In review" })).toBeVisible();
    const [row] = await dbQuery("select status from tasks where title = ?", [title]);
    expect(row.status).toBe("in_progress");
  });

  test("arif moving a task to In review notifies kamal", async ({ page }) => {
    const title = "Train centralised CNN baseline";
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/tasks/${await getId("tasks", "title", title)}`);
    await expect(page.getByRole("button", { name: "Move to Done" })).toHaveCount(0);
    await page.getByRole("button", { name: "Move to In review" }).click();
    await expect(page.getByRole("button", { name: "Move to To do" })).toBeVisible();
    const notes = await dbQuery("select link from notifications where user_id = ? and message = ?", [
      userId("kamal"),
      `Arif Hasan moved "${title}" to In review`,
    ]);
    expect(notes).toHaveLength(1);
  });
});

test.describe("task rules", () => {
  test("assigning a task to someone outside the project is refused", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await openProject(page, IOT);
    await page.getByRole("button", { name: "Add task" }).click(); // opens the dialog
    await page.getByLabel("Task title").fill("Sneaky task");
    // Mim isn't in the dropdown (not on the project), so add her by hand
    await expect(page.getByLabel("Assignee").locator("option", { hasText: "Mim Akter" })).toHaveCount(0);
    await forceSelect(page.getByLabel("Assignee"), userId("mim"));
    await page.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText("The assignee must be an active member of this project")).toBeVisible();
    expect(await dbQuery("select id from tasks where title = 'Sneaky task'")).toHaveLength(0);
  });

  test("arif can't delete tasks or edit other people's tasks", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/tasks/${await getId("tasks", "title", "Draft methodology section")}`);
    await expect(page.getByText("Assignee", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete task" })).toHaveCount(0);
    await expect(page.getByText("Edit task")).toHaveCount(0); // kamal created it
  });
});

test.describe("milestones", () => {
  test("kamal adds a milestone and marks it complete", async ({ page }) => {
    const title = unique("Ablation study");
    await login(page, "kamal@lab.test");
    await openProject(page, IOT);
    await page.getByRole("button", { name: "New milestone" }).click(); // opens the dialog
    await page.getByRole("dialog").getByLabel("Milestone title").fill(title);
    await page.getByRole("button", { name: "Create milestone" }).click();
    const item = page.getByRole("listitem", { name: `Milestone ${title}` });
    await expect(item).toBeVisible();

    await item.getByRole("button", { name: "Mark complete" }).click();
    await expect(item.getByText("Completed")).toBeVisible();
    await expect(item.getByRole("button", { name: "Reopen" })).toBeVisible();
    const logs = await dbQuery("select id from activity_logs where action = ?", [`completed milestone "${title}"`]);
    expect(logs).toHaveLength(1);
  });
});

test.describe("removing members", () => {
  test("removing a project member unassigns their open tasks", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await openProject(page, IOT);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("listitem", { name: "Member Arif Hasan" }).getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("listitem", { name: "Member Arif Hasan" })).toHaveCount(0);

    const projectId = await getId("projects", "title", IOT);
    const open = await dbQuery("select id from tasks where project_id = ? and assignee_id = ? and status != 'done'", [projectId, userId("arif")]);
    expect(open).toHaveLength(0);
    // His finished task still shows he did it
    const done = await dbQuery("select id from tasks where project_id = ? and assignee_id = ? and status = 'done'", [projectId, userId("arif")]);
    expect(done).toHaveLength(1);
    // The supervisor can't be removed
    await expect(page.getByRole("listitem", { name: "Member Dr. Kamal Hossain" }).getByRole("button", { name: "Remove" })).toHaveCount(0);
  });

  test("removing a group member also removes them from that group's projects", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/groups");
    await page.getByRole("link", { name: /Network Security Lab/ }).click();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("row", { name: /Tanvir Ahmed/ }).getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("row", { name: /Tanvir Ahmed/ })).toHaveCount(0);

    const memberships = await dbQuery(
      "select pm.project_id from project_members pm join projects p on p.id = pm.project_id join research_groups g on g.id = p.group_id where pm.user_id = ? and g.name = 'Network Security Lab'",
      [userId("tanvir")],
    );
    expect(memberships).toHaveLength(0);
    const tasks = await dbQuery(
      "select t.id from tasks t join projects p on p.id = t.project_id join research_groups g on g.id = p.group_id where t.assignee_id = ? and g.name = 'Network Security Lab'",
      [userId("tanvir")],
    );
    expect(tasks).toHaveLength(0);
  });
});

test.describe("/tasks (My tasks)", () => {
  test("shows arif's tasks, and done ones only on request", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.getByRole("link", { name: "My tasks" }).click();
    await expect(page).toHaveURL(/\/t\/default\/tasks$/);
    await expect(page.getByRole("link", { name: "Train centralised CNN baseline" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Preprocess CIC-IoT-2023 dataset" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Summarise 20 related papers" })).toHaveCount(0);
    await page.getByRole("link", { name: "Show done" }).click();
    await expect(page.getByRole("link", { name: "Summarise 20 related papers" })).toBeVisible();
  });

  test("an overdue task shows as overdue for mim", async ({ page }) => {
    await login(page, "mim@lab.test");
    await page.goto("/t/default/tasks");
    const item = page.getByRole("listitem").filter({ hasText: "Label 1,000 articles" });
    await expect(item.getByText(/Overdue/)).toBeVisible();
    await expect(page.getByText("1 overdue task needs your attention.")).toBeVisible();
  });
});
