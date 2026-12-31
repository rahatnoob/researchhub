// =============================================================
// Production readiness and security
// Every test starts from freshly seeded data (the seed also clears
// login attempts, rate-limit counters and the security log).
// =============================================================

import { execSync } from "node:child_process";
import type { Browser, Page } from "@playwright/test";
import { demoLoginsEnabled } from "../../src/lib/demo";
import { PASSWORD, WORKER_HOST, WORKER_ORIGIN, dbQuery, expect, getId, login, resetDb, switchUser, test, userId, watchForErrors } from "./helpers";

test.beforeEach(async () => {
  await resetDb();
});

// Fill in the login form with any password, without expecting success
async function tryLogin(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

// The login form's error box (Next.js also has an empty role="alert" announcer)
function loginError(page: Page) {
  return page.locator("form [role=alert]");
}

// A second, separate browser ("another device"), logged in as `email` (or not logged in)
async function otherDevice(browser: Browser, email: string | null, errors: string[]) {
  const context = await browser.newContext({ baseURL: WORKER_ORIGIN });
  await watchForErrors(context, errors);
  const page = await context.newPage();
  if (email) await login(page, email);
  return { context, page };
}

test.describe("demo logins", () => {
  test("the flag is off unless it is exactly \"true\"", () => {
    expect(demoLoginsEnabled(undefined)).toBe(false);
    expect(demoLoginsEnabled("")).toBe(false);
    expect(demoLoginsEnabled("false")).toBe(false);
    expect(demoLoginsEnabled("TRUE")).toBe(false);
    expect(demoLoginsEnabled("1")).toBe(false);
    expect(demoLoginsEnabled("true")).toBe(true);
  });

  test("with the flag on (as in the test server), the buttons show", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByText("Demo accounts")).toBeVisible();
    await expect(page.getByRole("button", { name: "Researcher" })).toBeVisible();
  });
});

test.describe("login lockout", () => {
  test("5 wrong passwords lock the account, with the same message for real and unknown emails", async ({ page }) => {
    for (const email of ["sadia@lab.test", "nobody-here@lab.test"]) {
      for (let i = 0; i < 5; i++) {
        await tryLogin(page, email, `wrong-password-${i}`);
        await expect(loginError(page)).toHaveText("Invalid email or password.");
      }
      // The 6th try is refused, even with the RIGHT password
      await tryLogin(page, email, PASSWORD);
      await expect(loginError(page)).toHaveText("Too many attempts. Try again in 15 minutes.");
      await expect(page).toHaveURL(/\/login/);
    }
    // Other accounts are unaffected
    await login(page, "arif@lab.test");
  });

  // Security review fix: the lock is per email AND address, plus a cap per address.
  // The test server isn't behind Vercel, so it believes the x-forwarded-for header we send.
  test("failures from another address don't lock the real person out", async ({ page }) => {
    await page.setExtraHTTPHeaders({ "x-forwarded-for": "203.0.113.5" }); // the attacker
    for (let i = 0; i < 5; i++) await tryLogin(page, "sadia@lab.test", `wrong-password-${i}`);
    await tryLogin(page, "sadia@lab.test", PASSWORD);
    await expect(loginError(page)).toHaveText("Too many attempts. Try again in 15 minutes.");

    await page.setExtraHTTPHeaders({}); // sadia, on her own computer
    await login(page, "sadia@lab.test");
  });

  test("30 failures from one address lock that address for every email", async ({ page }) => {
    const ip = "203.0.113.9";
    // 29 earlier failures, each for a different email (so no single email is locked)
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < 29; i++) {
      await dbQuery("insert into login_attempts (id, email, ip, created_at) values (?, ?, ?, ?)", [`spray-${i}`, `guess${i}@lab.test`, ip, now]);
    }
    await page.setExtraHTTPHeaders({ "x-forwarded-for": ip });
    await tryLogin(page, "guess-last@lab.test", "wrong-password1"); // the 30th
    await expect(loginError(page)).toHaveText("Invalid email or password.");
    // Now even a correct password from that address is refused
    await tryLogin(page, "arif@lab.test", PASSWORD);
    await expect(loginError(page)).toHaveText("Too many attempts. Try again in 15 minutes.");

    // Other addresses are unaffected
    await page.setExtraHTTPHeaders({});
    await login(page, "arif@lab.test");
  });

  test("a successful login clears earlier failures", async ({ page }) => {
    for (let i = 0; i < 4; i++) await tryLogin(page, "sadia@lab.test", "wrong-password1");
    await login(page, "sadia@lab.test");
    expect(await dbQuery("select count(*) as n from login_attempts where email = ?", ["sadia@lab.test"])).toEqual([
      expect.objectContaining({ n: 0 }),
    ]);
  });
});

