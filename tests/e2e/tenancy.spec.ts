// =============================================================
// Multi-tenancy: workspace creation, switching, cross-tenant
// isolation, privacy-first super-admin, suspension, admin
// boundaries, join policies, group-invite auto-join, and
// per-tenant .ics calendar feed isolation/revocation.
// =============================================================

import type { Page } from "@playwright/test";
import {
  PASSWORD,
  WORKER_ORIGIN,
  dbQuery,
  expect,
  getGroupId,
  getId,
  login,
  resetDb,
  test,
  unique,
  userId,
} from "./helpers";

const BIO_PROJECT = "Protein Folding Benchmark";
const BIO_TASK = "Run pLDDT calibration scripts";
const BIO_SUB = "AlphaFold Variant Analysis";
const DEFAULT_TASK = "Train centralised CNN baseline";

test.beforeEach(async () => {
  await resetDb();
});

const toast = (page: Page, kind: "success" | "error") => page.locator(`[data-toast="${kind}"]`);

async function registerAndVerify(page: Page, email: string, password = "longpass123") {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Join Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/verify-email$/);
  await dbQuery("update users set email_verified_at = ? where email = ?", [Math.floor(Date.now() / 1000), email]);
}

test.describe("workspace creation and switching", () => {
  test("self-serve /workspaces/new validates slugs and makes the creator admin", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/workspaces/new");

    // Invalid slug
    await page.getByLabel("Workspace name").fill("Bad Slug Lab");
    await page.getByLabel("Workspace URL").fill("Bad_Slug!");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByText("Use 3–50 lowercase letters, numbers, or single hyphens")).toBeVisible();

    // Reserved slug
    await page.getByLabel("Workspace URL").fill("admin");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByText(/reserved/i)).toBeVisible();

    // Duplicate slug
    await page.getByLabel("Workspace URL").fill("bio-lab");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByText(/already taken|already in use|already exists/i)).toBeVisible();

    // Valid creation
    const slug = unique("quantum").replace(/[^a-z0-9-]/g, "").slice(0, 40);
    await page.getByLabel("Workspace name").fill("Quantum Computing Lab");
    await page.getByLabel("Workspace URL").fill(slug);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page).toHaveURL(new RegExp(`/t/${slug}/dashboard$`));
    await expect(page.getByTestId("lab-name").first()).toHaveText("Quantum Computing Lab");

    // Creator is admin in the new workspace
    const [m] = await dbQuery(
      "select tm.role from tenant_memberships tm join tenants t on t.id = tm.tenant_id where t.slug = ? and tm.user_id = ?",
      [slug, userId("admin")],
    );
    expect(m.role).toBe("admin");

    // WorkspaceSwitcher sets last-tenant cookie
    await expect.poll(async () => {
      const cookies = await page.context().cookies();
      return cookies.find((c) => c.name === "last-tenant")?.value;
    }).toBe(slug);
  });

  test("dual@lab.test switches between workspaces with different roles, accents, and last-tenant memory", async ({ page }) => {
    await login(page, "dual@lab.test"); // lands on /workspaces
    await expect(page).toHaveURL(/\/workspaces$/);
    await expect(page.getByRole("heading", { name: "ResearchHub" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "BioAI Lab" })).toBeVisible();

    // Open default (Researcher, accent-indigo)
    await page.locator('a[href="/t/default/dashboard"]').click();
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);
    await expect(page.locator("html")).toHaveClass(/accent-indigo/);
    await expect(page.locator("aside").getByRole("link", { name: /My account/ }).getByText("researcher")).toBeVisible();

    // Switch to bio-lab via sidebar switcher (Supervisor, accent-emerald)
    await page.locator("details summary", { hasText: "Workspace: ResearchHub" }).click();
    await page.locator('aside a[href="/t/bio-lab/dashboard"]').click();
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);
    await expect(page.locator("html")).toHaveClass(/accent-emerald/);
    await expect(page.locator("aside").getByRole("link", { name: /My account/ }).getByText("supervisor")).toBeVisible();

    // Wait for last-tenant cookie update, then "/" redirects back to bio-lab
    await expect.poll(async () => {
      const cookies = await page.context().cookies();
      return cookies.find((c) => c.name === "last-tenant")?.value;
    }).toBe("bio-lab");
    await page.goto("/");
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);
  });
});

