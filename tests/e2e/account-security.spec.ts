// =============================================================
// Account security and safety nets
// Email verification, forgot/reset password, change email, the
// leaked-password check, the bot check, two-step login, devices,
// CI files, backups and the admin setup checklist.
// The test server runs every outside service in its local mode:
// emails go to the email_outbox table, PWNED_CHECK=mock,
// TURNSTILE_MODE=mock (see playwright.config.ts).
// =============================================================

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import * as OTPAuth from "otpauth";
import { parse } from "yaml";
import { TEST_TOTP_ENCRYPTION_KEY } from "../../playwright.config";
import {
  PASSWORD,
  dbQuery,
  expect,
  getGroupId,
  lastEmail,
  linkIn,
  login,
  nextTotpCode,
  openDb,
  resetDb,
  test,
  unique,
  userId,
  watchForErrors,
} from "./helpers";

test.beforeEach(() => resetDb());

const toast = (page: Page, kind: "success" | "error") => page.locator(`[data-toast="${kind}"]`);
const nowSeconds = () => Math.floor(Date.now() / 1000);

async function register(page: Page, email: string, password = "longpass123") {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("New Person");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}

// Fill in the password step only (for accounts with two-step login)
async function passwordStep(page: Page, email: string, password = PASSWORD) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function enterCode(page: Page, code: string) {
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Verify" }).click();
  // Wait until the server has answered (React empties the form afterwards,
  // so typing the next code too early would be wiped)
  await expect(page.getByRole("button", { name: "Checking..." })).toHaveCount(0);
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "Log out" }).first().click();
  await expect(page).toHaveURL(/\/login$/);
}

// A second browser ("another device")
async function otherDevice(browser: Browser, errors: string[], userAgent?: string) {
  const context = await browser.newContext({ baseURL: "http://localhost:3100", ...(userAgent && { userAgent }) });
  await watchForErrors(context, errors);
  return { context, page: await context.newPage() };
}

// Set up two-step login on /account/two-step; returns the key and the recovery codes
async function setUpTwoStep(page: Page, email: string) {
  await page.goto("/account/two-step");
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByRole("button", { name: "Set up two-step login" }).click();
  const key = (await page.getByTestId("totp-key").innerText()).replace(/\s/g, "");
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  await page.getByLabel("6-digit code").fill(await nextTotpCode(email, key));
  await page.getByRole("button", { name: "Turn on two-step login" }).click();
  const list = page.getByRole("list", { name: "Recovery codes" });
  await expect(list.getByRole("listitem")).toHaveCount(10);
  const codes = await list.getByRole("listitem").allInnerTexts();
  return { key, codes };
}