test.describe("disabling accounts", () => {
  test("a disabled user is logged out at once and can't log back in; enabling restores access", async ({ page, browser, browserErrors }) => {
    const tanvir = await otherDevice(browser, "tanvir@lab.test", browserErrors);

    await login(page, "admin@lab.test");
    await page.goto("/platform/users");
    page.on("dialog", (d) => d.accept());
    const row = page.getByRole("row", { name: /Tanvir Ahmed/ });
    await row.getByRole("button", { name: "Disable" }).click();
    await expect(row.getByText("Disabled", { exact: true })).toBeVisible();

    // Tanvir's open session ends on his very next request
    await tanvir.page.goto("/t/default/projects");
    await expect(tanvir.page).toHaveURL(/\/login/);
    await tryLogin(tanvir.page, "tanvir@lab.test", PASSWORD);
    await expect(loginError(tanvir.page)).toHaveText("This account has been disabled. Please contact your lab admin.");

    await row.getByRole("button", { name: "Enable" }).click();
    await expect(row.getByText("Disabled", { exact: true })).toHaveCount(0);
    await login(tanvir.page, "tanvir@lab.test");
    await tanvir.context.close();
  });

  test("admins can't disable themselves, and a researcher's forced disable is refused", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/platform/users");
    await expect(page.getByRole("row", { name: /Lab Admin/ }).getByRole("button", { name: "Disable" })).toHaveCount(0);

    // arif submits the admin's Disable form for mim: the server says no
    await switchUser(page, "arif@lab.test");
    page.on("dialog", (d) => d.accept());
    await page.getByRole("row", { name: /Mim Akter/ }).getByRole("button", { name: "Disable" }).click();
    await expect(page).toHaveURL(/\/forbidden$/);
    expect(await dbQuery("select disabled from users where id = ?", [userId("mim")])).toEqual([{ disabled: 0 }]);
    // ...and the refusal is in the security log
    expect(await dbQuery("select user_id from security_events where type = 'permission_denied'")).toEqual([
      { user_id: userId("arif") },
    ]);
  });
});

test.describe("my account", () => {
  test("changing the password needs the right current password", async ({ page }) => {
    await login(page, "arif@lab.test");
    await page.getByRole("link", { name: /My account/ }).first().click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page).toHaveTitle("My account · ResearchHub");

    await page.getByLabel("Current password").first().fill("not-my-password1");
    await page.getByLabel("New password", { exact: true }).fill("brand-new-pass42");
    await page.getByLabel("Confirm new password").fill("brand-new-pass42");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("That isn't your current password")).toBeVisible();

    // Too short / no number
    await page.getByLabel("Current password").first().fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("short");
    await page.getByLabel("Confirm new password").fill("short");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password must be at least 10 characters")).toBeVisible();

    await page.getByLabel("Current password").first().fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("brand-new-pass42");
    await page.getByLabel("Confirm new password").fill("brand-new-pass42");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password changed. Other devices have been logged out.")).toBeVisible();

    // This browser stays logged in; the new password works and the old one doesn't
    await page.goto("/t/default/dashboard");
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await tryLogin(page, "arif@lab.test", PASSWORD);
    await expect(loginError(page)).toHaveText("Invalid email or password.");
    await tryLogin(page, "arif@lab.test", "brand-new-pass42");
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);
  });

  test("editing the profile updates the sidebar", async ({ page }) => {
    await login(page, "sadia@lab.test");
    await page.goto("/account");
    await page.getByLabel("Full name").fill("Sadia Islam Rimi");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved")).toBeVisible();
    await page.goto("/t/default/dashboard");
    await expect(page.getByRole("link", { name: "My account (Sadia Islam Rimi)" }).first()).toBeAttached();
  });

  test("\"Log out of all devices\" ends the session in another browser", async ({ page, browser, browserErrors }) => {
    const laptop = await otherDevice(browser, "kamal@lab.test", browserErrors);
    await login(page, "kamal@lab.test");
    await page.goto("/account");
    await page.getByRole("button", { name: "Log out of all devices" }).click();
    await expect(page.getByText("All other devices have been logged out.")).toBeVisible();

    await laptop.page.goto("/t/default/projects");
    await expect(laptop.page).toHaveURL(/\/login/);
    // ...while this browser is still logged in
    await page.goto("/t/default/projects");
    await expect(page).toHaveURL(/\/t\/default\/projects$/);
    await laptop.context.close();
  });
});

