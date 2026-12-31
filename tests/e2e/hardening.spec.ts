// =============================================================
// Security fixes 13-22 in security-review.md. Every test here failed
// on the old code. (Issue 12 is tested in account-security.spec.ts.)
// Each test starts from freshly seeded data.
// =============================================================

import type { Browser, Page } from "@playwright/test";
import {
  PASSWORD,
  dbQuery,
  expect,
  getGroupId,
  getId,
  lastEmail,
  linkIn,
  login,
  resetDb,
  switchUser,
  test,
  unique,
  userId,
  watchForErrors,
} from "./helpers";

test.beforeEach(() => resetDb());

const NEW_PASSWORD = "BrandNewSecret42";
const FEDIOT = "FedIoT-IDS: Federated Intrusion Detection for Smart Homes"; // arif, tanvir and kamal are authors
const REVISION = "Lightweight Anomaly Detection for Low-Power IoT Gateways"; // tanvir's, in revision, approved
const IOT_PROJECT = "IoT Intrusion Detection with Federated Learning";
const REVIEW_TASK = "Preprocess CIC-IoT-2023 dataset"; // arif's, in review

const toast = (page: Page, kind: "success" | "error") => page.locator(`[data-toast="${kind}"]`);

// A second browser ("another device"), logged out
async function otherDevice(browser: Browser, errors: string[]) {
  const context = await browser.newContext({ baseURL: "http://localhost:3100" });
  await watchForErrors(context, errors);
  return { context, page: await context.newPage() };
}

async function submitPasswordChange(page: Page, current: string) {
  await page.getByLabel("Current password", { exact: true }).first().fill(current);
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/account"));
  await page.getByRole("button", { name: "Change password" }).click();
  await answered;
  // React empties the form after the answer: typing too early would be wiped
  await expect(page.getByRole("button", { name: "Changing..." })).toHaveCount(0);
}

async function adminResetsMim(page: Page) {
  await login(page, "admin@lab.test");
  await page.goto("/admin/users");
  page.on("dialog", (d) => d.accept());
  await page.getByRole("row", { name: "Mim Akter" }).getByRole("button", { name: "Reset password" }).click();
  return (await page.getByTestId("temp-password").innerText()).trim();
}

async function register(page: Page, email: string, name = "New Person") {
  await page.goto("/register");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("longpass123");
  await page.getByLabel("Confirm password").fill("longpass123");
  await page.getByRole("button", { name: "Create account" }).click();
}