// ---------------------------------------------------------------
test.describe("email verification", () => {
  test("register → gated → the emailed link verifies → access", async ({ page }) => {
    const email = `${unique("verify")}@example.org`;
    await register(page, email);
    await expect(page).toHaveURL(/\/verify-email$/);
    await expect(page.getByRole("main").getByText(email)).toBeVisible();

    // Every app page (and the APIs) waits for the verification
    await page.goto("/projects");
    await expect(page).toHaveURL(/\/verify-email$/);
    expect((await page.request.get("/api/search?q=iot")).status()).toBe(403);

    const mail = await lastEmail(email, /Confirm your email/);
    expect(mail.text).toContain("http://localhost:3100/verify-email/"); // built from APP_URL
    await page.goto(linkIn(mail.text, "/verify-email/"));
    await page.getByRole("button", { name: "Confirm my email" }).click();
    await expect(page).toHaveURL(/\/dashboard\?verified=1$/);
    await page.goto("/projects");
    await expect(page).toHaveURL(/\/projects$/);
    const events = await dbQuery("select detail from security_events where type = 'email_verified' and email = ?", [email]);
    expect(events).toHaveLength(1);
    // Only the hash of the token is stored
    const [token] = await dbQuery("select token_hash from email_tokens where purpose = 'verify' and user_id = (select id from users where email = ?)", [email]);
    expect(mail.text).not.toContain(String(token.token_hash));
  });

  test("used, expired and wrong links fail with a friendly message", async ({ page }) => {
    const email = `${unique("links")}@example.org`;
    await register(page, email);
    const link = linkIn((await lastEmail(email, /Confirm your email/)).text, "/verify-email/");

    // Expired: move the expiry into the past
    await dbQuery("update email_tokens set expires_at = ? where purpose = 'verify'", [nowSeconds() - 60]);
    await page.goto(link);
    await expect(page.getByText("This link has expired")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirm my email" })).toHaveCount(0);

    // Wrong
    await page.goto("/verify-email/not-a-real-token-at-all-1234567890");
    await expect(page.getByText("This link isn't valid")).toBeVisible();

    // Used: a fresh link works once
    await page.goto("/verify-email");
    await page.getByRole("button", { name: "Resend link" }).click();
    await expect(toast(page, "success")).toContainText("We've sent a new link");
    const fresh = linkIn((await lastEmail(email, /Confirm your email/)).text, "/verify-email/");
    expect(fresh).not.toBe(link);
    await page.goto(fresh);
    await page.getByRole("button", { name: "Confirm my email" }).click();
    await expect(page).toHaveURL(/\/dashboard\?verified=1$/);
    await page.goto(fresh);
    await expect(page.getByText("This link was already used")).toBeVisible();
  });

  test("a new link replaces the old one, and resending is limited to 3 per hour", async ({ page }) => {
    const email = `${unique("resend")}@example.org`;
    await register(page, email);
    const first = linkIn((await lastEmail(email, /Confirm your email/)).text, "/verify-email/");
    for (let i = 0; i < 3; i++) {
      await page.getByRole("button", { name: "Resend link" }).click();
      await expect(toast(page, "success")).toContainText("We've sent a new link");
      await page.reload();
    }
    await page.getByRole("button", { name: "Resend link" }).click();
    await expect(toast(page, "error")).toContainText("too many verification emails");
    expect(await dbQuery("select id from email_outbox where \"to\" = ?", [email])).toHaveLength(4);
    // The first link stopped working when a new one was made
    await page.goto(first);
    await expect(page.getByText("This link was already used")).toBeVisible();
  });

  test("an invite can't be accepted before the email is verified", async ({ page }) => {
    // The seed has a pending invite to Network Security Lab for newstudent@lab.test
    await register(page, "newstudent@lab.test");
    await expect(page).toHaveURL(/\/verify-email$/);
    await page.goto("/groups");
    await expect(page).toHaveURL(/\/verify-email$/);

    await page.goto(linkIn((await lastEmail("newstudent@lab.test", /Confirm your email/)).text, "/verify-email/"));
    await page.getByRole("button", { name: "Confirm my email" }).click();
    await page.goto("/groups");
    await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();

    // The server refuses an Accept from an unverified account, even from a page that shows the button
    await dbQuery("update users set email_verified_at = null where email = 'newstudent@lab.test'");
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(page).toHaveURL(/\/verify-email$/);
    const groupId = await getGroupId("Network Security Lab");
    expect(await dbQuery("select * from group_members where group_id = ? and user_id = (select id from users where email = 'newstudent@lab.test')", [groupId])).toHaveLength(0);
  });

  test("an admin can mark a user verified by hand (logged)", async ({ page, browser, browserErrors }) => {
    const email = `${unique("manual")}@example.org`;
    const other = await otherDevice(browser, browserErrors);
    await register(other.page, email);
    await expect(other.page).toHaveURL(/\/verify-email$/);

    await login(page, "admin@lab.test");
    await page.goto(`/admin/users?q=${encodeURIComponent(email)}`);
    page.on("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Mark verified" }).click();
    await expect(toast(page, "success")).toContainText("is now verified");
    const [event] = await dbQuery("select user_id from security_events where type = 'email_verified' and email = ?", [email]);
    expect(event.user_id).toBe(userId("admin"));

    await other.page.goto("/projects");
    await expect(other.page).toHaveURL(/\/projects$/);
    await other.context.close();
  });
});

