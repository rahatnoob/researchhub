// =============================================================
// Comments, notifications, activity feed
// Every test starts from freshly seeded data.
// =============================================================

import type { Page } from "@playwright/test";
import { expect, test, dbQuery, getId, login, resetDb, switchUser, unique, userId } from "./helpers";

const ARIF_TASK = "Train centralised CNN baseline"; // assigned to arif, created by kamal

test.beforeEach(async () => {
  await resetDb();
});

async function openTask(page: Page, title: string) {
  await page.goto(`/t/default/tasks/${await getId("tasks", "title", title)}`);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

async function postComment(page: Page, text: string) {
  await page.getByLabel("Add a comment").fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
}

const commentBy = (page: Page, name: string) => page.getByRole("listitem", { name: `Comment by ${name}` });

// The red number on the bell (0 when the badge is hidden)
async function unreadCount(page: Page) {
  const badge = page.getByTestId("unread-count");
  return (await badge.count()) === 0 ? 0 : Number(await badge.textContent());
}

test.describe("comments", () => {
  test("arif comments on his task and kamal sees it", async ({ page }) => {
    const text = unique("Baseline reaches 94% accuracy");
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await expect(page.getByText("No comments yet.")).toBeVisible();
    await postComment(page, `${text}\nSecond line`);
    const mine = commentBy(page, "Arif Hasan");
    await expect(mine).toContainText(text);
    await expect(mine.getByText("just now")).toBeVisible();
    await expect(page.getByLabel("Add a comment")).toHaveValue(""); // box empties after posting

    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await expect(commentBy(page, "Arif Hasan")).toContainText(text);
    await expect(commentBy(page, "Arif Hasan").getByText("researcher")).toBeVisible(); // role badge
  });

  test("an empty comment is refused", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await postComment(page, "    "); // spaces get past the browser, so the server must refuse
    await expect(page.getByText("Write something first")).toBeVisible();
    expect(await dbQuery("select id from comments where author_id = ?", [userId("arif")])).toHaveLength(1); // only the seeded one
  });

  test("HTML in a comment is shown as text, not run", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await postComment(page, "<b>bold?</b>");
    await expect(commentBy(page, "Arif Hasan")).toContainText("<b>bold?</b>");
  });

  test("mim can't open the task, or post to it by force", async ({ page }) => {
    await login(page, "mim@lab.test");
    const id = await getId("tasks", "title", ARIF_TASK);
    await page.goto(`/t/default/tasks/${id}`);
    await expect(page).toHaveURL(/\/forbidden$/);

    // Load the page as arif, then submit the comment form as mim
    await switchUser(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await switchUser(page, "mim@lab.test");
    await postComment(page, "Mim was here");
    await expect(page).toHaveURL(/\/forbidden$/);
    expect(await dbQuery("select id from comments where body = 'Mim was here'")).toHaveLength(0);
  });
});

test.describe("deleting comments", () => {
  // Seeded: arif and kamal each have a comment on the in-review task
  const TASK = "Preprocess CIC-IoT-2023 dataset";

  test("arif deletes his own comment", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, TASK);
    page.once("dialog", (d) => d.accept());
    await commentBy(page, "Arif Hasan").getByRole("button", { name: "Delete" }).click();
    await expect(commentBy(page, "Arif Hasan")).toHaveCount(0);
    await expect(commentBy(page, "Dr. Kamal Hossain")).toBeVisible();
  });

  test("arif can't delete kamal's comment, even by force", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, TASK);
    await expect(commentBy(page, "Dr. Kamal Hossain").getByRole("button", { name: "Delete" })).toHaveCount(0);

    // Load kamal's view (which has the button), then click it as arif
    await switchUser(page, "kamal@lab.test");
    await page.reload();
    await switchUser(page, "arif@lab.test");
    page.once("dialog", (d) => d.accept());
    await commentBy(page, "Dr. Kamal Hossain").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/forbidden$/);
    expect(await dbQuery("select id from comments where author_id = ? and task_id is not null", [userId("kamal")])).toHaveLength(1);
  });

  test("kamal can delete arif's comment", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await openTask(page, TASK);
    page.once("dialog", (d) => d.accept());
    await commentBy(page, "Arif Hasan").getByRole("button", { name: "Delete" }).click();
    await expect(commentBy(page, "Arif Hasan")).toHaveCount(0);
  });
});

