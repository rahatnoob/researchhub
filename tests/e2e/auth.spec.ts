// =============================================================
// Login, register, logout, roles
// =============================================================

import { expect, test, PASSWORD, login, resetDb, unique, lastEmail, linkIn } from "./helpers";

test("logged-out visit to /dashboard goes to /login", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
  await expect(page.getByRole("heading", { name: "Log in to your account" })).toBeVisible();
});

test("wrong password shows an error", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@lab.test");
  await page.getByLabel("Password").fill("wrong-password1");
  await page.getByRole("button", { name: "Log in" }).click();
  // (Next.js also has an empty, hidden role="alert" route announcer, so pick ours by its text)
  await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password." })).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

// Each role lands on its own version of the dashboard
const ROLES = [
  { email: "admin@lab.test", greeting: "Welcome, Lab Admin", stat: "Supervisors" },
  { email: "kamal@lab.test", greeting: "Welcome, Kamal", stat: "Groups you lead" },
  { email: "arif@lab.test", greeting: "Welcome, Arif", stat: "Open tasks" },
];
for (const role of ROLES) {
  test(`${role.email} logs in and sees their dashboard`, async ({ page }) => {
    await login(page, role.email);
    await expect(page.getByRole("heading", { name: role.greeting })).toBeVisible();
    // .first(): the same word can also appear in a chart legend
    await expect(page.getByText(role.stat, { exact: true }).first()).toBeVisible();
  });
}

test("researcher visiting /admin/users gets No access", async ({ page }) => {
  await login(page, "arif@lab.test");
  await page.goto("/admin/users");
  await expect(page).toHaveURL(/\/forbidden$/);
  await expect(page.getByText("403 · No access")).toBeVisible();
});

test("logout works", async ({ page }) => {
  await login(page, "arif@lab.test");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  // The session is really gone: private pages send us back to login
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
});

test("registering a new account works", async ({ page }) => {
  const email = `${unique("newuser")}@lab.test`;
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Rafi Karim");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  // The email must be confirmed first (the link is read from the test outbox)
  await expect(page).toHaveURL(/\/verify-email$/);
  await page.goto(linkIn((await lastEmail(email, /Confirm your email/)).text, "/verify-email/"));
  await page.getByRole("button", { name: "Confirm my email" }).click();
  await expect(page).toHaveURL(/\/dashboard\?verified=1$/);
  await expect(page.getByRole("heading", { name: "Welcome, Rafi" })).toBeVisible();
  // New sign-ups are always researchers
  await expect(page.getByText("Open tasks", { exact: true })).toBeVisible();
});

test.describe("stale session cookie after reseeding", () => {
  test("a deleted user is sent to /login with no redirect loop", async ({ page, context }) => {
    // A registered user gets a random id, and the reseed deletes them
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Temp User");
    await page.getByLabel("Email").fill(`${unique("temp")}@lab.test`);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Confirm password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/verify-email$/); // logged in, waiting for the email link

    resetDb();

    // Before the fix this reload failed with ERR_TOO_MANY_REDIRECTS
    await page.reload();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Log in to your account" })).toBeVisible();
    // ...and the useless cookie was thrown away
    const cookies = await context.cookies();
    expect(cookies.find((c) => c.name.endsWith("session"))).toBeUndefined(); // "__Host-session" in production builds
  });

  test("a demo user stays logged in (fixed ids)", async ({ page }) => {
    await login(page, "admin@lab.test");
    resetDb();
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Welcome, Lab Admin" })).toBeVisible();
  });
});