test.describe("platform admin password reset", () => {
  test("the temporary password is shown once and forces a password change", async ({ page, browser, browserErrors }) => {
    await login(page, "admin@lab.test");
    await page.goto("/platform/users");
    page.on("dialog", (d) => d.accept());
    await page.getByRole("row", { name: /Mim Akter/ }).getByRole("button", { name: "Reset password" }).click();
    const temp = (await page.getByTestId("temp-password").textContent())!.trim();
    expect(temp).toMatch(/^[A-Za-z0-9-]{18,}$/);
    // Shown once: a reload doesn't show it again
    await page.reload();
    await expect(page.getByTestId("temp-password")).toHaveCount(0);
    await expect(page.getByRole("row", { name: /Mim Akter/ }).getByText("Must change password")).toBeVisible();

    const mim = await otherDevice(browser, null, browserErrors); // a fresh browser for mim
    await tryLogin(mim.page, "mim@lab.test", PASSWORD);
    await expect(loginError(mim.page)).toHaveText("Invalid email or password."); // the old password is gone
    await tryLogin(mim.page, "mim@lab.test", temp);
    await expect(mim.page).toHaveURL(/\/account$/);
    await expect(mim.page.getByText("An admin reset your password")).toBeVisible();

    // Every other page sends her back to /account
    await mim.page.goto("/t/default/projects");
    await expect(mim.page).toHaveURL(/\/account$/);

    await mim.page.getByLabel("Current password").first().fill(temp);
    await mim.page.getByLabel("New password", { exact: true }).fill("mims-own-pass99");
    await mim.page.getByLabel("Confirm new password").fill("mims-own-pass99");
    await mim.page.getByRole("button", { name: "Change password" }).click();
    await expect(mim.page.getByText("Password changed.")).toBeVisible();
    await mim.page.goto("/t/default/projects");
    await expect(mim.page).toHaveURL(/\/t\/default\/projects$/);
    await mim.context.close();
  });
});

test.describe("rate limits", () => {
  test("posting too many comments is refused with a friendly message", async ({ page }) => {
    // The test server allows 6 comments per 10 minutes (RATE_LIMIT_COMMENT in playwright.config.ts)
    const taskId = await getId("tasks", "title", "Train centralised CNN baseline");
    await login(page, "arif@lab.test");
    await page.goto(`/t/default/tasks/${taskId}`);
    for (let i = 1; i <= 6; i++) {
      await page.getByLabel("Add a comment").fill(`Progress note ${i}`);
      await page.getByRole("button", { name: "Post comment" }).click();
      await expect(page.getByText(`Progress note ${i}`, { exact: true })).toBeVisible();
    }
    await page.getByLabel("Add a comment").fill("One too many");
    await page.getByRole("button", { name: "Post comment" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "You've made too many comments for now" })).toBeVisible();
    expect(await dbQuery("select count(*) as n from comments where body = 'One too many'")).toEqual([{ n: 0 }]);
    expect(await dbQuery("select count(*) as n from security_events where type = 'rate_limited'")).toEqual([{ n: 1 }]);
  });
});