test.describe("notifications", () => {
  test("a task moved to In review notifies kamal; clicking opens the task and marks it read", async ({ page }) => {
    await login(page, "kamal@lab.test");
    const before = await unreadCount(page);

    await switchUser(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await page.getByRole("button", { name: "Move to In review" }).click();
    await expect(page.getByRole("button", { name: "Move to To do" })).toBeVisible();

    await switchUser(page, "kamal@lab.test");
    await page.goto("/t/default/dashboard");
    expect(await unreadCount(page)).toBe(before + 1);

    await page.getByRole("link", { name: /^Notifications/ }).click();
    const item = page.getByRole("button", { name: `Arif Hasan moved "${ARIF_TASK}" to In review (unread)` });
    await expect(item).toBeVisible();
    await item.click();
    await expect(page).toHaveURL(/\/t\/default\/tasks\//);
    await expect(page.getByRole("heading", { level: 1, name: ARIF_TASK })).toBeVisible();
    expect(await unreadCount(page)).toBe(before);
  });

  test("Mark all as read clears the count", async ({ page }) => {
    await login(page, "kamal@lab.test");
    expect(await unreadCount(page)).toBeGreaterThan(0); // seeded
    await page.goto("/t/default/notifications");
    await page.getByRole("button", { name: "Mark all as read" }).click();
    await expect(page.getByText("You're all caught up.")).toBeVisible();
    await expect(page.getByTestId("unread-count")).toHaveCount(0);
  });

  test("a user can't open someone else's notification", async ({ page }) => {
    // Load kamal's notifications page, then click one as arif
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/notifications");
    await switchUser(page, "arif@lab.test");
    await page.getByRole("button", { name: /waiting for your approval/ }).click();
    await expect(page).toHaveURL(/\/t\/default\/notifications$/);
    const [row] = await dbQuery("select read from notifications where user_id = ? and message like '%waiting for your approval'", [userId("kamal")]);
    expect(Number(row.read)).toBe(0); // still unread: arif couldn't touch it
  });

  test("kamal's comment on arif's task notifies arif, not kamal", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await openTask(page, ARIF_TASK);
    await postComment(page, "Try a smaller learning rate.");
    await expect(commentBy(page, "Dr. Kamal Hossain")).toBeVisible();

    const message = `Dr. Kamal Hossain commented on "${ARIF_TASK}"`;
    expect(await dbQuery("select id from notifications where user_id = ? and message = ?", [userId("arif"), message])).toHaveLength(1);
    expect(await dbQuery("select id from notifications where user_id = ? and message = ?", [userId("kamal"), message])).toHaveLength(0);

    await switchUser(page, "arif@lab.test");
    await page.goto("/t/default/notifications");
    await expect(page.getByRole("button", { name: new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })).toBeVisible();
  });

  test("an empty notification list shows a friendly message", async ({ page }) => {
    await login(page, "sadia@lab.test"); // seeded with no notifications
    await page.goto("/t/default/notifications");
    await expect(page.getByText(/No notifications yet/)).toBeVisible();
  });
});

test.describe("activity feed", () => {
  test("the project page shows a task move and a comment", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await page.getByRole("button", { name: "Move to In progress" }).click();
    await expect(page.getByRole("button", { name: "Move to In review" })).toBeVisible();
    await postComment(page, "Started training.");
    await expect(commentBy(page, "Arif Hasan")).toBeVisible();

    await page.getByRole("link", { name: "IoT Intrusion Detection with Federated Learning" }).first().click();
    const feed = page.getByRole("list", { name: "Recent activity" });
    await expect(feed.getByText(`moved task "${ARIF_TASK}" to In progress`)).toBeVisible();
    await expect(feed.getByText(`commented on "${ARIF_TASK}"`)).toBeVisible();
  });

  test("the group page and admin dashboard show activity", async ({ page }) => {
    await login(page, "admin@lab.test");
    await expect(page.getByRole("heading", { name: "Recent activity across this workspace" })).toBeVisible();
    await expect(page.getByText("created group Applied AI Lab")).toBeVisible();
    await page.goto("/t/default/groups");
    await page.getByRole("link", { name: /Network Security Lab/ }).click();
    const feed = page.getByRole("list", { name: "Recent activity" });
    await expect(feed.getByText("created project IoT Intrusion Detection with Federated Learning")).toBeVisible();
    await expect(feed.getByText("created group Applied AI Lab")).toHaveCount(0); // other group's entry
  });
});
