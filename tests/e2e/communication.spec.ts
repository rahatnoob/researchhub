// Dark mode, formatted comments + @mentions, notification emails,
// digest, unsubscribe, push notifications (outbox mode), installable app,
// calendar + .ics feed.
import type { Page } from "@playwright/test";
import { WORKER_ORIGIN, dbQuery, expect, getId, lastEmail, linkIn, login, resetDb, switchUser, test, userId } from "./helpers";

const ARIF_TASK = "Train centralised CNN baseline"; // arif's, Network Security Lab
const SADIA_TASK = "Scrape 5,000 news articles"; // Applied AI Lab: arif can't view it
const CRON = { Authorization: "Bearer test-cron-secret" }; // CRON_SECRET in playwright.config.ts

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
const pushEndpoint = (who: string) => `https://push.example.test/send/${who}-${Date.now()}`;
const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };

// ---------------------------------------------------------------- dark mode
test.describe("dark mode", () => {
  test("the choice is saved, rendered by the server, and works on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "arif@lab.test");
    // Default: follow the device
    await expect(page.locator("html")).toHaveClass(/theme-system/);

    await page.getByRole("form", { name: "Colour theme" }).getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).not.toBe("rgb(248, 250, 252)"); // not the light slate-50

    // A fresh load: the server already sends the dark class (no flash)
    const html = await (await page.request.get("/t/default/dashboard")).text();
    expect(html).toMatch(/<html[^>]*class="[^"]*\bdark\b/);

    // Every main page loads in dark mode without errors, and fits 390px
    for (const path of ["/t/default/dashboard", "/t/default/projects", "/t/default/tasks", "/t/default/calendar", "/t/default/submissions", "/t/default/venues", "/t/default/notifications", "/account"]) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} is wider than the phone`).toBeLessThanOrEqual(1);
    }

    await page.goto("/account");
    await page.getByRole("form", { name: "Colour theme" }).last().getByRole("button", { name: "Light" }).click();
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b|theme-system/);
  });

  test("a made-up theme value is ignored", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.context().addCookies([{ name: "theme", value: "<script>", url: WORKER_ORIGIN }]);
    await page.goto("/t/default/dashboard");
    await expect(page.locator("html")).toHaveClass(/theme-system/);
  });
});

// ------------------------------------------------- formatted comments, mentions
test.describe("comments: formatting and mentions", () => {
  test("bold, italic, code, lists and safe links render", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await postComment(page, "**Done** with *most* of it, see `train.py`\n- first point\n- second point\n1. step one\nSee https://example.org/paper.");
    const comment = commentBy(page, "Arif Hasan");
    await expect(comment.locator("strong")).toHaveText("Done");
    await expect(comment.locator("em")).toHaveText("most");
    await expect(comment.locator("code")).toHaveText("train.py");
    await expect(comment.locator("ul > li")).toHaveCount(2);
    await expect(comment.locator("ol > li")).toHaveText(["step one"]);
    const link = comment.getByRole("link", { name: "https://example.org/paper" });
    await expect(link).toHaveAttribute("href", "https://example.org/paper");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
    await expect(link).toHaveAttribute("target", "_blank");
  });

  test("XSS attempts render as harmless text", async ({ page }) => {
    let dialog = false;
    page.on("dialog", (d) => {
      dialog = true;
      void d.dismiss();
    });
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    const attack = [
      "<script>alert(1)</script>",
      "<img src=x onerror=alert(2)>",
      "javascript:alert(3)",
      "[click](javascript:alert(4))",
      "&lt;b&gt;entity&lt;/b&gt; &#106;avascript:alert(5)",
      "**<b>bold html</b>**",
    ].join("\n");
    await postComment(page, attack);
    const comment = commentBy(page, "Arif Hasan");
    await expect(comment).toContainText("<script>alert(1)</script>");
    await expect(comment).toContainText("[click](javascript:alert(4))");
    await expect(comment).toContainText("&lt;b&gt;entity&lt;/b&gt;"); // entities are shown, not decoded
    await expect(comment.locator("script, img, b, iframe")).toHaveCount(0);
    // No link at all: only http(s) addresses ever become links
    await expect(comment.locator("a")).toHaveCount(0);
    expect(dialog).toBe(false);
  });

  test("@ suggests only people who can view the task; a mention notifies them", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    const box = page.getByLabel("Add a comment");
    await box.fill("Can you check this @");
    const list = page.getByRole("listbox", { name: "People to mention" });
    await expect(list.getByRole("option", { name: "Tanvir Ahmed" })).toBeVisible();
    await expect(list.getByRole("option", { name: "Dr. Kamal Hossain" })).toBeVisible();
    // Applied AI Lab people can't view this task: never suggested
    await expect(list.getByRole("option", { name: /Nusrat|Sadia|Mim/ })).toHaveCount(0);
    await expect(list.getByRole("option", { name: "Arif Hasan" })).toHaveCount(0); // not yourself

    await box.fill("Can you check this @Tan");
    await expect(list.getByRole("option")).toHaveText(["Tanvir Ahmed"]);
    await box.press("Enter");
    await expect(box).toHaveValue("Can you check this @[Tanvir Ahmed] ");
    await box.pressSequentially("please");
    const before = Date.now();
    await page.getByRole("button", { name: "Post comment" }).click();

    const comment = commentBy(page, "Arif Hasan");
    await expect(comment.locator("[data-mention]")).toHaveText("@Tanvir Ahmed");
    const rows = await dbQuery("select user_id from comment_mentions join comments on comments.id = comment_mentions.comment_id where comments.body like 'Can you check this%'");
    expect(rows.map((r) => r.user_id)).toEqual([userId("tanvir")]);

    // In-app (the specific "mentioned you" message, not also "commented")
    const notes = await dbQuery("select message from notifications where user_id = ? and created_at >= ?", [userId("tanvir"), Math.floor(before / 1000)]);
    expect(notes.map((n) => n.message)).toEqual([`Arif Hasan mentioned you on "${ARIF_TASK}"`]);
    // ...and an instant email with an unsubscribe link
    const email = await lastEmail("tanvir@lab.test", /mentioned you/, Math.floor(before / 1000));
    expect(email.text).toContain("/unsubscribe/");
  });

  test("a mention of someone who can't view the task does nothing and reveals nothing", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    const before = Math.floor(Date.now() / 1000);
    await postComment(page, "Asking @[Dr. Nusrat Jahan] and @[Nobody Real]");
    const comment = commentBy(page, "Arif Hasan");
    await expect(comment).toContainText("Asking @[Dr. Nusrat Jahan] and @[Nobody Real]"); // plain text, no highlight
    await expect(comment.locator("[data-mention]")).toHaveCount(0);
    expect(await dbQuery("select * from comment_mentions where user_id = ?", [userId("nusrat")])).toHaveLength(0);
    expect(await dbQuery("select * from notifications where user_id = ? and created_at >= ?", [userId("nusrat"), before])).toHaveLength(0);
  });

  test("the name lookup refuses tasks you can't view", async ({ page }) => {
    await login(page, "arif@lab.test");
    const theirs = await getId("tasks", "title", SADIA_TASK);
    const res = await page.request.get(`/api/t/default/mentions?taskId=${theirs}&q=`);
    expect(res.status()).toBe(404);
    const mine = await page.request.get(`/api/t/default/mentions?taskId=${await getId("tasks", "title", ARIF_TASK)}&q=kam`);
    expect((await mine.json()).people.map((p: { name: string }) => p.name)).toEqual(["Dr. Kamal Hossain"]);
    // Logged out
    await page.context().clearCookies();
    expect((await page.request.get(`/api/t/default/mentions?taskId=${theirs}`)).status()).toBe(401);
  });
});

// -------------------------------------------- notification settings, unsubscribe
test.describe("notification emails", () => {
  test("turning an email type off stops it; the bell still shows it", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    await page.goto("/account");
    await page.getByLabel("Email: Someone mentions me").uncheck();
    await page.getByRole("button", { name: "Save notification settings" }).click();
    await expect(page.getByRole("status")).toContainText("Notification settings saved");
    const [row] = await dbQuery("select notify_prefs from users where id = ?", [userId("tanvir")]);
    expect(JSON.parse(String(row.notify_prefs)).mention.email).toBe(false);

    await switchUser(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    const before = Math.floor(Date.now() / 1000);
    await postComment(page, "Ping @[Tanvir Ahmed]");
    await expect(commentBy(page, "Arif Hasan").locator("[data-mention]")).toBeVisible();
    await expect.poll(async () => (await dbQuery("select * from notifications where user_id = ? and created_at >= ?", [userId("tanvir"), before])).length).toBe(1);
    await page.waitForTimeout(1500); // emails go out after the response: give one time to (wrongly) arrive
    expect(await dbQuery("select * from email_outbox where \"to\" = 'tanvir@lab.test' and created_at >= ?", [before])).toHaveLength(0);
  });

  test("the unsubscribe link turns that email type off; a tampered link is refused", async ({ page }) => {
    await login(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    const before = Math.floor(Date.now() / 1000);
    await postComment(page, "Hello @[Tanvir Ahmed]");
    const email = await lastEmail("tanvir@lab.test", /mentioned you/, before);
    const link = linkIn(email.text, "/unsubscribe/");

    await page.context().clearCookies(); // works without logging in
    await page.goto(link.slice(0, -3) + "xyz"); // tampered signature
    await expect(page.getByText("This unsubscribe link isn't valid")).toBeVisible();
    // Opening the real link changes nothing until the button is pressed (mail scanners open links)
    await page.goto(link);
    let [row] = await dbQuery("select notify_prefs from users where id = ?", [userId("tanvir")]);
    expect(row.notify_prefs).toBeNull();
    await page.getByRole("button", { name: "Unsubscribe" }).click();
    await expect(page.getByRole("status").filter({ hasText: "won't get these emails" })).toBeVisible();
    [row] = await dbQuery("select notify_prefs from users where id = ?", [userId("tanvir")]);
    expect(JSON.parse(String(row.notify_prefs)).mention.email).toBe(false);

    // Mail apps' one-click POST (RFC 8058) for the same kind of token
    const token = link.split("/").pop()!;
    expect((await page.request.post(`/api/unsubscribe/${token}`)).status()).toBe(204);
    expect((await page.request.post(`/api/unsubscribe/${token.slice(0, -3)}abc`)).status()).toBe(404);
  });
});

// ---------------------------------------------------------------- digest
test.describe("digest emails (cron)", () => {
  test("the cron endpoint needs the secret", async ({ request }) => {
    expect((await request.get("/api/cron/digest")).status()).toBe(401);
    expect((await request.get("/api/cron/digest", { headers: { Authorization: "Bearer wrong" } })).status()).toBe(401);
  });

  test("daily users get one digest with their items; empty digests are skipped", async ({ request }) => {
    // Only arif (daily) and the admin (daily, but nothing to report) get one today
    await dbQuery("update users set digest_frequency = 'off'");
    await dbQuery("update users set digest_frequency = 'daily' where id in (?, ?)", [userId("arif"), userId("admin")]);
    await dbQuery("update tenants set deadline_warning_days = 1 where id = 'tenant-default'"); // no venue deadline inside the window
    await dbQuery("update notifications set read = 1 where user_id = ?", [userId("admin")]);
    const before = Math.floor(Date.now() / 1000);

    const first = await request.get("/api/cron/digest", { headers: CRON });
    expect(first.status()).toBe(200);
    expect(await first.json()).toEqual({ sent: 1, skipped: 1 });
    const email = await lastEmail("arif@lab.test", /daily summary/, before);
    expect(email.text).toContain("Due in the next 7 days");
    expect(email.text).toContain("Preprocess CIC-IoT-2023 dataset");
    expect(email.text).not.toContain(SADIA_TASK); // someone else's task
    expect(email.text).toContain("/unsubscribe/");

    // Run again (a retry): nobody gets a second one
    const second = await request.get("/api/cron/digest", { headers: CRON });
    expect(await second.json()).toEqual({ sent: 0, skipped: 0 });
    expect(await dbQuery("select * from email_outbox where \"to\" = 'arif@lab.test' and subject like '%summary%'")).toHaveLength(1);
  });

  test("supervisors see what waits for their review", async ({ request }) => {
    await dbQuery("update users set digest_frequency = 'off'");
    await dbQuery("update users set digest_frequency = 'daily' where id = ?", [userId("kamal")]);
    await request.get("/api/cron/digest", { headers: CRON });
    const email = await lastEmail("kamal@lab.test", /daily summary/);
    expect(email.text).toContain("Tasks waiting for your review");
    expect(email.text).toContain("Papers waiting for your approval");
  });
});

// ---------------------------------------------------- installable app + push
test.describe("app install and push notifications", () => {
  test("the manifest and icons are valid", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    const manifest = await res.json();
    expect(manifest).toMatchObject({ name: "ResearchHub", start_url: "/", display: "standalone" });
    const sizes = manifest.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes} ${i.purpose}`);
    expect(sizes).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
    for (const icon of manifest.icons) {
      const img = await request.get(icon.src);
      expect(img.headers()["content-type"]).toBe("image/png");
    }
  });

  test("the service worker registers and never caches pages or API responses", async ({ page }) => {
    await login(page, "arif@lab.test");
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
    expect(scope).toBe(`${WORKER_ORIGIN}/`);
    // Visit a few pages and APIs, then look inside every cache the worker made
    await page.goto("/t/default/tasks");
    await page.goto("/account");
    await page.request.get("/api/t/default/search?q=a");
    await page.reload();
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) urls.push(new URL(req.url).pathname);
      return urls;
    });
    expect(cached.length).toBeGreaterThan(0);
    for (const url of cached) expect(url).toMatch(/^\/icons\//);
  });

  test("you can subscribe and unsubscribe only yourself", async ({ page }) => {
    await login(page, "arif@lab.test");
    const endpoint = pushEndpoint("arif");
    expect((await page.request.post("/api/push/subscribe", { data: { endpoint, keys: KEYS } })).status()).toBe(200);
    // Not a browser push service (could make our server call any site): refused
    expect((await page.request.post("/api/push/subscribe", { data: { endpoint: "https://evil.example.com/x", keys: KEYS } })).status()).toBe(400);
    expect((await page.request.post("/api/push/subscribe", { data: { endpoint: "http://push.example.test/x", keys: KEYS } })).status()).toBe(400);

    await page.goto("/account");
    await expect(page.getByRole("heading", { name: "Notifications on this device" })).toBeVisible();
    await expect(page.getByText("Add to Home Screen")).toBeVisible();
    const devices = page.getByRole("list", { name: "Devices with notifications" });
    await expect(devices.getByRole("listitem")).toHaveCount(1);

    // Kamal can't remove arif's subscription, by endpoint or by id
    const [sub] = await dbQuery("select id from push_subscriptions where endpoint = ?", [endpoint]);
    await switchUser(page, "kamal@lab.test");
    expect((await page.request.delete("/api/push/subscribe", { data: { endpoint } })).status()).toBe(404);
    await devices.getByRole("button", { name: "Remove" }).click(); // arif's page, kamal's cookie
    await expect(page.getByRole("status")).toContainText("wasn't found");
    expect(await dbQuery("select * from push_subscriptions where id = ?", [String(sub.id)])).toHaveLength(1);

    // Arif removes it himself
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto("/account");
    await page.getByRole("list", { name: "Devices with notifications" }).getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("status")).toContainText("Notifications turned off");
    expect(await dbQuery("select * from push_subscriptions where id = ?", [String(sub.id)])).toHaveLength(0);

    // Logged out: refused
    await page.context().clearCookies();
    expect((await page.request.post("/api/push/subscribe", { data: { endpoint, keys: KEYS } })).status()).toBe(401);
  });

  test("notify() sends a push to the outbox, respecting the preference", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    const endpoint = pushEndpoint("tanvir");
    expect((await page.request.post("/api/push/subscribe", { data: { endpoint, keys: KEYS } })).status()).toBe(200);

    await switchUser(page, "arif@lab.test");
    await openTask(page, ARIF_TASK);
    await postComment(page, "Push test @[Tanvir Ahmed]");
    await expect
      .poll(async () => (await dbQuery("select payload from push_outbox where endpoint = ?", [endpoint])).map((r) => JSON.parse(String(r.payload))))
      .toEqual([{ body: `Arif Hasan mentioned you on "${ARIF_TASK}"`, url: `/t/default/tasks/${await getId("tasks", "title", ARIF_TASK)}` }]);

    // Tanvir turns mention pushes off: the next mention isn't pushed
    await dbQuery("update users set notify_prefs = ? where id = ?", [JSON.stringify({ mention: { email: true, push: false } }), userId("tanvir")]);
    await postComment(page, "Second @[Tanvir Ahmed]");
    await expect(commentBy(page, "Arif Hasan").filter({ hasText: "Second" })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await dbQuery("select * from push_outbox where endpoint = ?", [endpoint])).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- calendar
async function monthOf(title: string) {
  const [row] = await dbQuery("select due_date from tasks where title = ?", [title]);
  const d = new Date(Number(row.due_date) * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

test.describe("calendar", () => {
  test("shows my items only; the all-tasks toggle stays inside my groups", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/calendar?month=${await monthOf(ARIF_TASK)}`);
    const grid = page.getByRole("grid");
    await expect(grid.getByRole("link", { name: ARIF_TASK })).toBeVisible();
    await expect(grid.getByRole("link", { name: SADIA_TASK })).toHaveCount(0);

    await page.goto(`/t/default/calendar?month=${await monthOf("Set up Flower federated learning framework")}&all=1`);
    await expect(grid.getByRole("link", { name: "Set up Flower federated learning framework" })).toBeVisible(); // tanvir's, same lab
    await expect(page.locator("[data-event-type]").filter({ hasText: /Scrape 5,000|Label 1,000|BanglaBERT/ })).toHaveCount(0);

    // Clicking an item opens it
    await grid.getByRole("link", { name: "Set up Flower federated learning framework" }).click();
    await expect(page).toHaveURL(/\/t\/default\/tasks\//);
  });

  test("filters hide a type; Previous/Next/Today move between months", async ({ page }) => {
    await login(page, "arif@lab.test");
    const [venue] = await dbQuery("select deadline from venues where name like 'International Conference on Computer%'");
    const d = new Date(Number(venue.deadline) * 1000);
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    await page.goto(`/t/default/calendar?month=${month}`);
    const venueChip = page.getByRole("grid").locator('[data-event-type="venue"]').filter({ hasText: "ICCIT" });
    await expect(venueChip).toBeVisible();
    await page.getByRole("navigation", { name: "Show on the calendar" }).getByRole("link", { name: "Venue deadlines" }).click();
    await expect(page).toHaveURL(/hide=venue/);
    await expect(venueChip).toHaveCount(0);

    const heading = page.getByRole("heading", { level: 2 }).first();
    const shown = await heading.textContent();
    await page.getByRole("link", { name: "Next month" }).click();
    await expect(heading).not.toHaveText(shown!);
    await page.getByRole("link", { name: "Today" }).click();
    await expect(heading).toHaveText(new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" }));
  });

  test("phones get an agenda list", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/calendar?month=${await monthOf(ARIF_TASK)}`);
    await expect(page.getByRole("grid")).toBeHidden();
    await expect(page.getByRole("list", { name: /^Agenda for/ }).getByRole("link", { name: ARIF_TASK })).toBeVisible();
  });

  test("the admin chooses the first day of the week (default Saturday)", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/calendar");
    await expect(page.getByRole("grid").locator("xpath=preceding-sibling::div[1]/div").first()).toHaveText("Sat");
    await page.goto("/t/default/admin/settings");
    await page.getByLabel("Week starts on").selectOption("1");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status")).toContainText(/saved/i);
    await page.goto("/t/default/calendar");
    await expect(page.getByRole("grid").locator("xpath=preceding-sibling::div[1]/div").first()).toHaveText("Mon");
  });

  test("the .ics feed is valid, permission-filtered, and dies when regenerated or revoked", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.goto("/t/default/calendar");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const url = await page.getByLabel(/Your calendar link/).inputValue();
    expect(url).toMatch(new RegExp(`^${WORKER_ORIGIN}/api/calendar/[\\w-]{40,}\\.ics$`));
    const [row] = await dbQuery("select calendar_token_hash from tenant_memberships where tenant_id = 'tenant-default' and user_id = ?", [userId("arif")]);
    expect(String(row.calendar_token_hash)).not.toContain(url.split("/").pop()!.replace(".ics", "")); // only the hash is stored

    await page.context().clearCookies(); // calendar apps don't log in
    const res = await page.request.get(url);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("text/calendar");
    const ics = await res.text();
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75); // folded
    const unfolded = ics.replace(/\r\n /g, "");
    const taskId = await getId("tasks", "title", ARIF_TASK);
    expect(unfolded).toContain(`UID:task-${taskId}@localhost`);
    expect(unfolded).toMatch(/DTSTART;VALUE=DATE:\d{8}/);
    expect(unfolded).toContain("SUMMARY:International Conference on Computer and Information Technology (ICCIT) deadline");
    expect(unfolded).not.toContain(SADIA_TASK.replace(",", "\\,")); // another lab's task
    expect(unfolded).not.toContain("Dataset collection"); // another lab's milestone
    // Same UID on the next fetch (calendar apps update instead of duplicating)
    expect((await (await page.request.get(url)).text()).replace(/\r\n /g, "")).toContain(`UID:task-${taskId}@localhost`);

    // Permissions are checked at fetch time: if arif leaves the lab, its items disappear
    await dbQuery("delete from group_members where user_id = ?", [userId("arif")]);
    expect((await (await page.request.get(url)).text()).replace(/\r\n /g, "")).not.toContain(`UID:task-${taskId}`);

    // A new link kills the old one; turning it off kills the new one
    await login(page, "arif@lab.test");
    await page.goto("/t/default/calendar");
    await page.getByRole("button", { name: "Make a new link" }).click();
    const newUrl = await page.getByLabel(/Your calendar link/).inputValue();
    expect(newUrl).not.toBe(url);
    expect((await page.request.get(url)).status()).toBe(404);
    expect((await page.request.get(newUrl)).status()).toBe(200);
    await page.getByRole("button", { name: "Turn off the link" }).click();
    await expect(page.getByRole("status")).toContainText("Calendar link turned off");
    expect((await page.request.get(newUrl)).status()).toBe(404);
    expect((await page.request.get("/api/calendar/not-a-real-token-at-all-1234.ics")).status()).toBe(404);
  });

  test("escaping and folding follow RFC 5545", async ({ page }) => {
    // A task title with a comma, semicolon and backslash, long enough to fold
    const title = "Check results; compare A, B and C \\ then write a long summary of everything for the paper";
    await dbQuery("update tasks set title = ? where title = ?", [title, ARIF_TASK]);
    await login(page, "arif@lab.test");
    await page.goto("/t/default/calendar");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const url = await page.getByLabel(/Your calendar link/).inputValue();
    const ics = await (await page.request.get(url)).text();
    expect(ics.replace(/\r\n /g, "")).toContain("SUMMARY:Check results\\; compare A\\, B and C \\\\ then write a long summary of everything for the paper");
  });
});