test.describe("security headers", () => {
  test("pages get a nonce-based CSP and the other security headers", async ({ page }) => {
    const response = await page.goto("/login");
    const headers = response!.headers();
    const csp = headers["content-security-policy"];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).not.toContain("unsafe-eval"); // only in development
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["strict-transport-security"]).toBe("max-age=63072000; includeSubDomains");
    expect(headers["x-powered-by"]).toBeUndefined();

    // Next.js put the same nonce on its scripts, and it changes on every request
    const nonce = csp.match(/'nonce-([^']+)'/)![1];
    expect(await page.locator(`script[nonce]`).count()).toBeGreaterThan(0);
    const second = (await page.request.get("/login")).headers()["content-security-policy"];
    expect(second).not.toContain(nonce);
  });

  test("the main pages load with no CSP violations or console errors", async ({ page }) => {
    // The auto fixture in helpers.ts fails this test if the browser reports any
    await login(page, "kamal@lab.test");
    const projectId = await getId("projects", "title", "IoT Intrusion Detection with Federated Learning");
    for (const path of ["/t/default/dashboard", "/t/default/projects", `/t/default/projects/${projectId}`, "/t/default/tasks", "/t/default/submissions", "/t/default/venues", "/t/default/groups", "/account", "/t/default/notifications"]) {
      await page.goto(path);
      await expect(page.locator("main h1").first()).toBeVisible();
    }
  });

  test("file downloads are attachments with a sandbox CSP", async ({ page }) => {
    await login(page, "tanvir@lab.test");
    const [version] = await dbQuery("select id from manuscript_versions where file_name = 'lightweight-ad-v2.pdf'");
    const response = await page.request.get(`/api/t/default/files/${version.id}`);
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(headers["content-disposition"]).toMatch(/^attachment;/);
    expect(headers["content-security-policy"]).toBe("sandbox");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["content-type"]).toBe("application/pdf");
    // Refusals carry the same protective headers
    await switchUser(page, "mim@lab.test");
    const refused = await page.request.get(`/api/t/default/files/${version.id}`);
    expect(refused.status()).toBe(403);
    expect(refused.headers()["content-security-policy"]).toBe("sandbox");
  });

  test("an unknown page shows the friendly 404 page", async ({ page }) => {
    await login(page, "arif@lab.test");
    const response = await page.goto("/no-such-page");
    expect(response!.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "We couldn't find that page" })).toBeVisible();
    await expect(page).toHaveTitle("Page not found · ResearchHub");
  });

  test("a crafted ?next= can't send you to another site after login", async ({ page }) => {
    for (const next of ["//evil.example", "/\\evil.example", "https://evil.example"]) {
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await page.getByLabel("Email").fill("arif@lab.test");
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Log in" }).click();
      await expect(page).toHaveURL(`${WORKER_ORIGIN}/t/default/dashboard`);
      await page.getByRole("button", { name: "Log out" }).click();
      await expect(page).toHaveURL(/\/login$/);
    }
  });
});

test.describe("security log", () => {
  test("/platform/security lists a failed login, and is super-admin-only", async ({ page }) => {
    await tryLogin(page, "intruder@example.com", "guess-123456");
    await login(page, "admin@lab.test");
    await page.goto("/platform/security");
    await expect(page).toHaveTitle("Platform security log · ResearchHub");
    const row = page.getByRole("row").filter({ hasText: "intruder@example.com" });
    await expect(row).toContainText("Failed login");
    await expect(row).toContainText("Unknown email");

    // The type filter
    await page.getByRole("link", { name: "Role change" }).click();
    await expect(page).toHaveURL(/type=role_changed/);
    await expect(page.getByText("No security events of this type yet.")).toBeVisible();

    await switchUser(page, "kamal@lab.test");
    await page.goto("/platform/security");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/t/default/admin/security");
    await expect(page).toHaveURL(/\/forbidden$/);
  });

  test("role changes are logged", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/admin/users");
    const row = page.getByRole("row", { name: /Sadia Islam/ });
    await row.getByLabel("Role for Sadia Islam").selectOption("supervisor");
    await row.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => dbQuery("select detail from security_events where type = 'role_changed'")).toEqual([
      { detail: "Role in default changed from researcher to supervisor" },
    ]);
    await page.goto("/t/default/admin/security?type=role_changed");
    await expect(page.getByRole("row").filter({ hasText: "Role in default changed from researcher to supervisor" })).toBeVisible();
  });
});

