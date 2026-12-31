// =============================================================
// Login, register, logout, roles
// =============================================================

import { expect, test, PASSWORD, login, resetDb, unique, lastEmail, linkIn, tPath } from "./helpers";

test.beforeEach(async () => {
  await resetDb();
});

test("logged-out visit to /t/default/dashboard goes to /login", async ({ page }) => {
  await page.goto(tPath("/dashboard"));
  await expect(page).toHaveURL(/\/login\?next=%2Ft%2Fdefault%2Fdashboard$/);
  await expect(page.getByRole("heading", { name: "Log in to your account" })).toBeVisible();
});

test("wrong password shows an error", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("admin@lab.test");
  await page.getByLabel("Password").fill("wrong-password1");
  await page.getByRole("button", { name: "Log in" }).click();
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
    await expect(page.getByText(role.stat, { exact: true }).first()).toBeVisible();
  });
}

test("researcher visiting /t/default/admin/users gets No access", async ({ page }) => {
  await login(page, "arif@lab.test");
  await page.goto(tPath("/admin/users"));
  await expect(page).toHaveURL(/\/t\/default\/forbidden$/);
  await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();
});

test("logout works", async ({ page }) => {
  await login(page, "arif@lab.test");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto(tPath("/dashboard"));
  await expect(page).toHaveURL(/\/login\?next=%2Ft%2Fdefault%2Fdashboard$/);
});

test("registering a new account works", async ({ page }) => {
  const email = `${unique("newuser")}@lab.test`;
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Rafi Karim");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  await page.goto(linkIn((await lastEmail(email, /Confirm your email/)).text, "/verify-email/"));
  await page.getByRole("button", { name: "Confirm my email" }).click();
  await expect(page).toHaveURL(/\/workspaces\?verified=1$/);
  await expect(page.getByText("Your email address is verified.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your workspaces" })).toBeVisible();
});

test.describe("stale session cookie after reseeding", () => {
  test("a deleted user is sent to /login with no redirect loop", async ({ page, context }) => {
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Temp User");
    await page.getByLabel("Email").fill(`${unique("temp")}@lab.test`);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Confirm password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/verify-email$/);

    await resetDb();

    await page.reload();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Log in to your account" })).toBeVisible();
    const cookies = await context.cookies();
    expect(cookies.find((c) => c.name.endsWith("session"))).toBeUndefined();
  });

  test("a demo user stays logged in (fixed ids)", async ({ page }) => {
    await login(page, "admin@lab.test");
    await resetDb();
    await page.reload();
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Welcome, Lab Admin" })).toBeVisible();
  });
});