test.describe("cross-tenant isolation and privacy-first super-admin", () => {
  test("super-admin cannot access bio-lab tenant pages or APIs without membership", async ({ page }) => {
    const [bioVersion] = await dbQuery("select id from manuscript_versions where file_name = 'bio-alphafold-v1.pdf'");
    const bioProjectId = await getId("projects", "title", BIO_PROJECT);
    const bioTaskId = await getId("tasks", "title", BIO_TASK);
    const bioSubId = await getId("submissions", "title", BIO_SUB);

    await login(page, "admin@lab.test");
    // Privacy-first: even Platform Super-Admin is forbidden from bio-lab pages
    await page.goto("/t/bio-lab/dashboard");
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();

    // APIs under /api/t/bio-lab/* return 403
    for (const url of [
      "/api/t/bio-lab/search?q=Protein",
      "/api/t/bio-lab/live?scopes=notifications",
      "/api/t/bio-lab/reports/all/tasks",
      `/api/t/bio-lab/files/${bioVersion.id}`,
    ]) {
      expect((await page.request.get(url)).status(), url).toBe(403);
    }

    // Probing bio-lab IDs under /t/default/* shows 404 (not-found page may stream with HTTP 200)
    await page.goto(`/t/default/projects/${bioProjectId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/tasks/${bioTaskId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/submissions/${bioSubId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    expect((await page.request.get(`/api/t/default/files/${bioVersion.id}`)).status()).toBe(404);
    const searchJson = await (await page.request.get("/api/t/default/search?q=AlphaFold")).json();
    expect(searchJson.results).toEqual([]);
  });

  test("dual member cannot open bio-lab IDs under /t/default/*", async ({ page }) => {
    const bioProjectId = await getId("projects", "title", BIO_PROJECT);
    const bioTaskId = await getId("tasks", "title", BIO_TASK);
    const bioSubId = await getId("submissions", "title", BIO_SUB);

    await login(page, "dual@lab.test");
    await page.goto(`/t/default/projects/${bioProjectId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/tasks/${bioTaskId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();
    await page.goto(`/t/default/submissions/${bioSubId}`);
    await expect(page.getByText("404 · Not found")).toBeVisible();

    // Same IDs open cleanly under /t/bio-lab/*
    expect((await page.goto(`/t/bio-lab/projects/${bioProjectId}`))!.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: BIO_PROJECT })).toBeVisible();
  });

  test("bio-admin cannot open /platform or /t/default/dashboard", async ({ page }) => {
    await login(page, "bio-admin@bio.test");
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);

    await page.goto("/platform");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/platform/users");
    await expect(page).toHaveURL(/\/forbidden$/);
    await page.goto("/t/default/dashboard");
    await expect(page).toHaveURL(/\/forbidden$/);
  });
});

