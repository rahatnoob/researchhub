// =============================================================
// Live updates, smooth UI, admin settings, charts
// Every test starts from freshly seeded data. Live updates poll every
// 2 s in the test build (NEXT_PUBLIC_LIVE_INTERVAL_MS in playwright.config.ts).
// =============================================================

import type { Browser, Page } from "@playwright/test";
import { WORKER_ORIGIN, column, dbQuery, expect, getGroupId, getId, login, resetDb, switchUser, test, unique, watchForErrors } from "./helpers";

const IOT = "IoT Intrusion Detection with Federated Learning";
const ARIF_TASK = "Train centralised CNN baseline"; // arif's, created by kamal, in To do

test.beforeEach(async () => {
  await resetDb();
});
// The settings tests change the lab's settings: leave a clean database behind
test.afterAll(async () => {
  await resetDb();
});

// A second, separate browser (own cookies) for "another person"
async function otherPerson(browser: Browser, email: string) {
  const context = await browser.newContext({ baseURL: WORKER_ORIGIN });
  await watchForErrors(context, []);
  const page = await context.newPage();
  await login(page, email);
  return { page, close: () => context.close() };
}

const toast = (page: Page, kind: "success" | "error") => page.locator(`[data-toast="${kind}"]`);

async function unreadCount(page: Page) {
  const badge = page.getByTestId("unread-count");
  return (await badge.count()) === 0 ? 0 : Number(await badge.textContent());
}

// ---------------- B1: live updates ----------------
test.describe("live updates", () => {
  test("kamal's board and bell update while arif moves a task, without a reload", async ({ page, browser }) => {
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", IOT)}`);
    const before = await unreadCount(page);
    // A marker that a full page reload would wipe out
    await page.evaluate(() => ((window as unknown as { liveMarker: number }).liveMarker = 42));

    const arif = await otherPerson(browser, "arif@lab.test");
    await arif.page.goto(`/t/default/tasks/${await getId("tasks", "title", ARIF_TASK)}`);
    await arif.page.getByRole("button", { name: "Move to In review" }).click(); // notifies kamal
    await expect(arif.page.getByText("Moved to In review")).toBeVisible();
    await arif.close();

    await expect(column(page, "In review").getByRole("listitem").filter({ hasText: ARIF_TASK })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => unreadCount(page), { timeout: 15_000 }).toBe(before + 1);
    await expect(page.getByTestId("live-indicator")).toHaveText("Updated just now");
    expect(await page.evaluate(() => (window as unknown as { liveMarker?: number }).liveMarker)).toBe(42); // no reload
  });

  test("/api/live leaves out scopes you can't view, and refuses logged-out requests", async ({ page, playwright }) => {
    const iot = await getId("projects", "title", IOT);
    const fakeNews = await getId("projects", "title", "Bangla Fake News Detection with LLMs");
    await login(page, "mim@lab.test"); // Applied AI Lab only
    const res = await page.request.get(`/api/t/default/live?scopes=notifications,project:${iot},project:${fakeNews},nonsense,task:../../x`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(Object.keys(body.v).sort()).toEqual(["notifications", `project:${fakeNews}`].sort());
    expect(JSON.stringify(body).length).toBeLessThan(500); // a few hundred bytes

    const anonymous = await playwright.request.newContext({ baseURL: WORKER_ORIGIN });
    expect((await anonymous.get("/api/t/default/live?scopes=notifications")).status()).toBe(401);
    expect((await anonymous.get("/api/t/default/search?q=iot")).status()).toBe(401);
    await anonymous.dispose();
  });

  test("a live refresh doesn't wipe a half-typed comment", async ({ page, browser }) => {
    const taskUrl = `/t/default/tasks/${await getId("tasks", "title", ARIF_TASK)}`;
    await login(page, "kamal@lab.test");
    await page.goto(taskUrl);
    const box = page.getByLabel("Add a comment");
    await box.fill("Half-typed thought about the");

    const arif = await otherPerson(browser, "arif@lab.test");
    await arif.page.goto(taskUrl);
    const text = unique("Baseline done");
    await arif.page.getByLabel("Add a comment").fill(text);
    await arif.page.getByRole("button", { name: "Post comment" }).click();
    await expect(arif.page.getByRole("listitem", { name: "Comment by Arif Hasan" })).toBeVisible();
    await arif.close();

    // While kamal is typing, the page waits (several poll intervals here)
    await page.waitForTimeout(5000);
    await expect(box).toHaveValue("Half-typed thought about the");
    await expect(page.getByText(text)).toHaveCount(0);

    // Leaving the box lets the refresh happen, and the text is still there
    await page.getByRole("heading", { name: "Description" }).click();
    await expect(page.getByText(text)).toBeVisible({ timeout: 10_000 });
    await expect(box).toHaveValue("Half-typed thought about the");
  });
});

// ---------------- B2: smooth UI ----------------
test.describe("search", () => {
  test("search-as-you-type filters projects and updates the URL", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/projects");
    await expect(page.getByRole("heading", { name: IOT })).toBeVisible();
    await page.getByLabel("Search projects").fill("botnet");
    await expect(page).toHaveURL(/\/t\/default\/projects\?q=botnet$/);
    await expect(page.getByRole("heading", { name: "Botnet Traffic Dataset Survey" })).toBeVisible();
    await expect(page.getByRole("heading", { name: IOT })).toHaveCount(0);

    await page.getByLabel("Search projects").fill("zzz-nothing");
    await expect(page.getByText('No projects match "zzz-nothing".')).toBeVisible();
  });

  test("Ctrl+K finds a task and opens it", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.keyboard.press("Control+k");
    const input = page.getByRole("combobox", { name: /Search projects, tasks/ });
    await expect(input).toBeFocused();
    await input.fill("CNN");
    await expect(page.getByRole("option", { name: new RegExp(ARIF_TASK) })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/t\/default\/tasks\/[\w-]+$/);
    await expect(page.getByRole("heading", { level: 1, name: ARIF_TASK })).toBeVisible();
  });

  test("mim never sees Network Security (IoT) items in search", async ({ page }) => {
    await login(page, "mim@lab.test");
    await page.getByRole("button", { name: /^Search/ }).click();
    await page.getByRole("combobox", { name: /Search projects, tasks/ }).fill("IoT");
    await expect(page.getByText('Nothing found for "IoT".')).toBeVisible();
    // ...and the API itself returns nothing for her
    const res = await page.request.get("/api/t/default/search?q=IoT");
    expect((await res.json()).results).toEqual([]);
    // while kamal does find them
    await switchUser(page, "kamal@lab.test");
    const kamal = await (await page.request.get("/api/t/default/search?q=IoT")).json();
    expect(kamal.results.map((r: { type: string }) => r.type)).toContain("Project");
  });
});