// ---------------------------------------------------------------- 13
test.describe("login lockout under parallel requests", () => {
  test("40 parallel wrong logins: at most 5 passwords are checked, the same for real and unknown emails", async ({ page }) => {
    // Send one real login, then replay that exact request 40 times at once
    await page.goto("/login");
    await page.getByLabel("Email").fill("mim@lab.test");
    await page.getByLabel("Password").fill("wrong-password-1");
    const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/login"));
    await page.getByRole("button", { name: "Log in" }).click();
    const original = await sent;
    await expect(page.locator("form [role=alert]")).toHaveText("Invalid email or password.");
    const headers = await original.allHeaders();
    const body = original.postDataBuffer()!.toString();
    expect(body).toContain("mim@lab.test");

    const tallies = [];
    for (const [email, ip] of [["sadia@lab.test", "203.0.113.10"], ["nobody-here@lab.test", "203.0.113.11"]]) {
      const answers = await Promise.all(
        Array.from({ length: 40 }, async () => {
          const res = await page.request.post("/login", {
            headers: { "next-action": headers["next-action"], "content-type": headers["content-type"], accept: "text/x-component", "x-forwarded-for": ip },
            data: Buffer.from(body.replaceAll("mim@lab.test", email)),
          });
          return (await res.text()).match(/Invalid email or password\.|Too many attempts\. Try again in \d+ minutes?\./)?.[0] ?? "something else";
        }),
      );
      const checked = await dbQuery("select id from security_events where type = 'login_failed' and email = ?", [email]);
      expect(checked.length, `passwords checked for ${email}`).toBeLessThanOrEqual(5);
      const tally: Record<string, number> = {};
      for (const a of answers) tally[a] = (tally[a] ?? 0) + 1;
      tallies.push(tally);
    }
    const expected = { "Invalid email or password.": 5, "Too many attempts. Try again in 15 minutes.": 35 };
    expect(tallies).toEqual([expected, expected]);
  });

  test("a right password leaves no failed attempt behind", async ({ page }) => {
    for (let i = 0; i < 4; i++) {
      await page.goto("/login");
      await page.getByLabel("Email").fill("arif@lab.test");
      await page.getByLabel("Password").fill(`wrong-password-${i}`);
      await page.getByRole("button", { name: "Log in" }).click();
      await expect(page.locator("form [role=alert]")).toHaveText("Invalid email or password.");
    }
    await login(page, "arif@lab.test"); // the 5th try is still allowed
    expect(await dbQuery("select id from login_attempts where email = 'arif@lab.test'")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- 14
test.describe("changing a password is limited, logged and announced", () => {
  test("wrong current passwords are logged, and refused after 10 tries", async ({ page }) => {
    await login(page, "mim@lab.test");
    await page.goto("/account");
    for (let i = 0; i < 10; i++) await submitPasswordChange(page, `wrong-password-${i}`);
    // Now even the right one is refused
    await submitPasswordChange(page, PASSWORD);
    await expect(page.getByText(/too many password change attempts/).first()).toBeVisible();
    const failed = await dbQuery("select user_id from security_events where type = 'password_change_failed'");
    expect(failed).toHaveLength(10);
    expect(failed[0].user_id).toBe(userId("mim"));
    expect(await dbQuery("select id from security_events where type = 'password_changed'")).toHaveLength(0);
  });

  test("a successful change is logged and emailed", async ({ page }) => {
    await login(page, "mim@lab.test");
    await page.goto("/account");
    await submitPasswordChange(page, PASSWORD);
    await expect(page.getByText("Password changed.").first()).toBeVisible();
    const mail = await lastEmail("mim@lab.test", /Your password was changed/);
    expect(mail.text).not.toContain(NEW_PASSWORD);
    const logged = await dbQuery("select user_id, detail from security_events where type = 'password_changed'");
    expect(logged).toHaveLength(1);
    expect(logged[0].user_id).toBe(userId("mim"));

    // The admin's security log can show the new event types
    await switchUser(page, "admin@lab.test");
    await page.goto("/admin/security?type=password_changed");
    await expect(page.getByRole("main").getByText("mim@lab.test").first()).toBeVisible();
  });

  test("an admin reset is emailed, without the password", async ({ page }) => {
    const temp = await adminResetsMim(page);
    const mail = await lastEmail("mim@lab.test", /An admin reset your password/);
    expect(mail.text).not.toContain(temp);
    const all = await dbQuery("select text, html from email_outbox");
    expect(JSON.stringify(all)).not.toContain(temp);
  });
});

// ---------------------------------------------------------------- 15
test.describe("verification links need the right login", () => {
  const verifiedAt = async (email: string) => (await dbQuery("select email_verified_at from users where email = ?", [email]))[0].email_verified_at;

  test("logged out or logged in as someone else: refused; as the same account: works", async ({ page, browser, browserErrors }) => {
    const email = `${unique("owner")}@example.org`;
    await register(page, email);
    await expect(page).toHaveURL(/\/verify-email$/);
    const link = linkIn((await lastEmail(email, /Confirm your email/)).text, "/verify-email/");
    const confirm = (p: Page) => p.getByRole("button", { name: "Confirm my email" });

    // The page is open with its button, but the login is gone when it's clicked:
    // the SERVER must refuse
    await page.goto(link);
    await expect(confirm(page)).toBeVisible();
    await page.context().clearCookies();
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/verify-email/"));
    await confirm(page).click();
    await answered;
    expect(await verifiedAt(email), "a logged-out click must not verify").toBeNull();

    // Logged in as another account
    const other = await otherDevice(browser, browserErrors);
    await login(other.page, "arif@lab.test");
    await other.page.goto(link);
    await expect(other.page.getByText("This link is for a different account")).toBeVisible();
    await expect(confirm(other.page)).toHaveCount(0);
    await other.context.close();

    // Logged out: asked to log in, then brought back to the link
    await page.goto(link);
    await expect(confirm(page)).toHaveCount(0);
    await page.getByRole("link", { name: "Log in to continue" }).click();
    await expect(page.getByRole("heading", { name: "Log in to your account" })).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("longpass123");
    await page.getByRole("button", { name: "Log in" }).click();
    await confirm(page).click();
    await expect(page).toHaveURL(/\/dashboard\?verified=1$/);
    expect(await verifiedAt(email)).not.toBeNull();
  });
});

// ---------------------------------------------------------------- 16
test.describe("starting two-step setup needs the password", () => {
  test("no key without the right password, and tries are limited", async ({ page }) => {
    const secret = async () => (await dbQuery("select totp_secret from users where id = ?", [userId("kamal")]))[0].totp_secret;
    await login(page, "kamal@lab.test");
    await page.goto("/account/two-step");
    const start = async (password: string | null) => {
      const field = page.getByLabel("Current password");
      if (password !== null) await field.fill(password);
      // Send an empty password too, as a tampered page could
      else await page.evaluate(() => document.querySelectorAll("input").forEach((i) => i.removeAttribute("required")));
      const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/account/two-step"));
      await page.getByRole("button", { name: "Set up two-step login" }).click();
      await answered;
      // React empties the form after the answer: typing too early would be wiped
      await expect(page.getByRole("button", { name: "Starting..." })).toHaveCount(0);
    };

    await start(null);
    expect(await secret(), "no password: nothing may start").toBeNull();
    await start("wrong-password-1");
    await expect(page.getByText("That isn't your current password")).toBeVisible();
    expect(await secret()).toBeNull();
    await expect(page.getByTestId("totp-key")).toHaveCount(0);

    await start(PASSWORD);
    await expect(page.getByTestId("totp-key")).toBeVisible();
    // Whoever opens the page later (with only the login cookie) can't see the key
    await page.reload();
    await expect(page.getByTestId("totp-key")).toHaveCount(0);

    for (let i = 0; i < 9; i++) await start(`wrong-password-${i}`);
    await expect(page.getByText(/too many two-step setup starts/)).toBeVisible();
    await start(PASSWORD);
    await expect(page.getByTestId("totp-key")).toHaveCount(0);
  });
});

// ---------------------------------------------------------------- 17
test.describe("a password change turns off the calendar link", () => {
  // Mim makes a calendar link; returns its address
  async function makeFeed(page: Page) {
    await login(page, "mim@lab.test");
    await page.goto("/account");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const url = new URL(await page.getByLabel(/Your calendar link/).inputValue()).pathname;
    expect((await page.request.get(url)).status()).toBe(200);
    return url;
  }

  test("changing it on the account page", async ({ page }) => {
    const url = await makeFeed(page);
    await submitPasswordChange(page, PASSWORD);
    await expect(page.getByText("Password changed.").first()).toBeVisible();
    expect((await page.request.get(url)).status()).toBe(404);
  });

  test("resetting a forgotten password", async ({ page }) => {
    const url = await makeFeed(page);
    await page.context().clearCookies();
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill("mim@lab.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await page.goto(linkIn((await lastEmail("mim@lab.test", /Reset your password/)).text, "/reset-password/"));
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    expect((await page.request.get(url)).status()).toBe(404);
  });

  test("an admin reset", async ({ page, browser, browserErrors }) => {
    const url = await makeFeed(page);
    const admin = await otherDevice(browser, browserErrors);
    await adminResetsMim(admin.page);
    await admin.context.close();
    expect((await page.request.get(url)).status()).toBe(404);
  });
});

// ---------------------------------------------------------------- 18
test.describe("demoted supervisors", () => {
  test("a supervisor with groups can't become a researcher; the groups are named", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/admin/users");
    const row = page.getByRole("row", { name: "Dr. Kamal Hossain" });
    const roleOf = async () => (await dbQuery("select role from users where id = ?", [userId("kamal")]))[0].role;
    const save = async () => {
      await row.getByLabel("Role for Dr. Kamal Hossain").selectOption("researcher");
      const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/admin/users"));
      await row.getByRole("button", { name: "Save" }).click();
      await answered;
    };
    await save();
    expect(await roleOf()).toBe("supervisor");
    await expect(toast(page, "error")).toContainText("Network Security Lab");

    // Once someone else leads the group, it works
    await dbQuery("update research_groups set supervisor_id = ?", [userId("nusrat")]);
    await save();
    await expect(toast(page, "success")).toBeVisible();
    expect(await roleOf()).toBe("researcher");
  });

  // An account demoted before the rule above existed (or by hand in the database)
  test("being named as a group's supervisor means nothing without the supervisor role", async ({ page }) => {
    const groupId = await getGroupId("Network Security Lab");
    await login(page, "kamal@lab.test");
    await page.goto("/account");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const feed = new URL(await page.getByLabel(/Your calendar link/).inputValue()).pathname;
    expect(await (await page.request.get(feed)).text()).toContain("Baseline experiments");

    await dbQuery("update users set role = 'researcher', digest_frequency = 'daily' where id = ?", [userId("kamal")]);

    // Still a member of the group: may look, but not manage
    await page.goto(`/groups/${groupId}`);
    await expect(page.getByRole("heading", { level: 1, name: "Network Security Lab" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Send invite" })).toHaveCount(0);
    await page.goto(`/groups/${groupId}/report`);
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto(`/submissions/${await getId("submissions", "title", FEDIOT)}`);
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

    // Not a member any more: no access at all
    await dbQuery("delete from group_members where user_id = ?", [userId("kamal")]);
    const taskId = await getId("tasks", "title", REVIEW_TASK);
    for (const path of [
      `/groups/${groupId}`,
      `/groups/${groupId}/library`,
      `/projects/${await getId("projects", "title", IOT_PROJECT)}`,
      `/submissions/${await getId("submissions", "title", FEDIOT)}`,
      `/tasks/${taskId}`,
    ]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/forbidden$/);
    }
    await page.goto("/groups");
    await expect(page.getByRole("heading", { name: "Research groups" })).toBeVisible();
    await expect(page.getByText("Network Security Lab")).toHaveCount(0);
    expect(await (await page.request.get("/api/search?q=iot")).json()).toEqual({ results: [] });
    const live = await (await page.request.get(`/api/live?scopes=group:${groupId},task:${taskId}`)).text();
    expect(live).not.toContain(taskId);
    expect(live).not.toContain(groupId);
    expect(await (await page.request.get(feed)).text()).not.toContain("Baseline experiments");
    await page.request.get("/api/cron/digest", { headers: { Authorization: "Bearer test-cron-secret" } });
    const digest = await lastEmail("kamal@lab.test", /daily summary/);
    expect(digest.text).not.toContain("waiting for your review");
    expect(digest.text).not.toContain("waiting for your approval");
  });
});

// ---------------------------------------------------------------- 19
test.describe("papers in revision", () => {
  const paper = async () => (await dbQuery("select status, venue_id, approved_by_id from submissions where title = ?", [REVISION]))[0];

  test("the venue can't be changed", async ({ page }) => {
    const before = await paper();
    await login(page, "tanvir@lab.test");
    await page.goto(`/submissions/${await getId("submissions", "title", REVISION)}`);
    await page.getByText("Edit details").click();
    const venue = page.getByLabel("Venue");
    // Tamper with the page: switch the field on and choose another venue
    const wasDisabled = await venue.isDisabled();
    await venue.evaluate((el) => el.removeAttribute("disabled"));
    await venue.selectOption({ label: "Computers & Security" });
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/submissions/"));
    await page.getByRole("button", { name: "Save details" }).click();
    await answered;
    expect(await paper()).toEqual(before);
    await expect(page.getByText("The venue can't be changed while the paper is in revision")).toBeVisible();
    expect(wasDisabled).toBe(true);

    // Other details can still be saved, and the venue and approval stay
    await page.reload();
    await page.getByText("Edit details").click();
    await page.getByLabel("Abstract").fill("A better abstract.");
    await page.getByRole("button", { name: "Save details" }).click();
    await expect(toast(page, "success")).toContainText("Saved");
    expect(await paper()).toEqual(before);
  });

  test("resubmitting needs an approval; the supervisor can still give one", async ({ page }) => {
    const id = await getId("submissions", "title", REVISION);
    await login(page, "tanvir@lab.test");
    await page.goto(`/submissions/${id}`);
    await expect(page.getByRole("button", { name: "Resubmit" })).toBeVisible();
    // The approval disappears while the page is open
    await dbQuery("update submissions set approved_by_id = null, approved_at = null where id = ?", [id]);
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/submissions/"));
    await page.getByRole("button", { name: "Resubmit" }).click();
    await answered;
    expect((await paper()).status).toBe("revision");
    await page.reload();
    await expect(page.getByRole("button", { name: "Resubmit" })).toHaveCount(0);
    await expect(page.getByText("The supervisor must approve it first.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0); // authors can't

    // Not a dead end: the supervisor approves, then it can be resubmitted
    await switchUser(page, "kamal@lab.test");
    await page.goto(`/submissions/${id}`);
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.poll(async () => (await paper()).approved_by_id).toBe(userId("kamal"));
    expect((await paper()).status).toBe("revision");
    await page.reload();
    await page.getByRole("button", { name: "Resubmit" }).click();
    await expect.poll(async () => (await paper()).status).toBe("under_review");
  });
});

// ---------------------------------------------------------------- 20
test.describe("group notifications", () => {
  test("only people who can still view the group are told", async ({ page }) => {
    // Arif (an author) left the group; Tanvir (also an author) is still in it
    await dbQuery("delete from group_members where user_id = ?", [userId("arif")]);
    const told = async () =>
      (await dbQuery("select user_id from notifications where message like '%on \"FedIoT-IDS%' order by user_id")).map((r) => r.user_id);

    await login(page, "kamal@lab.test");
    await page.goto(`/submissions/${await getId("submissions", "title", FEDIOT)}`);
    await page.getByLabel("Add a comment").fill("Secret plans for the next version");
    await page.getByRole("button", { name: "Post comment" }).click();
    await expect(page.getByText("Secret plans for the next version")).toBeVisible();
    expect(await told()).toEqual([userId("tanvir")]);

    // A status change
    await page.getByRole("button", { name: "Request changes" }).click();
    await page.getByLabel("What should change?").fill("Please fix section 2");
    await page.getByRole("button", { name: "Confirm: Request changes" }).click();
    await expect.poll(async () => (await dbQuery("select status from submissions where title = ?", [FEDIOT]))[0].status).toBe("drafting");
    expect(await told()).toEqual([userId("tanvir"), userId("tanvir")]);
  });

  test("a demoted supervisor who isn't a member hears nothing", async ({ page }) => {
    await dbQuery("update users set role = 'researcher' where id = ?", [userId("kamal")]);
    await dbQuery("delete from group_members where user_id = ?", [userId("kamal")]);
    await dbQuery("delete from notifications");
    await login(page, "sadia@lab.test"); // has an invite to Network Security Lab
    await page.goto("/groups");
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page, "success")).toBeVisible();
    expect(await dbQuery("select id from notifications where message like '%joined%'")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- 21
test.describe("names can't carry links", () => {
  const BAD = ["Win at https://evil.example", "Go www.evil.example", "ftp://x", "Prize evil.com/win", "Visit evil.com"];

  // <input> drops line breaks, so swap it for a <textarea> as a tampered page could
  async function fillTwoLines(page: Page) {
    await page.locator('input[name="name"]').evaluate((el) => {
      const area = document.createElement("textarea");
      area.name = "name";
      area.value = "Two\nLines";
      el.removeAttribute("name");
      el.after(area);
    });
  }

  test("at sign-up", async ({ page }) => {
    const email = `${unique("named")}@example.org`;
    for (const name of BAD) {
      await register(page, email, name);
      await expect(page.getByText("Names can't contain links")).toBeVisible();
    }
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Two Lines");
    await fillTwoLines(page);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("longpass123");
    await page.getByLabel("Confirm password").fill("longpass123");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Names can't contain line breaks")).toBeVisible();
    expect(await dbQuery("select id from users where email = ?", [email])).toHaveLength(0);
  });

  test("on the account page; ordinary names with dots still work", async ({ page }) => {
    await login(page, "mim@lab.test");
    await page.goto("/account");
    for (const name of BAD) {
      await page.getByLabel("Full name").fill(name);
      await page.getByRole("button", { name: "Save profile" }).click();
      await expect(page.getByText("Names can't contain links")).toBeVisible();
      await page.reload();
    }
    await fillTwoLines(page);
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Names can't contain line breaks")).toBeVisible();
    for (const name of ["Dr.Mim Akter", "Md. J.R. O'Neil-Khan", "মিম আক্তার"]) {
      await page.reload();
      await page.getByLabel("Full name").fill(name);
      await page.getByRole("button", { name: "Save profile" }).click();
      await expect.poll(async () => (await dbQuery("select name from users where id = ?", [userId("mim")]))[0].name).toBe(name);
    }
  });

  test("the verification email doesn't repeat the name", async ({ page }) => {
    const email = `${unique("noname")}@example.org`;
    await register(page, email, "Claim Your Prize");
    await expect(page).toHaveURL(/\/verify-email$/);
    await lastEmail(email, /Confirm your email/);
    const [mail] = await dbQuery("select subject, text, html from email_outbox where \"to\" = ?", [email]);
    expect(JSON.stringify(mail)).not.toContain("Claim Your Prize");
  });
});

// ---------------------------------------------------------------- 22
test.describe("change-email links need the right login", () => {
  const button = (p: Page) => p.getByRole("button", { name: "Use this email" });
  const mimsEmail = async () => (await dbQuery("select email from users where id = ?", [userId("mim")]))[0].email;

  // Mim's account asks to use someone else's address; returns the emailed link
  async function requestChange(page: Page) {
    const newEmail = `${unique("victim")}@example.org`;
    await login(page, "mim@lab.test");
    await page.goto("/account");
    await page.getByLabel("New email").fill(newEmail);
    await page.locator("#email-current-password").fill(PASSWORD);
    await page.getByRole("button", { name: "Send confirmation link" }).click();
    const mail = await lastEmail(newEmail, /Confirm your new email/);
    return { newEmail, mail, link: linkIn(mail.text, "/verify-email/") };
  }

  // Click the button on a page that is already open, and wait for the answer
  async function clickOpenPage(page: Page) {
    const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/verify-email/"));
    await button(page).click();
    await answered;
  }

  test("logged out: refused by the server and the page", async ({ page }) => {
    const { link } = await requestChange(page);
    await page.goto(link);
    await expect(button(page)).toBeVisible();
    // The login is gone when the button is clicked
    await page.context().clearCookies();
    await clickOpenPage(page);
    expect(await mimsEmail(), "a logged-out click must not change the email").toBe("mim@lab.test");
    await expect(page.getByText("Log in to the account this link was sent for")).toBeVisible();

    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Log in first" })).toBeVisible();
    await expect(button(page)).toHaveCount(0);
  });

  test("a different account: refused by the server and the page", async ({ page }) => {
    const { link } = await requestChange(page);
    await page.goto(link);
    await expect(button(page)).toBeVisible();
    await switchUser(page, "arif@lab.test");
    await clickOpenPage(page);
    expect(await mimsEmail(), "another account must not confirm it").toBe("mim@lab.test");
    expect((await dbQuery("select email from users where id = ?", [userId("arif")]))[0].email).toBe("arif@lab.test");
    await expect(page.getByText("Log in to the account this link was sent for")).toBeVisible();

    await page.goto(link);
    await expect(page.getByText("This link is for a different account")).toBeVisible();
    await expect(button(page)).toHaveCount(0);
  });

  test("the same account: works, also after logging in from the link", async ({ page }) => {
    const { link, newEmail } = await requestChange(page);
    await page.context().clearCookies(); // e.g. the link is opened on a phone
    await page.goto(link);
    await page.getByRole("link", { name: "Log in to continue" }).click();
    await expect(page.getByRole("heading", { name: "Log in to your account" })).toBeVisible();
    await page.getByLabel("Email").fill("mim@lab.test");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await button(page).click();
    await expect(page).toHaveURL(/\/account\?email-changed=1$/);
    expect(await mimsEmail()).toBe(newEmail);
  });

  test("the email says someone asked, and to ignore it if it wasn't you", async ({ page }) => {
    const { mail } = await requestChange(page);
    expect(mail.text).toContain("Someone asked to use this email address for their ResearchHub account");
    expect(mail.text).toContain("If this wasn't you, ignore this email");
  });
});