test.describe("platform super-admin and tenant-admin boundaries", () => {
  test("suspending bio-lab blocks pages, APIs, and joins until reactivated", async ({ page, browser }) => {
    await login(page, "admin@lab.test");
    await page.goto("/platform/tenants");
    const row = page.getByRole("row", { name: /BioAI Lab/ });
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Suspend" }).click();
    await expect(row.getByText("suspended")).toBeVisible();

    // bio-res is redirected to /t/bio-lab/suspended and APIs return 403
    const bioCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const bioPage = await bioCtx.newPage();
    await bioPage.goto("/login");
    await bioPage.getByLabel("Email").fill("bio-res@bio.test");
    await bioPage.getByLabel("Password").fill(PASSWORD);
    await bioPage.getByRole("button", { name: "Log in" }).click();
    await bioPage.waitForURL((u) => u.pathname !== "/login");
    await bioPage.goto("/t/bio-lab/dashboard");
    await expect(bioPage).toHaveURL(/\/t\/bio-lab\/suspended$/);
    await expect(bioPage.getByRole("heading", { name: "BioAI Lab is suspended" })).toBeVisible();
    expect((await bioPage.request.get("/api/t/bio-lab/search?q=Protein")).status()).toBe(403);

    // /join/bio-lab refuses new joins while suspended
    await bioPage.goto("/join/bio-lab");
    await expect(bioPage.getByText(/currently suspended/i)).toBeVisible();

    // Reactivate restores access
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Reactivate" }).click();
    await expect(row.getByText("active")).toBeVisible();

    await bioPage.goto("/t/bio-lab/dashboard");
    await expect(bioPage).toHaveURL(/\/t\/bio-lab\/dashboard$/);
    expect((await bioPage.request.get("/api/t/bio-lab/search?q=Protein")).status()).toBe(200);
    await bioCtx.close();
  });

  test("bio-admin manages workspace members without global account controls or self-removal", async ({ page }) => {
    await login(page, "bio-admin@bio.test");
    await page.goto("/t/bio-lab/admin/users");

    // No global password reset / 2FA reset / mark verified controls
    await expect(page.getByRole("button", { name: "Reset password" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Reset 2FA|Reset two-step/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Mark verified" })).toHaveCount(0);

    // Cannot demote/disable/remove self (last admin)
    const selfRow = page.getByRole("row", { name: /Bio Admin/ });
    await expect(selfRow.getByText("(you)")).toBeVisible();
    await expect(selfRow.getByRole("button", { name: "Disable" })).toHaveCount(0);
    await expect(selfRow.getByRole("button", { name: "Remove" })).toHaveCount(0);

    // Invite a member
    const invitee = `${unique("colleague")}@bio.test`;
    await page.getByLabel("Invite by email").fill(invitee);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(toast(page, "success").filter({ hasText: invitee })).toBeVisible();
    await expect(page.getByText(invitee, { exact: true })).toBeVisible();

    // Change role
    const resRow = page.getByRole("row", { name: /Nadia Chowdhury/ });
    await resRow.getByLabel("Role for Nadia Chowdhury").selectOption("supervisor");
    await resRow.getByRole("button", { name: "Save" }).click();
    await expect(toast(page, "success").filter({ hasText: "Nadia Chowdhury is now supervisor" })).toBeVisible();
    await expect
      .poll(async () => {
        const [m] = await dbQuery(
          "select role from tenant_memberships where tenant_id = 'tenant-bio-lab' and user_id = ?",
          [userId("bio-res")],
        );
        return m?.role;
      })
      .toBe("supervisor");

    // Per-tenant disable & re-enable
    page.once("dialog", (d) => d.accept());
    await resRow.getByRole("button", { name: "Disable" }).click();
    await expect(resRow.getByText("Disabled", { exact: true })).toBeVisible();
    page.once("dialog", (d) => d.accept());
    await resRow.getByRole("button", { name: "Enable" }).click();
    await expect(resRow.getByText("Disabled", { exact: true })).toHaveCount(0);
  });
});

test.describe("join policies and group-invite auto-join", () => {
  test("/join/default is open and /join/bio-lab enforces domains unless invited to a group", async ({ page }) => {
    // 1. Open join on default + blocked on bio-lab (non-bio.test)
    const outsideEmail = `${unique("ext")}@example.org`;
    await registerAndVerify(page, outsideEmail);
    await page.goto("/join/default");
    await page.getByRole("button", { name: "Join ResearchHub" }).click();
    await expect(page).toHaveURL(/\/t\/default\/dashboard$/);

    await page.goto("/join/bio-lab");
    await expect(page.getByText(/doesn't match this workspace's allowed domains/)).toBeVisible();

    // 2. Bio supervisor invites outsideEmail to Genomics Group -> /join/bio-lab now allowed!
    await page.context().clearCookies();
    await login(page, "bio-sup@bio.test");
    await page.goto(`/t/bio-lab/groups/${await getGroupId("Genomics Group")}`);
    await page.getByRole("button", { name: "Invite member" }).click();
    await page.getByLabel("Email address").fill(outsideEmail);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(toast(page, "success")).toBeVisible();

    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill(outsideEmail);
    await page.getByLabel("Password").fill("longpass123");
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL((u) => u.pathname !== "/login");
    await page.goto("/join/bio-lab");
    await page.getByRole("button", { name: "Join BioAI Lab" }).click();
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);

    // 3. @bio.test user joins bio-lab directly without invite
    await page.context().clearCookies();
    const bioEmail = `${unique("scientist")}@bio.test`;
    await registerAndVerify(page, bioEmail);
    await page.goto("/join/bio-lab");
    await page.getByRole("button", { name: "Join BioAI Lab" }).click();
    await expect(page).toHaveURL(/\/t\/bio-lab\/dashboard$/);
  });

  test("accepting a group invite on /workspaces auto-joins as researcher and never re-enables disabled members", async ({ page }) => {
    const email = `${unique("autojoin")}@example.org`;
    await registerAndVerify(page, email);

    // Invite to Genomics Group (bio-lab)
    await page.context().clearCookies();
    await login(page, "bio-sup@bio.test");
    const genomicsId = await getGroupId("Genomics Group");
    await page.goto(`/t/bio-lab/groups/${genomicsId}`);
    await page.getByRole("button", { name: "Invite member" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(toast(page, "success")).toBeVisible();

    // Accept on /workspaces -> creates researcher membership in bio-lab
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("longpass123");
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).toHaveURL(/\/workspaces$/);
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(page).toHaveURL(new RegExp(`/t/bio-lab/groups/${genomicsId}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Genomics Group" })).toBeVisible();

    const [createdUser] = await dbQuery("select id from users where email = ?", [email]);
    const [m] = await dbQuery(
      "select role, disabled from tenant_memberships where tenant_id = 'tenant-bio-lab' and user_id = ?",
      [String(createdUser.id)],
    );
    expect(m).toMatchObject({ role: "researcher", disabled: 0 });

    // Disabled membership + pending group invite: accepting must NOT re-enable the member
    await dbQuery(
      "update tenant_memberships set disabled = 1 where tenant_id = 'tenant-bio-lab' and user_id = ?",
      [String(createdUser.id)],
    );
    await dbQuery("delete from group_members where group_id = ? and user_id = ?", [genomicsId, String(createdUser.id)]);
    await dbQuery(
      "insert into group_invites (id, tenant_id, group_id, email, invited_by_id, status, created_at) values (?, 'tenant-bio-lab', ?, ?, ?, 'pending', ?)",
      [`inv-${Date.now()}`, genomicsId, email, userId("bio-sup"), Math.floor(Date.now() / 1000)],
    );

    await page.goto("/workspaces");
    await expect(page.getByRole("button", { name: "Accept" })).toBeVisible();
    await page.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page, "error")).toBeVisible();
    const [stillDisabled] = await dbQuery(
      "select disabled from tenant_memberships where tenant_id = 'tenant-bio-lab' and user_id = ?",
      [String(createdUser.id)],
    );
    expect(Number(stillDisabled.disabled)).toBe(1);
  });
});

test.describe("per-tenant calendar feeds", () => {
  test("feeds are tenant-isolated and disabling in one tenant revokes only that feed", async ({ page }) => {
    await login(page, "dual@lab.test");

    // Create default feed
    await page.goto("/t/default/calendar");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const defaultUrl = await page.getByLabel(/Your calendar link/).inputValue();

    // Create bio-lab feed
    await page.goto("/t/bio-lab/calendar");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const bioUrl = await page.getByLabel(/Your calendar link/).inputValue();
    expect(bioUrl).not.toBe(defaultUrl);

    // Fetch unauthenticated: each contains only its tenant's events
    await page.context().clearCookies();
    const defaultIcs = (await (await page.request.get(defaultUrl)).text()).replace(/\r\n /g, "");
    const bioIcs = (await (await page.request.get(bioUrl)).text()).replace(/\r\n /g, "");
    expect(defaultIcs).not.toContain("Nature Methods");
    expect(defaultIcs).not.toContain(BIO_TASK);
    expect(defaultIcs).not.toContain(DEFAULT_TASK); // not dual's task, check default URL/venue
    expect(defaultIcs).toContain("ICCIT");
    expect(bioIcs).toContain("Nature Methods");
    expect(bioIcs).toContain("Audit protein variant test set");
    expect(bioIcs).not.toContain("ICCIT");

    // bio-admin disables dual@lab.test in bio-lab
    await login(page, "bio-admin@bio.test");
    await page.goto("/t/bio-lab/admin/users");
    const dualRow = page.getByRole("row", { name: /Farhan Karim/ });
    page.once("dialog", (d) => d.accept());
    await dualRow.getByRole("button", { name: "Disable" }).click();
    await expect(dualRow.getByText("Disabled", { exact: true })).toBeVisible();

    // bio-lab feed is revoked (404), default feed remains active (200)
    expect((await page.request.get(bioUrl)).status()).toBe(404);
    expect((await page.request.get(defaultUrl)).status()).toBe(200);
  });
});

test.describe("platform tenancy toggles", () => {
  test("disabling self-serve workspace creation blocks regular users while super-admin can still provision", async ({
    page,
    browser,
  }) => {
    await login(page, "admin@lab.test");
    await page.goto("/platform");
    await page.getByLabel(/Allow self-serve workspace creation/).uncheck();
    await page.getByRole("button", { name: "Save tenancy settings" }).click();
    await expect(toast(page, "success")).toBeVisible();

    // Regular user (arif) sees no Create workspace button / sidebar link and gets /forbidden on /workspaces/new
    const userCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const userPage = await userCtx.newPage();
    await login(userPage, "arif@lab.test");
    await userPage.goto("/workspaces");
    await expect(userPage.getByRole("link", { name: /Create workspace/i })).toHaveCount(0);
    await userPage.goto("/t/default/dashboard");
    await userPage.locator("details summary", { hasText: "Workspace: ResearchHub" }).click();
    await expect(userPage.locator('aside a[href="/workspaces/new"]')).toHaveCount(0);
    await userPage.goto("/workspaces/new");
    await expect(userPage).toHaveURL(/\/forbidden$/);
    await userCtx.close();

    // Super-admin can still create a tenant in /platform/tenants
    await page.goto("/platform/tenants");
    const slug = unique("adminlab").replace(/[^a-z0-9-]/g, "").slice(0, 40);
    await page.getByLabel("Workspace name").fill("Admin Provisioned Lab");
    await page.getByLabel("Workspace URL").fill(slug);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(toast(page, "success")).toBeVisible();
    await expect(page.getByText("Admin Provisioned Lab", { exact: true })).toBeVisible();
  });

  test("single-tenant mode pauses secondary workspaces, enforces classic /register, protects primary, and restores cleanly", async ({
    page,
    browser,
  }) => {
    test.setTimeout(60_000);
    // 0. Create per-tenant .ics calendar feeds for dual@lab.test BEFORE toggling single-tenant mode
    const dualCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const dualPage = await dualCtx.newPage();
    await login(dualPage, "dual@lab.test");
    await dualPage.goto("/t/default/calendar");
    await dualPage.getByRole("button", { name: "Make my calendar link" }).click();
    const defaultCalUrl = await dualPage.getByLabel(/Your calendar link/).inputValue();
    await dualPage.goto("/t/bio-lab/calendar");
    await dualPage.getByRole("button", { name: "Make my calendar link" }).click();
    const bioCalUrl = await dualPage.getByLabel(/Your calendar link/).inputValue();

    // 1. Super-admin switches to Single-tenant mode (primary = default)
    await login(page, "admin@lab.test");
    await page.goto("/platform");
    await page.getByLabel("Primary workspace", { exact: true }).selectOption("tenant-default");
    await page.getByRole("radio", { name: /Single-tenant mode/ }).check();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Save tenancy settings" }).click();
    await expect(toast(page, "success")).toBeVisible();

    // platform_settings_changed logged on /platform/security
    await page.goto("/platform/security?type=platform_settings_changed");
    await expect(page.getByText("Platform settings").first()).toBeVisible();

    // 2. Super-admin still sees "Platform admin →" link in primary workspace sidebar and can open /platform
    await page.goto("/t/default/dashboard");
    await expect(page.locator("details summary", { hasText: "Workspace:" })).toHaveCount(0);
    await expect(page.locator('aside a[href="/platform"]')).toBeVisible();

    // 3. On /platform/tenants, default is Primary / Protected while primary; bio-lab is Paused (single-tenant)
    await page.goto("/platform/tenants");
    await expect(page.getByRole("status").getByText(/Single-tenant mode is active/)).toBeVisible();
    const defaultRow = page.getByRole("row", { name: /ResearchHub/ });
    await expect(defaultRow.getByText("Primary", { exact: true })).toBeVisible();
    await expect(defaultRow.getByText("Protected while primary")).toBeVisible();
    await expect(defaultRow.getByRole("button", { name: "Suspend" })).toHaveCount(0);
    const bioRow = page.getByRole("row", { name: /BioAI Lab/ });
    await expect(bioRow.getByText("Paused (single-tenant)")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Create a workspace" })).toHaveCount(0);

    // 4. dual@lab.test: bio-lab redirects to /t/default/dashboard; API 403; /join/bio-lab unavailable; bio .ics 404 vs default 200
    await dualPage.goto("/t/bio-lab/dashboard");
    await expect(dualPage).toHaveURL(/\/t\/default\/dashboard$/);
    expect((await dualPage.request.get("/api/t/bio-lab/search?q=Protein")).status()).toBe(403);
    await dualPage.goto("/join/bio-lab");
    await expect(dualPage.getByText(/currently unavailable because single-tenant mode is enabled/i)).toBeVisible();
    await dualCtx.close();

    const anonCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const anonPage = await anonCtx.newPage();
    expect((await anonPage.request.get(bioCalUrl)).status()).toBe(404);
    expect((await anonPage.request.get(defaultCalUrl)).status()).toBe(200);
    await anonCtx.close();

    // 5. bio-only user is blocked from bio-lab and redirected to /forbidden
    const bioOnlyCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const bioOnlyPage = await bioOnlyCtx.newPage();
    await login(bioOnlyPage, "bio-res@bio.test", undefined, /\/join\/default$/);
    await bioOnlyPage.goto("/t/bio-lab/dashboard");
    await expect(bioOnlyPage).toHaveURL(/\/forbidden$/);
    await bioOnlyCtx.close();

    // 6. Regular primary member sees no workspace switcher, and /workspaces redirects straight to /t/default/dashboard
    const arifCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const arifPage = await arifCtx.newPage();
    await login(arifPage, "arif@lab.test");
    await expect(arifPage).toHaveURL(/\/t\/default\/dashboard$/);
    await expect(arifPage.locator("details summary", { hasText: "Workspace:" })).toHaveCount(0);
    await arifPage.goto("/workspaces");
    await expect(arifPage).toHaveURL(/\/t\/default\/dashboard$/);
    await arifCtx.close();

    // 7. Classic /register enforces primary workspace's registrationMode
    //    a) domains = ["uni.edu"] -> @gmail.com refused at /register with 0 users created
    await page.goto("/t/default/admin/settings");
    await page.getByRole("radio", { name: /Restricted to email domains/ }).check();
    await page.getByLabel("Allowed email domains").fill("uni.edu");
    await page.getByRole("button", { name: /Save settings/i }).click();
    await expect(toast(page, "success")).toBeVisible();

    const regCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const regPage = await regCtx.newPage();
    const blockedEmail = `${unique("blocked")}@gmail.com`;
    await regPage.goto("/register");
    await regPage.getByLabel("Full name").fill("Blocked User");
    await regPage.getByLabel("Email").fill(blockedEmail);
    await regPage.getByLabel("Password", { exact: true }).fill("longpass123");
    await regPage.getByLabel("Confirm password").fill("longpass123");
    await regPage.getByRole("button", { name: "Create account" }).click();
    await expect(regPage.getByText(/Registration is limited to @uni\.edu emails/)).toBeVisible();
    const blockedRows = await dbQuery("select id from users where email = ?", [blockedEmail]);
    expect(blockedRows).toHaveLength(0);

    //    b) open -> new user registers, verifies email, and lands straight on /t/default/dashboard?verified=1
    await page.goto("/t/default/admin/settings");
    await page.getByRole("radio", { name: /^Open\b/ }).check();
    await page.getByRole("button", { name: /Save settings/i }).click();
    await expect(toast(page, "success")).toBeVisible();

    const openEmail = `${unique("classic")}@example.org`;
    await registerAndVerify(regPage, openEmail);
    await regPage.goto("/?verified=1");
    await expect(regPage).toHaveURL(/\/t\/default\/dashboard\?verified=1$/);
    const [newUser] = await dbQuery("select id from users where email = ?", [openEmail]);
    const [newMembership] = await dbQuery(
      "select role, disabled from tenant_memberships where tenant_id = 'tenant-default' and user_id = ?",
      [String(newUser.id)],
    );
    expect(newMembership).toMatchObject({ role: "researcher", disabled: 0 });
    await regCtx.close();

    // 8. Re-enabling Multi-tenant mode restores bio-lab pages, APIs, workspace switcher, and .ics feed immediately
    await page.goto("/platform");
    await page.getByRole("radio", { name: /Multi-tenant mode/ }).check();
    await page.getByRole("button", { name: "Save tenancy settings" }).click();
    await expect(toast(page, "success")).toBeVisible();

    const restoredCtx = await browser.newContext({ baseURL: WORKER_ORIGIN });
    const restoredPage = await restoredCtx.newPage();
    await login(restoredPage, "dual@lab.test");
    await expect(restoredPage).toHaveURL(/\/workspaces$/);
    await restoredPage.goto("/t/bio-lab/dashboard");
    await expect(restoredPage).toHaveURL(/\/t\/bio-lab\/dashboard$/);
    await expect(restoredPage.locator("details summary", { hasText: "Workspace: BioAI Lab" })).toBeVisible();
    expect((await restoredPage.request.get("/api/t/bio-lab/search?q=Protein")).status()).toBe(200);
    expect((await restoredPage.request.get(bioCalUrl)).status()).toBe(200);
    await restoredCtx.close();
  });
});

test.describe("Batch 1 CRUD and bug fixes", () => {
  test("platform admin edits/deletes workspaces, assigns admin, and blocks suspending last active workspace", async ({
    page,
  }) => {
    await login(page, "admin@lab.test");
    await page.goto("/platform/tenants");

    // Create temporary workspace via form (with slug)
    const slug = unique("tempws").replace(/[^a-z0-9-]/g, "").slice(0, 40);
    await page.getByLabel("Workspace name").fill("Temp Workspace");
    await page.getByLabel("Workspace URL slug").fill(slug);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.locator('[data-toast="success"]').filter({ hasText: 'Workspace "Temp Workspace" created' })).toBeVisible();

    // Edit workspace name, description & timezone
    const row = page.getByRole("row", { name: /Temp Workspace/ });
    await row.locator("details summary", { hasText: "Edit" }).click();
    await row.getByLabel("Name", { exact: true }).fill("Temp Workspace Renamed");
    await row.getByLabel("Description").fill("Updated description");
    await row.getByLabel("Timezone").selectOption("UTC");
    await row.getByRole("button", { name: "Save changes" }).click();
    await expect(page.locator('[data-toast="success"]').filter({ hasText: 'Updated "Temp Workspace Renamed"' })).toBeVisible();

    const renamedRow = page.getByRole("row", { name: /Temp Workspace Renamed/ });
    await expect(renamedRow.getByText("· UTC")).toBeVisible();

    // Assign another admin
    await renamedRow.getByLabel("User email").fill("kamal@lab.test");
    await renamedRow.getByRole("button", { name: "Assign as admin" }).click();
    await expect(page.locator('[data-toast="success"]').filter({ hasText: /is now an admin in Temp Workspace Renamed/ })).toBeVisible();

    // Delete workspace with slug confirmation
    await renamedRow.getByLabel(`Type "${slug}" to delete`).fill(slug);
    await renamedRow.getByRole("button", { name: "Delete workspace" }).click();
    await expect(page.locator('[data-toast="success"]').filter({ hasText: 'Deleted workspace "Temp Workspace Renamed"' })).toBeVisible();
    await expect(page.getByRole("row", { name: /Temp Workspace Renamed/ })).toHaveCount(0);

    // Suspending bio-lab leaves ResearchHub as Last active (no Suspend button on ResearchHub)
    const bioRow = page.getByRole("row", { name: /BioAI Lab/ });
    page.once("dialog", (d) => d.accept());
    await bioRow.getByRole("button", { name: "Suspend" }).click();
    await expect(bioRow.getByText("suspended")).toBeVisible();
    const defaultRow = page.getByRole("row", { name: /ResearchHub/ });
    await expect(defaultRow.getByText("Last active")).toBeVisible();
    await expect(defaultRow.getByRole("button", { name: "Suspend" })).toHaveCount(0);
  });

  test("platform admin creates, edits, deletes global user and cannot disable sole admin of a workspace", async ({
    page,
  }) => {
    await login(page, "admin@lab.test");
    await page.goto("/platform/users");

    // Sole admin of bio-lab cannot be disabled globally
    const bioAdminRow = page.getByRole("row", { name: /Bio Admin/ });
    page.once("dialog", (d) => d.accept());
    await bioAdminRow.getByRole("button", { name: "Disable" }).click();
    await expect(toast(page, "error")).toContainText(/sole active admin/i);

    // Create a global user
    const email = `${unique("newuser")}@example.org`;
    const createForm = page.locator("form").filter({ has: page.getByRole("button", { name: "Create user" }) });
    await createForm.getByLabel("Full name").fill("Dr. Batch One");
    await createForm.getByLabel("Email", { exact: true }).fill(email);
    await createForm.getByLabel("Designation (optional)").fill("Research Fellow");
    await createForm.getByLabel("Department (optional)").fill("Physics");
    await createForm.getByRole("button", { name: "Create user" }).click();
    await expect(page.getByTestId("created-temp-password")).toBeVisible();

    // Edit user profile
    const userRow = page.getByRole("row", { name: /Dr\. Batch One/ });
    await userRow.locator("details summary", { hasText: "Edit" }).click();
    await userRow.getByLabel("Name", { exact: true }).fill("Dr. Batch Updated");
    await userRow.getByLabel("Department").fill("Applied Physics");
    await userRow.getByRole("button", { name: "Save user" }).click();
    await expect(page.locator('[data-toast="success"]').filter({ hasText: "Updated Dr. Batch Updated" })).toBeVisible();

    const updatedRow = page.getByRole("row", { name: /Dr\. Batch Updated/ });
    await expect(updatedRow.getByText(/Applied Physics/)).toBeVisible();

    // Delete newly created unused user
    page.once("dialog", (d) => d.accept());
    await updatedRow.getByRole("button", { name: "Delete user" }).click();
    await expect(page.locator('[data-toast="success"]').filter({ hasText: `Deleted ${email}` })).toBeVisible();
    await expect(page.getByRole("row", { name: /Dr\. Batch Updated/ })).toHaveCount(0);
  });

  test("tenant admin edits member designation/department, sees join link, and cannot demote active supervisor", async ({
    page,
  }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/admin/users");

    await expect(page.getByTestId("workspace-join-url")).toContainText("/join/default");

    // Edit own designation and department
    const adminRow = page.getByRole("row", { name: /Admin/ }).first();
    await adminRow.locator("details summary", { hasText: "Edit" }).click();
    await adminRow.getByLabel("Designation").fill("Lab Director");
    await adminRow.getByLabel("Department").fill("CSE");
    await adminRow.getByRole("button", { name: "Save details" }).click();
    await expect(toast(page, "success")).toBeVisible();
    await expect(adminRow.getByText("Lab Director")).toBeVisible();
    await expect(adminRow.getByText("CSE")).toBeVisible();

    // Cannot demote kamal while supervising Network Security Lab
    const kamalRow = page.getByRole("row", { name: /Kamal/ });
    await kamalRow.getByLabel(/Role for /).selectOption("researcher");
    await kamalRow.getByRole("button", { name: "Save" }).click();
    await expect(toast(page, "error")).toContainText(/supervises/i);
  });

  test("venue detail page works, calendar revoke+recreate shows new URL, and settings timezone + hidden domains save", async ({
    page,
  }) => {
    await login(page, "admin@lab.test");

    // Venue detail page (fixes Calendar venue 404)
    const [venue] = await dbQuery("select id, name from venues where tenant_id = 'tenant-default' limit 1");
    const res = await page.goto(`/t/default/venues/${String(venue.id)}`);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: String(venue.name) })).toBeVisible();

    // Calendar revoke -> recreate immediately shows new secret URL
    await page.goto("/t/default/calendar");
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const firstUrl = await page.getByLabel(/Your calendar link/).inputValue();
    await page.getByRole("button", { name: "Turn off the link" }).click();
    await expect(page.getByLabel(/Your calendar link/)).toHaveCount(0);
    await page.getByRole("button", { name: "Make my calendar link" }).click();
    const secondUrl = await page.getByLabel(/Your calendar link/).inputValue();
    expect(secondUrl).toContain("/api/calendar/");
    expect(secondUrl).not.toBe(firstUrl);

    // Settings timezone save & switching away from domains with invalid domain
    await page.goto("/t/default/admin/settings");
    await page.getByRole("radio", { name: /Restricted to email domains/ }).check();
    await page.getByLabel("Allowed email domains").fill("not-a-valid-domain");
    await page.getByRole("radio", { name: /^Open\b/ }).check();
    await page.getByLabel("Timezone").selectOption("UTC");
    await page.getByRole("button", { name: /Save settings/i }).click();
    await expect(toast(page, "success")).toBeVisible();
  });
});