test("the seed refuses a database URL that isn't a local file", () => {
  let output = "";
  try {
    execSync("npx tsx src/db/seed.ts", {
      env: { ...process.env, DATABASE_URL: "libsql://example-db.turso.io" },
      stdio: "pipe",
    });
  } catch (err) {
    output = String((err as { stderr?: Buffer }).stderr ?? "");
  }
  expect(output).toContain("Refusing to seed");
});

// ---------------- Security review fixes ----------------
test.describe("security review", () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test("a ?next= with hidden characters can't send you to another site", async ({ page }) => {
    for (const next of ["/\t/example.com", "/\n/example.com", "/\r/example.com/x", "/%09/example.com"]) {
      await page.context().clearCookies();
      await page.goto(`/login?next=${encodeURIComponent(next)}`);
      await page.getByLabel("Email").fill("arif@lab.test");
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Log in" }).click();
      await page.waitForURL((url) => url.pathname !== "/login");
      expect(new URL(page.url()).host, `next=${JSON.stringify(next)}`).toBe(WORKER_HOST);
    }
  });

  test("live updates and search refuse someone who must change their password", async ({ page }) => {
    await login(page, "mim@lab.test");
    expect((await page.request.get("/api/t/default/search?q=Bangla")).status()).toBe(200);
    // As after an admin reset (the session stays valid, but must_change_password is set)
    await dbQuery("update users set must_change_password = 1 where id = ?", [userId("mim")]);
    expect((await page.request.get("/api/t/default/search?q=Bangla")).status()).toBe(403);
    expect((await page.request.get("/api/t/default/live?scopes=notifications")).status()).toBe(403);
  });

  test("a server action posted to /account still needs the new password first", async ({ page }) => {
    // mim's seeded notification has an "open" form whose action marks it read
    await login(page, "mim@lab.test");
    await page.goto("/t/default/notifications");
    const form = page.locator("form", { has: page.locator('input[name="notificationId"]') }).first();
    const fields = await form.evaluate((f: HTMLFormElement) => Object.fromEntries(new FormData(f).entries()) as Record<string, string>);
    const notificationId = fields.notificationId;
    expect(Object.keys(fields).some((k) => k.startsWith("$ACTION_ID_"))).toBe(true);

    await dbQuery("update users set must_change_password = 1 where id = ?", [userId("mim")]);
    // Post the same action to the /account address (the one page allowed during a forced change)
    await page.request.post("/account", { multipart: fields, headers: { Origin: WORKER_ORIGIN }, maxRedirects: 0 });
    const [row] = await dbQuery("select read from notifications where id = ?", [notificationId]);
    expect(Number(row.read)).toBe(0);
  });

  test("two sign-ups with the same email at the same moment: one account, no crash", async ({ browser }) => {
    const email = `race-${Date.now()}@example.org`;
    const pages = await Promise.all(
      [0, 1].map(async () => {
        const context = await browser.newContext({ baseURL: WORKER_ORIGIN });
        const errors: string[] = [];
        await watchForErrors(context, errors);
        const page = await context.newPage();
        await page.goto("/register");
        await page.getByLabel("Full name").fill("Race Person");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password", { exact: true }).fill("longpass123");
        await page.getByLabel("Confirm password").fill("longpass123");
        return { page, context, errors };
      }),
    );
    await Promise.all(pages.map(({ page }) => page.getByRole("button", { name: "Create account" }).click()));
    for (const { page } of pages) {
      // Either it worked, or a friendly "already exists" message: never the error page
      await expect(page.getByText(/Check your inbox|already exists/).first()).toBeVisible(); // new accounts confirm their email first
    }
    expect(await dbQuery("select id from users where email = ?", [email])).toHaveLength(1);
    for (const { context, errors } of pages) {
      expect(errors.filter((e) => !e.includes("status of 500")), "unexpected browser errors").toEqual([]);
      await context.close();
    }
  });
});