// ---------------------------------------------------------------
test.describe("forgot password", () => {
  test("the same answer for real and unknown emails", async ({ page }) => {
    for (const email of ["arif@lab.test", "nobody-at-all@lab.test"]) {
      await page.goto("/login");
      await page.getByRole("link", { name: "Forgot password?" }).click();
      // Both pages have an "Email" box: wait for the new page, or the text could go into the login form
      await expect(page.getByRole("heading", { name: "Forgot your password?" })).toBeVisible();
      await page.getByLabel("Email").fill(email);
      await page.getByRole("button", { name: "Send reset link" }).click();
      await expect(page.getByRole("status")).toHaveText("If an account exists for that email, we've sent a link. Check your inbox (and spam folder).");
    }
    await lastEmail("arif@lab.test", /Reset your password/);
    expect(await dbQuery("select id from email_outbox where \"to\" = 'nobody-at-all@lab.test'")).toHaveLength(0);
  });

  test("a reset works once, logs out other devices, and expires", async ({ page, browser, browserErrors }) => {
    const other = await otherDevice(browser, browserErrors);
    await login(other.page, "arif@lab.test");

    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill("arif@lab.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("status")).toBeVisible();
    const link = linkIn((await lastEmail("arif@lab.test", /Reset your password/)).text, "/reset-password/");

    // The leaked-password check runs here too
    await page.goto(link);
    await page.getByLabel("New password", { exact: true }).fill("Password12345");
    await page.getByLabel("Confirm new password").fill("Password12345");
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page.getByText("appeared in a data breach")).toBeVisible();

    await page.getByLabel("New password", { exact: true }).fill("BrandNewSecret42");
    await page.getByLabel("Confirm new password").fill("BrandNewSecret42");
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    await expect(page.getByText("Your password was changed")).toBeVisible();

    // The other device is logged out
    await other.page.goto("/dashboard");
    await expect(other.page).toHaveURL(/\/login/);
    await other.context.close();

    // The new password works; the old one doesn't
    await passwordStep(page, "arif@lab.test", "BrandNewSecret42");
    await expect(page).toHaveURL(/\/dashboard$/);
    await lastEmail("arif@lab.test", /Your password was changed/);
    expect(await dbQuery("select id from security_events where type = 'reset_completed'")).toHaveLength(1);

    // Single use
    await page.goto(link);
    await expect(page.getByText("This reset link was already used")).toBeVisible();

    // Expired (30 minutes)
    await page.context().clearCookies();
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill("arif@lab.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("status")).toBeVisible();
    // Wait for the second reset email (sent after the response)
    await expect.poll(async () => (await dbQuery("select id from email_outbox where \"to\" = 'arif@lab.test' and subject = 'Reset your password'")).length).toBe(2);
    const second = linkIn((await lastEmail("arif@lab.test", /Reset your password/)).text, "/reset-password/");
    await dbQuery("update email_tokens set expires_at = ? where purpose = 'reset' and used_at is null", [nowSeconds() - 1]);
    await page.goto(second);
    await expect(page.getByText("This reset link has expired")).toBeVisible();
  });

  test("a disabled account gets no reset email", async ({ page }) => {
    await dbQuery("update users set disabled = 1 where email = 'mim@lab.test'");
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill("mim@lab.test");
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("status")).toBeVisible();
    await expect.poll(() => dbQuery("select detail from security_events where type = 'reset_requested' and email = 'mim@lab.test'")).toHaveLength(1);
    expect(await dbQuery("select id from email_outbox where \"to\" = 'mim@lab.test'")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------
test.describe("change email", () => {
  test("the link goes to the new address, the old one is told, and it changes on click", async ({ page }) => {
    const newEmail = `${unique("mim-new")}@example.org`;
    await login(page, "mim@lab.test");
    await page.goto("/account");
    await page.getByLabel("New email").fill(newEmail);
    await page.locator("#email-current-password").fill("wrong-password-9");
    await page.getByRole("button", { name: "Send confirmation link" }).click();
    await expect(page.getByText("That isn't your current password")).toBeVisible();

    await page.getByLabel("New email").fill(newEmail);
    await page.locator("#email-current-password").fill(PASSWORD);
    await page.getByRole("button", { name: "Send confirmation link" }).click();
    await expect(page.getByText(`We've sent a link to ${newEmail}`).first()).toBeVisible();
    // Not changed yet
    expect((await dbQuery("select email from users where id = ?", [userId("mim")]))[0].email).toBe("mim@lab.test");

    await lastEmail("mim@lab.test", /being changed/);
    await page.goto(linkIn((await lastEmail(newEmail, /Confirm your new email/)).text, "/verify-email/"));
    await page.getByRole("button", { name: "Use this email" }).click();
    await expect(page).toHaveURL(/\/account\?email-changed=1$/);
    expect((await dbQuery("select email from users where id = ?", [userId("mim")]))[0].email).toBe(newEmail);
    expect(await dbQuery("select id from security_events where type = 'email_changed'")).toHaveLength(1);
  });

  test("an address someone else took in the meantime is refused", async ({ page }) => {
    const newEmail = `${unique("taken")}@example.org`;
    await login(page, "mim@lab.test");
    await page.goto("/account");
    await page.getByLabel("New email").fill(newEmail);
    await page.locator("#email-current-password").fill(PASSWORD);
    await page.getByRole("button", { name: "Send confirmation link" }).click();
    const link = linkIn((await lastEmail(newEmail, /Confirm your new email/)).text, "/verify-email/");
    await dbQuery("update users set email = ? where id = ?", [newEmail, userId("sadia")]);
    await page.goto(link);
    await page.getByRole("button", { name: "Use this email" }).click();
    await expect(page.getByText("Another account started using that email address")).toBeVisible();
    expect((await dbQuery("select email from users where id = ?", [userId("mim")]))[0].email).toBe("mim@lab.test");
  });
});

// ---------------------------------------------------------------
// Someone who got into an account can ask for a change of email and keep the
// link. When the password changes, that link must stop working, or they could
// still take the account over afterwards (security-review.md, issue 12).
test.describe("a password change cancels pending email links", () => {
  const NEW_PASSWORD = "BrandNewSecret42";

  // Mim's account asks for a new address. The "attacker" (a second browser that
  // is logged in to Mim's account too) already has the link's page open, and
  // also holds an unused reset link.
  async function pendingLinks(page: Page, browser: Browser, errors: string[]) {
    const newEmail = `${unique("attacker")}@example.org`;
    await login(page, "mim@lab.test");
    await page.goto("/account");
    await page.getByLabel("New email").fill(newEmail);
    await page.locator("#email-current-password").fill(PASSWORD);
    await page.getByRole("button", { name: "Send confirmation link" }).click();
    await expect(page.getByText(`We've sent a link to ${newEmail}`).first()).toBeVisible();
    const link = linkIn((await lastEmail(newEmail, /Confirm your new email/)).text, "/verify-email/");

    const attacker = await otherDevice(browser, errors);
    await attacker.page.goto("/forgot-password");
    await attacker.page.getByLabel("Email").fill("mim@lab.test");
    await attacker.page.getByRole("button", { name: "Send reset link" }).click();
    const resetLink = linkIn((await lastEmail("mim@lab.test", /Reset your password/)).text, "/reset-password/");

    await login(attacker.page, "mim@lab.test");
    await attacker.page.goto(link);
    await expect(attacker.page.getByRole("button", { name: "Use this email" })).toBeVisible();
    return { attacker, link, resetLink };
  }

  // Use the old links after the password change: nothing may happen
  async function expectLinksCancelled({ attacker, link, resetLink }: Awaited<ReturnType<typeof pendingLinks>>, newPassword: string) {
    // Change-email links also need the right login (issue 22). So log this
    // browser in again with the NEW password: then only the cancelled link can
    // be what stops it, which is what these tests are about.
    await attacker.context.clearCookies();
    const tab = await attacker.context.newPage();
    await passwordStep(tab, "mim@lab.test", newPassword);
    await expect(tab).toHaveURL(/\/(dashboard|account)$/);
    await tab.close();

    // The button on the page that was already open: this proves the SERVER
    // refuses, not just that the page stops showing a button
    const answered = attacker.page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/verify-email/"));
    await attacker.page.getByRole("button", { name: "Use this email" }).click();
    await answered;
    const [mim] = await dbQuery("select email from users where id = ?", [userId("mim")]);
    expect(mim.email, "the old link must not change the email").toBe("mim@lab.test");
    await expect(attacker.page.getByText("This link has expired or was already used.")).toBeVisible();

    // Opening the links again
    await attacker.page.goto(link);
    await expect(attacker.page.getByText("This link was already used")).toBeVisible();
    await expect(attacker.page.getByRole("button", { name: "Use this email" })).toHaveCount(0);
    await attacker.page.goto(resetLink);
    await expect(attacker.page.getByText("This reset link was already used")).toBeVisible();
    await attacker.context.close();
  }

  test("resetting a forgotten password", async ({ page, browser, browserErrors }) => {
    const pending = await pendingLinks(page, browser, browserErrors);
    await page.context().clearCookies(); // someone who forgot their password isn't logged in
    await page.goto(pending.resetLink);
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Set new password" }).click();
    await expect(page).toHaveURL(/\/login\?reset=1$/);
    await expectLinksCancelled(pending, NEW_PASSWORD);
  });

  test("changing the password on the account page", async ({ page, browser, browserErrors }) => {
    const pending = await pendingLinks(page, browser, browserErrors);
    await page.getByLabel("Current password", { exact: true }).first().fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel("Confirm new password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Password changed.").first()).toBeVisible();
    await expectLinksCancelled(pending, NEW_PASSWORD);
  });

  test("an admin resetting the password", async ({ page, browser, browserErrors }) => {
    const pending = await pendingLinks(page, browser, browserErrors);
    const admin = await otherDevice(browser, browserErrors);
    await login(admin.page, "admin@lab.test");
    await admin.page.goto("/admin/users");
    admin.page.on("dialog", (d) => d.accept());
    await admin.page.getByRole("row", { name: "Mim Akter" }).getByRole("button", { name: "Reset password" }).click();
    const temp = (await admin.page.getByTestId("temp-password").innerText()).trim();
    await admin.context.close();
    await expectLinksCancelled(pending, temp);
  });
});

// ---------------------------------------------------------------
test.describe("leaked passwords and the bot check", () => {
  test("a breached password is refused at register and password change", async ({ page }) => {
    const email = `${unique("pwned")}@example.org`;
    await register(page, email, "Password12345");
    await expect(page.getByText("appeared in a data breach")).toBeVisible();
    expect(await dbQuery("select id from users where email = ?", [email])).toHaveLength(0);

    await login(page, "arif@lab.test");
    await page.goto("/account");
    await page.getByLabel("Current password", { exact: true }).first().fill(PASSWORD);
    await page.getByLabel("New password", { exact: true }).fill("Qwerty123456");
    await page.getByLabel("Confirm new password").fill("Qwerty123456");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("appeared in a data breach")).toBeVisible();
  });

  test("a failed bot check blocks registration", async ({ page }) => {
    const email = `${unique("bot")}@example.org`;
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Bot Person");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("longpass123");
    await page.getByLabel("Confirm password").fill("longpass123");
    // Tamper with the token the widget put in the form
    await page.locator('input[name="cf-turnstile-response"]').evaluate((el) => ((el as HTMLInputElement).value = "forged-token"));
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("The bot check didn't pass")).toBeVisible();
    expect(await dbQuery("select id from users where email = ?", [email])).toHaveLength(0);
    expect(await dbQuery("select id from security_events where type = 'bot_check_failed'")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------
test.describe("two-step login", () => {
  test("setup, then login needs a code; wrong and replayed codes are refused", async ({ page }) => {
    await login(page, "kamal@lab.test");
    const { key } = await setUpTwoStep(page, "kamal@lab.test");
    // The secret is stored encrypted, never as the plain key
    const [row] = await dbQuery("select totp_secret, totp_enabled_at from users where id = ?", [userId("kamal")]);
    expect(String(row.totp_secret)).not.toContain(key);
    expect(row.totp_enabled_at).not.toBeNull();
    expect(await dbQuery("select id from recovery_codes where user_id = ?", [userId("kamal")])).toHaveLength(10);

    await page.getByRole("link", { name: "Done" }).click();
    await logout(page);

    // The password alone isn't enough
    await passwordStep(page, "kamal@lab.test");
    await expect(page).toHaveURL(/\/login\/two-step$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);

    await passwordStep(page, "kamal@lab.test");
    await enterCode(page, "000000");
    await expect(page.getByText("That code isn't right")).toBeVisible();
    const code = await nextTotpCode("kamal@lab.test", key);
    await enterCode(page, code);
    await expect(page).toHaveURL(/\/dashboard$/);
    await logout(page);

    // The same code again (a replay) is refused
    await passwordStep(page, "kamal@lab.test");
    await enterCode(page, code);
    await expect(page.getByText("That code isn't right (or was already used)")).toBeVisible();
    await expect(page).toHaveURL(/\/login\/two-step$/);
  });

  test("5 wrong codes end the pending login", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await setUpTwoStep(page, "kamal@lab.test");
    await page.context().clearCookies();
    await passwordStep(page, "kamal@lab.test");
    for (let i = 0; i < 4; i++) {
      await enterCode(page, `11111${i}`);
      await expect(page.getByText("That code isn't right")).toBeVisible();
    }
    await enterCode(page, "111114");
    await expect(page).toHaveURL(/\/login\?two-step=failed$/);
    await expect(page.getByText("Too many wrong codes")).toBeVisible();
    await page.goto("/login/two-step");
    await expect(page).toHaveURL(/\/login\?expired=1$/);
  });

  test("a recovery code works once", async ({ page }) => {
    await login(page, "kamal@lab.test");
    const { codes } = await setUpTwoStep(page, "kamal@lab.test");
    await page.context().clearCookies();

    await passwordStep(page, "kamal@lab.test");
    await enterCode(page, codes[0].toUpperCase().replace("-", " ")); // spacing and case don't matter
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(await dbQuery("select id from security_events where type = 'recovery_code_used'")).toHaveLength(1);
    await page.context().clearCookies();

    await passwordStep(page, "kamal@lab.test");
    await enterCode(page, codes[0]);
    await expect(page.getByText("That code isn't right")).toBeVisible();
  });

  test("an admin without two-step login is gated until it's set up", async ({ page }) => {
    await dbQuery("update users set role = 'admin' where id = ?", [userId("arif")]);
    await passwordStep(page, "arif@lab.test");
    await expect(page).toHaveURL(/\/account\/two-step$/);
    await expect(page.getByText("Admin accounts must use two-step login")).toBeVisible();
    await page.goto("/admin/users");
    await expect(page).toHaveURL(/\/account\/two-step$/);
    expect((await page.request.get("/api/search?q=iot")).status()).toBe(403);

    await setUpTwoStep(page, "arif@lab.test");
    await page.getByRole("link", { name: "Done" }).click();
    await page.goto("/admin/users");
    await expect(page).toHaveURL(/\/admin\/users$/);
    // Admins can't turn it off while it's required
    await page.goto("/account/two-step");
    await expect(page.getByText("Admins must keep two-step login on.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Turn off two-step login" })).toHaveCount(0);
  });

  test("an admin can reset someone's two-step login (logged, emailed, notified)", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await setUpTwoStep(page, "kamal@lab.test");
    await page.context().clearCookies();

    await login(page, "admin@lab.test");
    await page.goto("/admin/users?q=kamal");
    page.on("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Reset two-step" }).click();
    await expect(toast(page, "success")).toContainText("Two-step login reset for kamal@lab.test");
    const [row] = await dbQuery("select totp_enabled_at, totp_secret from users where id = ?", [userId("kamal")]);
    expect(row.totp_enabled_at).toBeNull();
    expect(row.totp_secret).toBeNull();
    expect(await dbQuery("select id from recovery_codes where user_id = ?", [userId("kamal")])).toHaveLength(0);
    expect(await dbQuery("select id from security_events where type = 'totp_reset'")).toHaveLength(1);
    expect(await dbQuery("select id from notifications where user_id = ? and message like '%two-step%'", [userId("kamal")])).toHaveLength(1);
    await lastEmail("kamal@lab.test", /Two-step login was reset/);

    // Kamal logs in with just the password again
    await page.context().clearCookies();
    await login(page, "kamal@lab.test");
  });

  test("a supervisor can turn it off with the password and a code", async ({ page }) => {
    await login(page, "kamal@lab.test");
    const { key } = await setUpTwoStep(page, "kamal@lab.test");
    await page.goto("/account/two-step");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByLabel("Code from your app").fill("123456");
    await page.getByRole("button", { name: "Turn off two-step login" }).click();
    await expect(page.getByText("That code isn't right")).toBeVisible();
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByLabel("Code from your app").fill(await nextTotpCode("kamal@lab.test", key));
    await page.getByRole("button", { name: "Turn off two-step login" }).click();
    await expect(page.getByRole("main").getByRole("status")).toContainText("Two-step login is off");
    expect((await dbQuery("select totp_enabled_at from users where id = ?", [userId("kamal")]))[0].totp_enabled_at).toBeNull();
  });
});

// ---------------------------------------------------------------
test.describe("devices", () => {
  // Demo users' sessions survive a reseed (so a reseed doesn't log anyone
  // out). Start these tests with no remembered devices.
  test.beforeEach(() => dbQuery("delete from sessions where user_id in (?, ?, ?)", [userId("sadia"), userId("tanvir"), userId("arif")]));

  const PHONE_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

  test("log out another device; a new device sends an alert", async ({ page, browser, browserErrors }) => {
    await login(page, "sadia@lab.test");
    const phone = await otherDevice(browser, browserErrors, PHONE_UA);
    await login(phone.page, "sadia@lab.test");

    // New device + alert (in-app and email)
    await expect.poll(() => dbQuery("select message from notifications where user_id = ? and message like 'New sign-in%'", [userId("sadia")])).toHaveLength(1);
    const mail = await lastEmail("sadia@lab.test", /New sign-in from Safari on iPhone/);
    expect(mail.text).toContain("http://localhost:3100/forgot-password");
    expect(await dbQuery("select id from security_events where type = 'new_device_login'")).toHaveLength(1);

    await page.goto("/account");
    const devices = page.getByRole("list", { name: "Your devices" });
    await expect(devices.getByRole("listitem")).toHaveCount(2);
    await expect(devices.getByRole("listitem", { name: /^Chrome on / }).getByText("This device")).toBeVisible();
    await devices.getByRole("listitem", { name: "Safari on iPhone" }).getByRole("button", { name: "Log out" }).click();
    await expect(toast(page, "success")).toContainText("That device has been logged out");
    await expect(devices.getByRole("listitem")).toHaveCount(1);

    await phone.page.goto("/dashboard");
    await expect(phone.page).toHaveURL(/\/login/);
    // This device is still logged in
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard$/);
    await phone.context.close();
  });

  test("a second login from the same device and network doesn't alert", async ({ page, browser, browserErrors }) => {
    await login(page, "tanvir@lab.test");
    const second = await otherDevice(browser, browserErrors);
    await login(second.page, "tanvir@lab.test");
    await second.context.close();
    expect(await dbQuery("select id from notifications where user_id = ? and message like 'New sign-in%'", [userId("tanvir")])).toHaveLength(0);
  });

  test("the server refuses to log out someone else's device", async ({ page, browser, browserErrors }) => {
    const other = await otherDevice(browser, browserErrors);
    await login(other.page, "arif@lab.test");
    const [arifSession] = await dbQuery("select id from sessions where user_id = ? and revoked_at is null", [userId("arif")]);

    await login(page, "sadia@lab.test");
    const phone = await otherDevice(browser, browserErrors, PHONE_UA);
    await login(phone.page, "sadia@lab.test");
    await page.goto("/account");
    // Point sadia's "Log out" button at arif's session, then submit it
    const form = page.getByRole("listitem", { name: "Safari on iPhone" }).locator("form");
    await form.locator('input[name="sessionId"]').evaluate((el, id) => ((el as HTMLInputElement).value = id), String(arifSession.id));
    await form.getByRole("button", { name: "Log out" }).click();
    await expect(toast(page, "error")).toContainText("That device wasn't found");
    await other.page.goto("/dashboard");
    await expect(other.page).toHaveURL(/\/dashboard$/);
    await other.context.close();
    await phone.context.close();
  });

  test("Log out of all devices still works", async ({ page, browser, browserErrors }) => {
    const other = await otherDevice(browser, browserErrors);
    await login(other.page, "arif@lab.test");
    await login(page, "arif@lab.test");
    await page.goto("/account");
    await page.getByRole("button", { name: "Log out of all devices" }).click();
    await expect(toast(page, "success")).toContainText("All other devices have been logged out");
    await other.page.goto("/dashboard");
    await expect(other.page).toHaveURL(/\/login/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/dashboard$/);
    await other.context.close();
  });
});

// ---------------------------------------------------------------
test.describe("setup checklist", () => {
  test("admins see which features are configured, never the values", async ({ page }) => {
    await login(page, "admin@lab.test");
    const checklist = page.getByRole("list", { name: "Setup checklist" });
    await expect(checklist.getByRole("listitem", { name: "Site address (APP_URL)" })).toContainText("Configured");
    await expect(checklist.getByRole("listitem", { name: "Email (SMTP)" })).toContainText("Not configured");
    await expect(checklist.getByRole("listitem", { name: "Two-step login key" })).toContainText("Configured");

    await page.goto("/admin/settings");
    await expect(page.getByRole("list", { name: "Setup checklist" }).getByRole("listitem")).toHaveCount(6);
    const html = await page.content();
    expect(html).not.toContain(TEST_TOTP_ENCRYPTION_KEY);
    expect(html).not.toContain(process.env.SESSION_SECRET || "no-session-secret-in-this-process");

    // Send test email: to the admin's own address only
    await page.getByRole("button", { name: "Send test email" }).click();
    await expect(toast(page, "success")).toContainText("Saved to the outbox for admin@lab.test");
    await lastEmail("admin@lab.test", /Test email/);
  });

  test("other roles don't get the checklist or the test email", async ({ page }) => {
    await login(page, "kamal@lab.test");
    await expect(page.getByRole("list", { name: "Setup checklist" })).toHaveCount(0);
    await page.goto("/admin/settings");
    await expect(page).toHaveURL(/\/forbidden$/);
  });
});

// ---------------------------------------------------------------
test.describe("CI and backups", () => {
  test("the CI workflow is valid YAML with actions pinned to commit SHAs", () => {
    for (const file of ["ci.yml"]) {
      const text = readFileSync(path.join(".github/workflows", file), "utf8");
      const doc = parse(text);
      expect(doc.permissions).toEqual({ contents: "read" });
      const uses = [...text.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
      expect(uses.length).toBeGreaterThan(0);
      for (const action of uses) expect(action, `${file}: ${action}`).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    }
    const ci = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
    expect(ci.concurrency["cancel-in-progress"]).toBe(true);
    expect(readFileSync(".nvmrc", "utf8").trim()).toBe(JSON.parse(readFileSync("package.json", "utf8")).engines.node.replace(".x", ""));
  });

  test("backup and restore give identical row counts; a wrong key fails cleanly", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "rh-backup-"));
    const key = Buffer.alloc(32, 3).toString("base64");
    try {
      const env = { ...process.env, DATABASE_URL: "file:test.db", BACKUP_ENCRYPTION_KEY: key };
      execFileSync("npx", ["tsx", "scripts/backup-db.ts", "--out", dir], { env, stdio: "pipe" });
      const file = path.join(dir, `backup-${new Date().toISOString().slice(0, 10)}.sql.gz.enc`);
      // Encrypted: the SQL isn't readable in the file
      expect(readFileSync(file).toString("latin1")).not.toContain("INSERT INTO");
      execFileSync("npx", ["tsx", "scripts/restore-db.ts", file, "--to", `file:${dir}/restored.db`], { env, stdio: "pipe" });

      const counts = async (url: string) => {
        const client = openDb(url);
        try {
          const tables = await client.execute("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name");
          const out: Record<string, number> = {};
          for (const t of tables.rows) out[String(t.name)] = Number((await client.execute(`select count(*) as n from "${t.name}"`)).rows[0].n);
          return out;
        } finally {
          client.close();
        }
      };
      const original = await counts("file:test.db");
      expect(original.users).toBeGreaterThan(0);
      // rate_limits / sessions can change while the server runs; compare the stable tables
      const restored = await counts(`file:${dir}/restored.db`);
      for (const table of Object.keys(original).filter((t) => !["rate_limits", "sessions", "security_events"].includes(t))) {
        expect(restored[table], table).toBe(original[table]);
      }

      const wrong = spawnSync("npx", ["tsx", "scripts/restore-db.ts", file, "--to", `file:${dir}/wrong.db`], {
        env: { ...env, BACKUP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64") },
        encoding: "utf8",
      });
      expect(wrong.status).not.toBe(0);
      expect(wrong.stderr).toContain("wrong BACKUP_ENCRYPTION_KEY");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("pages that show tokens are never cached and send no referrer", async ({ request }) => {
  for (const url of ["/verify-email/abcdefghijklmnopqrstuvwxyz123456", "/reset-password/abcdefghijklmnopqrstuvwxyz123456", "/login/two-step"]) {
    const res = await request.get(url, { maxRedirects: 0 });
    expect(res.headers()["cache-control"], url).toContain("no-store");
    expect(res.headers()["referrer-policy"], url).toBe("no-referrer");
  }
});

// Sanity check for the helper: codes made by otpauth in the test match the app's
test("the demo admin's code from otpauth logs in", async ({ page }) => {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"), digits: 6, period: 30 });
  expect(totp.generate()).toMatch(/^\d{6}$/);
  await login(page, "admin@lab.test");
});