test.describe("toasts, dialogs, inline editing", () => {
  test("success and error toasts", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", IOT)}`);
    await page
      .getByRole("listitem", { name: "Milestone Baseline experiments" })
      .getByRole("button", { name: "Mark complete" })
      .click();
    await expect(toast(page, "success")).toContainText("Milestone completed");

    // A venue that becomes used after the page loaded: the delete is refused with an error toast
    await page.goto("/t/default/venues");
    const venue = "IEEE International Conference on Communications (ICC)"; // unused in the seed
    await dbQuery("update submissions set venue_id = ? where title like 'A Benchmark Dataset%'", [await getId("venues", "name", venue)]);
    page.once("dialog", (d) => d.accept());
    await page.getByRole("row", { name: /IEEE International Conference on Communications/ }).getByRole("button", { name: "Delete" }).click();
    await expect(toast(page, "error")).toContainText("Papers use this venue");
    expect(await dbQuery("select id from venues where name = ?", [venue])).toHaveLength(1);
  });

  test("add a task through the dialog", async ({ page }) => {
    const title = unique("Write related work");
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", IOT)}`);
    await page.getByRole("button", { name: "Add task" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a task" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Task title").fill(title);
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(toast(page, "success")).toContainText(`Task "${title}" added`);
    await expect(dialog).toBeHidden(); // closes itself after saving
    await expect(column(page, "To do").getByRole("listitem").filter({ hasText: title })).toBeVisible();
  });

  test("change priority inline; a bad title rolls back with an error", async ({ page }) => {
    const taskId = await getId("tasks", "title", ARIF_TASK);
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/tasks/${taskId}`);
    await page.getByRole("combobox", { name: "Priority" }).selectOption("high");
    await expect(toast(page, "success")).toContainText("Priority saved");
    await expect.poll(async () => (await dbQuery("select priority from tasks where id = ?", [taskId]))[0].priority).toBe("high");

    await page.getByRole("button", { name: "Edit title" }).click();
    await page.getByRole("textbox", { name: "Task title" }).fill("   ");
    await page.keyboard.press("Enter");
    await expect(toast(page, "error")).toContainText("Enter a title");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(ARIF_TASK); // rolled back
    expect((await dbQuery("select title from tasks where id = ?", [taskId]))[0].title).toBe(ARIF_TASK);
  });

  test("arif can't change someone else's task inline, even by calling the server", async ({ page }) => {
    // kamal opens the task (he may edit it), then the session becomes arif's
    const taskId = await getId("tasks", "title", ARIF_TASK);
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/tasks/${taskId}`);
    await switchUser(page, "arif@lab.test");
    await page.getByRole("combobox", { name: "Priority" }).selectOption("low");
    await expect(toast(page, "error")).toContainText("You can't edit this task.");
    await expect(page.getByRole("combobox", { name: "Priority" })).toHaveValue("medium"); // rolled back
    expect((await dbQuery("select priority from tasks where id = ?", [taskId]))[0].priority).toBe("medium");
  });
});

// ---------------- B3: admin settings ----------------
async function openSettings(page: Page) {
  await page.goto("/t/default/admin/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
}
async function save(page: Page) {
  await page.getByRole("button", { name: "Save settings" }).click();
}

async function register(page: Page, email: string) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("New Person");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("longpass123");
  await page.getByLabel("Confirm password").fill("longpass123");
  await page.getByRole("button", { name: "Create account" }).click();
}

test.describe("admin settings", () => {
  test("the lab name shows in the sidebar and page titles", async ({ page }) => {
    await login(page, "admin@lab.test");
    await openSettings(page);
    await page.getByLabel("Lab or department name").fill("Quantum Systems Lab");
    await save(page);
    await expect(toast(page, "success")).toContainText("Settings saved");
    await expect(page.getByTestId("lab-name").first()).toHaveText("Quantum Systems Lab");
    await expect(page).toHaveTitle("Settings · Quantum Systems Lab");
    // Logged to the security log too
    const events = await dbQuery("select detail from security_events where type = 'settings_changed'");
    expect(String(events[0].detail)).toContain("name");
  });

  test("restricted registration refuses an outside domain on /join", async ({ page }) => {
    await login(page, "admin@lab.test");
    await openSettings(page);
    await page.getByRole("radio", { name: /Restricted to email domains/ }).check();
    await page.getByLabel("Allowed email domains").fill("uni.edu");
    await save(page);
    await expect(toast(page, "success")).toContainText("Settings saved");
    await page.context().clearCookies();

    const outsider = `${unique("outsider")}@gmail.com`;
    await register(page, outsider);
    await expect(page).toHaveURL(/\/verify-email$/);
    await dbQuery("update users set email_verified_at = ? where email = ?", [Math.floor(Date.now() / 1000), outsider]);
    await page.goto("/join/default");
    await expect(page.getByText(/doesn't match this workspace's allowed domains/)).toBeVisible();

    await page.context().clearCookies();
    const insider = `${unique("insider")}@uni.edu`;
    await register(page, insider);
    await expect(page).toHaveURL(/\/verify-email$/);
    await dbQuery("update users set email_verified_at = ? where email = ?", [Math.floor(Date.now() / 1000), insider]);
    await page.goto("/join/default");
    await page.getByRole("button", { name: "Join ResearchHub" }).click();
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);
  });

  test("invite-only registration needs a pending invite on /join", async ({ page }) => {
    await login(page, "admin@lab.test");
    await openSettings(page);
    await page.getByRole("radio", { name: /Invite only/ }).check();
    await save(page);
    await expect(toast(page, "success")).toContainText("Settings saved");
    await page.context().clearCookies();

    const email = `${unique("invitee")}@example.org`;
    await register(page, email);
    await expect(page).toHaveURL(/\/verify-email$/);
    await dbQuery("update users set email_verified_at = ? where email = ?", [Math.floor(Date.now() / 1000), email]);
    await page.goto("/join/default");
    await expect(page.getByText(/You need an invitation to join ResearchHub/)).toBeVisible();

    // kamal invites that email to his group; now /join/default allows them
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/groups/${await getGroupId("Network Security Lab")}`);
    await page.getByRole("button", { name: "Invite member" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(toast(page, "success")).toBeVisible();

    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("longpass123");
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL((u) => u.pathname !== "/login");
    await page.goto("/join/default");
    await page.getByRole("button", { name: "Join ResearchHub" }).click();
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);
  });

  test("an SVG logo is refused, even renamed to .png", async ({ page }) => {
    await login(page, "admin@lab.test");
    await openSettings(page);
    await page.getByLabel("Upload a new logo").setInputFiles({
      name: "logo.png",
      mimeType: "image/png",
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    });
    await save(page);
    await expect(page.getByText("Only PNG, JPG or WebP images (SVG isn't allowed)")).toBeVisible();
    expect((await dbQuery("select logo_key from tenants where id = 'tenant-default'"))[0].logo_key).toBeNull();
  });

  test("a venue type in use can't be removed", async ({ page }) => {
    await login(page, "admin@lab.test");
    await openSettings(page);
    await page.getByLabel("Venue types").fill("journal\nworkshop");
    await save(page);
    await expect(page.getByText("Venues still use conference")).toBeVisible();
    expect(String((await dbQuery("select venue_types from tenants where id = 'tenant-default'"))[0].venue_types)).toContain("conference");
  });

  test("the research-area filter works", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/projects");
    await page.getByRole("navigation", { name: "Filter by research area" }).getByRole("link", { name: "Network security" }).click();
    await expect(page).toHaveURL(/area=Network\+security|area=Network%20security/);
    await expect(page.getByRole("heading", { name: IOT })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Botnet Traffic Dataset Survey" })).toHaveCount(0);
  });

  test("non-admins get No access, and a forced save is refused", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await page.goto("/t/default/admin/settings");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(page.getByText("No access")).toBeVisible();

    await switchUser(page, "admin@lab.test");
    await openSettings(page);
    await switchUser(page, "kamal@lab.test");
    await page.getByLabel("Lab or department name").fill("Hijacked Lab");
    await save(page);
    await expect(page).toHaveURL(/\/forbidden$/);
    expect((await dbQuery("select name from tenants where id = 'tenant-default'"))[0].name).toBe("ResearchHub");
  });
});

// ---------------- B4: charts ----------------
test.describe("charts", () => {
  test("the admin dashboard charts have accessible titles, and a data table matches the seed", async ({ page }) => {
    await login(page, "admin@lab.test");
    for (const title of ["Members by role", "Papers per stage", "Activity per day (last 30 days)", "Projects by status"]) {
      await expect(page.getByRole("img", { name: new RegExp(`^${title.replace(/[()]/g, "\\$&")}`) })).toBeVisible();
    }
    const users = page.getByRole("figure", { name: "Members by role" });
    await users.getByText("Show data").click();
    const table = users.getByRole("table");
    await expect(table.getByRole("row", { name: "Admins 1" })).toBeVisible();
    await expect(table.getByRole("row", { name: "Supervisors 2" })).toBeVisible();
    await expect(table.getByRole("row", { name: "Researchers 5" })).toBeVisible();

    const projects = page.getByRole("figure", { name: "Projects by status" });
    await projects.getByText("Show data").click();
    await expect(projects.getByRole("row", { name: "Active 2" })).toBeVisible();
    await expect(projects.getByRole("row", { name: "Planning 1" })).toBeVisible();
  });

  test("kamal's and arif's dashboards show their charts; tooltips work on hover", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await expect(page.getByRole("img", { name: /^Tasks by status · Network Security Lab/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Papers per stage \(your groups\)/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Tasks completed per week/ })).toBeVisible();
    // Hover a bar → tooltip
    await page.getByRole("img", { name: /^Tasks by status · Network Security Lab/ }).locator("[data-tip]").first().hover();
    await expect(page.getByRole("tooltip")).toBeVisible();

    await switchUser(page, "arif@lab.test");
    await page.goto("/t/default/dashboard");
    const mine = page.getByRole("figure", { name: "My tasks by status" });
    await expect(mine.getByRole("img")).toBeVisible();
    await mine.getByText("Show data").click();
    // arif: 2 to do, 1 in review, 1 done (seed)
    await expect(mine.getByRole("row", { name: "To do 2" })).toBeVisible();
    await expect(mine.getByRole("row", { name: "In review 1" })).toBeVisible();
    await expect(mine.getByRole("row", { name: "Done 1" })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Tasks I completed per week/ })).toBeVisible();
  });

  test("the project page shows a progress donut and completed-per-week chart", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/projects/${await getId("projects", "title", IOT)}`);
    await expect(page.getByRole("img", { name: /^Progress/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Tasks completed per week/ })).toBeVisible();
  });

  test("moving a task to Done sets completed_at; moving it back clears it", async ({ page }) => {
    const taskId = await getId("tasks", "title", "Preprocess CIC-IoT-2023 dataset"); // in review
    await login(page, "kamal@lab.test");
    await page.goto(`/t/default/tasks/${taskId}`);
    await page.getByRole("button", { name: "Move to Done" }).click();
    await expect.poll(async () => (await dbQuery("select completed_at from tasks where id = ?", [taskId]))[0].completed_at).not.toBeNull();
    await page.getByRole("button", { name: "Move to In review" }).click();
    await expect.poll(async () => (await dbQuery("select completed_at from tasks where id = ?", [taskId]))[0].completed_at).toBeNull();
  });
});
