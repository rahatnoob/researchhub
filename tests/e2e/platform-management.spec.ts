import { dbQuery, expect, getGroupId, login, resetDb, test } from "./helpers";

test.beforeEach(async () => {
  await resetDb();
});

test("global role editor protects sole admin, supervisor and disabled access", async ({ page }) => {
  await login(page, "admin@lab.test");
  await dbQuery("update tenant_memberships set disabled=1 where user_id='user-bio-res'");
  await page.goto("/platform/users");
  for (const [email, error] of [
    ["bio-admin@bio.test", "last active admin"],
    ["bio-sup@bio.test", "Reassign the research groups"],
  ]) {
    const row = page.getByRole("row").filter({ hasText: email });
    await row.locator("summary").filter({ hasText: "Edit" }).click();
    await expect(row.getByText(/Deletion blocked/)).toBeVisible();
    await row.getByLabel("Workspace", { exact: true }).selectOption("tenant-bio-lab");
    await row.getByLabel("Role", { exact: true }).selectOption("researcher");
    await row.getByRole("button", { name: "Add / update role" }).click();
    await expect(row.getByText(new RegExp(error))).toBeVisible();
  }
  const row = page.getByRole("row").filter({ hasText: "bio-res@bio.test" });
  await row.locator("summary").filter({ hasText: "Edit" }).click();
  await row.getByLabel("Workspace", { exact: true }).selectOption("tenant-bio-lab");
  await expect(row.getByText(/Current role/)).toContainText("disabled");
  await row.getByLabel(/Restore membership/).check();
  await row.getByRole("button", { name: "Add / update role" }).click();
  await expect(row.getByText(/Current role/)).toContainText("active");
  await page.getByLabel("All roles").selectOption("admin");
  await page.getByLabel("All workspaces").selectOption("tenant-bio-lab");
  await page.getByLabel("Email verification").selectOption("verified");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody")).toContainText("bio-admin@bio.test");
});

test("suspended lab requires admin handoff, exposes impact and paused links stay hidden", async ({ page }) => {
  await login(page, "admin@lab.test");
  await dbQuery("update tenants set status='suspended' where slug='bio-lab'");
  await dbQuery("update users set disabled=1 where id='user-bio-admin'");
  await page.goto("/platform/users");
  await expect(page.getByRole("row").filter({ hasText: "bio-admin@bio.test" })).toContainText("suspended");
  await page.goto("/platform/tenants?coverage=missing");
  const lab = page.getByRole("row").filter({ hasText: "BioAI Lab" });
  await expect(lab.getByText(/before reactivation/)).toBeVisible();
  await lab.locator("summary").click();
  await expect(lab.getByText(/Affected records/)).toContainText("groups");
  await lab.getByLabel("User email").fill("admin@lab.test");
  await lab.getByRole("button", { name: "Assign as admin" }).click();
  await expect(lab).toHaveCount(0);
  await page.goto("/platform/tenants");
  page.once("dialog", (d) => d.accept());
  await lab.getByRole("button", { name: "Reactivate" }).click();
  await expect(lab.getByRole("link", { name: /Open/ })).toBeVisible();
  await dbQuery("update platform_settings set multi_tenant_enabled=0,primary_tenant_id='tenant-default'");
  await page.reload();
  await expect(lab.getByText(/Paused/)).toBeVisible();
  await expect(lab.getByRole("link")).toHaveCount(0);
});

test("workspace rename redirects bookmarks and join links and reserves the old slug", async ({ page }) => {
  await login(page, "admin@lab.test");
  await page.goto("/platform/tenants");
  const row = page.getByRole("row").filter({ hasText: "ResearchHub" });
  await row.locator("summary").click();
  await row.getByLabel("URL slug").fill("renamed-lab");
  await expect(row.getByText(/Old workspace/)).toBeVisible();
  await row.getByRole("button", { name: "Save changes" }).click();
  await expect(page.locator('[data-toast="success"]')).toBeVisible();
  await page.getByLabel("Workspace name").fill("Conflicting lab");
  await page.getByLabel("Workspace URL slug").fill("default");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByText(/already taken/).first()).toBeVisible();
  await page.goto("/t/default/dashboard?verified=1");
  await expect(page).toHaveURL(/renamed-lab\/dashboard\?verified=1/);
  await page.goto("/join/default");
  await expect(page).toHaveURL(/join\/renamed-lab/);
});

test("members preview bulk invitations, correct pending offers, and see unavailable accounts", async ({ page }) => {
  await login(page, "bio-admin@bio.test");
  await dbQuery("update users set disabled=1 where id='user-bio-res'");
  await page.goto("/t/bio-lab/admin/users?status=unavailable&role=researcher");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody")).toContainText("Account unavailable");
  await expect(page.getByTestId("workspace-join-url")).toHaveText(/^http.*\/join\/bio-lab$/);
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.getByRole("button", { name: "Copy join link" }).click();
  await expect(page.getByText(/Copy failed/)).toBeVisible();
  await page.getByText("Invite multiple people").click();
  await page
    .getByLabel("Email addresses", { exact: true })
    .fill("first@bio.test FIRST@bio.test, second@bio.test, invalid, bio-res@bio.test");
  await page.getByLabel("Invitation role").selectOption("supervisor");
  await page.getByRole("button", { name: "Preview invitations" }).click();
  const preview = page.locator('ul[aria-live="polite"]');
  await expect(preview).toContainText("Duplicate");
  await expect(preview).toContainText("Invalid email");
  await expect(preview).toContainText("already a member");
  await page.getByRole("button", { name: "Invite 2 as supervisor" }).click();
  await expect(page.getByText("first@bio.test", { exact: true })).toBeVisible();
  const item = page.locator("li").filter({ has: page.getByText("first@bio.test", { exact: true }) });
  await item.getByText("Edit invitation").click();
  await item.getByLabel("Replacement email").fill("fixed@bio.test");
  await item.getByLabel("Replacement role").selectOption("researcher");
  await item.getByRole("button", { name: "Replace invitation" }).click();
  await expect(page.getByText("fixed@bio.test", { exact: true })).toBeVisible();
  expect(await dbQuery("select role from tenant_invites where email='fixed@bio.test'")).toMatchObject([
    { role: "researcher" },
  ]);
  expect(await dbQuery("select id from tenant_invites where email='first@bio.test'")).toHaveLength(0);
});

for (const order of ["combined", "group first", "workspace first", "revoked", "expired"]) {
  test("overlapping invitations · " + order, async ({ page }) => {
    await login(page, "arif@lab.test");
    const group = await getGroupId("Genomics Group");
    await dbQuery(
      "insert into group_invites (id,tenant_id,group_id,email,invited_by_id,status,created_at) values ('group-offer','tenant-bio-lab',?,'arif@lab.test','user-bio-sup','pending',unixepoch())",
      [group],
    );
    await dbQuery(
      "insert into tenant_invites (id,tenant_id,email,role,invited_by_id,status,created_at) values ('role-offer','tenant-bio-lab','arif@lab.test','supervisor','user-bio-admin','pending',unixepoch())",
    );
    await page.goto("/workspaces");
    const accept = page.getByRole("button", { name: "Accept", exact: true });
    const both = page.getByRole("button", { name: "Accept both as supervisor" });
    await expect(both).toBeVisible();
    if (order === "revoked" || order === "expired") {
      await dbQuery(
        order === "revoked"
          ? "delete from tenant_invites where id='role-offer'"
          : "update tenant_invites set expires_at=1 where id='role-offer'",
      );
      await both.click();
      await expect(page.locator('[data-toast="error"]')).toBeVisible();
      expect(
        await dbQuery("select * from tenant_memberships where user_id='user-arif' and tenant_id='tenant-bio-lab'"),
      ).toHaveLength(0);
      return;
    }
    if (order === "workspace first") {
      await accept.click();
      await expect(page).toHaveURL(/bio-lab\/dashboard/);
      await page.goto("/workspaces");
      await accept.click();
    } else if (order === "combined") await both.click();
    else await page.getByRole("button", { name: "Group only" }).click();
    await expect(page).toHaveURL(/bio-lab\/groups\//);
    if (order === "group first") {
      await page.goto("/workspaces");
      await page.getByRole("button", { name: "Accept supervisor role" }).click();
      await expect(page).toHaveURL(/bio-lab\/dashboard/);
    }
    expect(
      await dbQuery("select role from tenant_memberships where user_id='user-arif' and tenant_id='tenant-bio-lab'"),
    ).toMatchObject([{ role: "supervisor" }]);
    await page.goto("/workspaces");
    await expect(page.getByText("Pending invitations")).toHaveCount(0);
    await page.getByRole("link", { name: "Manage or leave workspace" }).first().click();
    await expect(page).toHaveURL(/account#membership-tenant-bio-lab/);
  });
}

test("security history keeps actor, dates, lab and event type past 100 entries", async ({ page }) => {
  await login(page, "admin@lab.test");
  await dbQuery(`with recursive x(n) as (select 1 union all select n+1 from x where n<101)
    insert into security_events(id,tenant_id,type,user_id,email,detail,created_at)
    select 'audit'||n,'tenant-bio-lab','role_changed','user-admin','lookup@example.org','Change '||n,1704067200+n from x`);
  await page.goto("/platform/security?type=role_changed&q=lookup");
  await page.getByLabel("All workspaces").selectOption("tenant-bio-lab");
  await page.getByLabel("From (UTC)").fill("2024-01-01");
  await page.getByLabel("To (UTC)").fill("2024-01-01");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/from=2024/);
  for (let i = 2; i <= 5; i++) {
    await page.getByRole("link", { name: "Next →" }).click();
    await expect(page.getByText("Page " + i, { exact: true })).toBeVisible();
  }
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.getByText("Change 1", { exact: true })).toBeVisible();
});

test("directory pagination retains filters and resets when searching", async ({ page }) => {
  await login(page, "admin@lab.test");
  await dbQuery(`with recursive x(n) as (select 1 union all select n+1 from x where n<26)
    insert into users(id,name,email,password_hash,created_at)
    select 'cohort'||n,'Cohort '||n,'cohort'||n||'@example.org','unused',unixepoch() from x`);
  await dbQuery(
    `insert into tenant_memberships(tenant_id,user_id,role,joined_at) select 'tenant-default',id,'researcher',unixepoch() from users where id like 'cohort%'`,
  );
  await dbQuery(
    `insert into tenants(id,slug,name,created_at,updated_at) select id,id,name,unixepoch(),unixepoch() from users where id like 'cohort%'`,
  );
  for (const path of ["/platform/users", "/t/default/admin/users", "/platform/tenants"]) {
    await page.goto(path + "?status=active&q=Cohort");
    await expect(page.locator("tbody tr")).toHaveCount(25);
    await page.getByRole("link", { name: "Next →" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await page.getByRole("searchbox").fill("Cohort 12");
    await expect(page).toHaveURL(/q=Cohort[+]12/);
    await expect(page.locator("tbody tr").first().locator("td").first()).toContainText("Cohort 12");
    expect(page.url()).toContain("status=active");
    expect(page.url()).not.toContain("page=2");
  }
});

test("bulk invitations preserve successes when retrying after rate limit", async ({ page }) => {
  await login(page, "bio-admin@bio.test");
  await page.goto("/t/bio-lab/admin/users");
  const key = "invite:tenant-bio-lab:user-bio-admin";
  await dbQuery("insert or replace into rate_limits(key,window_start,count) values(?,?,29)", [
    key,
    Math.floor(Date.now() / 3600000) * 3600000,
  ]);
  await page.getByText("Invite multiple people").click();
  await page.getByLabel("Email addresses", { exact: true }).fill("one@bio.test two@bio.test");
  await page.getByRole("button", { name: "Preview invitations" }).click();
  await page.getByRole("button", { name: "Invite 2 as researcher" }).click();
  await expect(page.getByText("one@bio.test", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Retry failed 1/ })).toBeVisible();
  await dbQuery("delete from rate_limits where key=?", [key]);
  await page.getByRole("button", { name: /Retry failed 1/ }).click();
  await expect(page.getByText("two@bio.test", { exact: true })).toBeVisible();
  expect(await dbQuery("select count from rate_limits where key=?", [key])).toMatchObject([{ count: 1 }]);
  await page.getByRole("button", { name: "Preview invitations" }).click();
  await expect(page.getByText(/already has a pending invitation/)).toHaveCount(2);
});

test("access help and membership leave do not expose inaccessible workspace names", async ({ page }) => {
  await login(page, "arif@lab.test");
  await page.goto("/workspaces");
  await page.getByRole("link", { name: "Manage or leave workspace" }).click();
  await expect(page).toHaveURL(/account#membership-tenant-default/);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.locator('[data-toast="success"]')).toContainText("left");
  await page.goto("/workspaces");
  await expect(page.getByText("No accessible workspaces.")).toBeVisible();
  await expect(page.getByText(/check your membership/)).toBeVisible();
  await expect(page.getByText("BioAI Lab")).toHaveCount(0);
});

test("platform flags adminless primary and requires confirmation to restore an admin", async ({ page }) => {
  await login(page, "admin@lab.test");
  await dbQuery("update tenant_memberships set disabled=1 where user_id='user-bio-admin'");
  await page.goto("/platform");
  const primary = page.getByLabel("Primary workspace", { exact: true });
  await expect(primary).toContainText("No active admin");
  await primary.selectOption("tenant-bio-lab");
  await page.getByRole("radio", { name: /Single-tenant mode/ }).check();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Save tenancy settings" }).click();
  await expect(page.getByText(/Choose a primary workspace with an active admin/).first()).toBeVisible();
  await page.goto("/platform/tenants");
  const row = page.getByRole("row").filter({ hasText: "BioAI Lab" });
  await row.locator("summary").click();
  await row.getByLabel("User email").fill("bio-admin@bio.test");
  await row.getByRole("button", { name: "Assign as admin" }).click();
  await expect(row.getByText(/Confirm restoration/)).toBeVisible();
  await row.getByLabel("User email").fill("bio-admin@bio.test");
  await row.getByLabel(/Restore access/).check();
  await row.getByRole("button", { name: "Assign as admin" }).click();
  await expect(row.getByText("No admin", { exact: true })).toHaveCount(0);
});

test("workspace removal preserves identity and an expired invitation can be refreshed and cancelled", async ({ page }) => {
  await login(page, "bio-admin@bio.test");
  await page.goto("/t/bio-lab/admin/users");
  const row = page.getByRole("row", { name: "Nadia Chowdhury" });
  page.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(row).toHaveCount(0);
  expect(await dbQuery("select disabled from users where id='user-bio-res'")).toMatchObject([{ disabled: 0 }]);
  await page.getByLabel("Invite by email").fill("bio-res@bio.test");
  await page.getByRole("button", { name: "Send invite" }).click();
  const invitation = page.locator("li").filter({ has: page.getByText("bio-res@bio.test", { exact: true }) });
  await expect(invitation).toBeVisible();
  await dbQuery("update tenant_invites set expires_at=1 where email='bio-res@bio.test'");
  await page.reload();
  await invitation.getByRole("button", { name: "Refresh" }).click();
  await expect(invitation.getByRole("button", { name: "Resend" })).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await invitation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(invitation).toHaveCount(0);
  expect(await dbQuery("select id from tenant_invites where email='bio-res@bio.test'")).toHaveLength(0);
});

test("copy join link gives a usable absolute URL in a fresh browser", async ({ page, browser }) => {
  await login(page, "bio-admin@bio.test");
  await page.goto("/t/bio-lab/admin/users");
  const origin = new URL(page.url()).origin;
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.getByRole("button", { name: "Copy join link" }).click();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toBe(origin + "/join/bio-lab");
  const fresh = await browser.newPage();
  try {
    const response = await fresh.goto(url);
    expect(response?.ok()).toBe(true);
    await expect(fresh.locator("body")).toContainText("BioAI Lab");
  } finally {
    await fresh.close();
  }
});

test("filtered directories distinguish no matches from an empty workspace", async ({ page }) => {
  await login(page, "admin@lab.test");
  await page.goto("/platform/tenants?coverage=missing&status=active");
  await expect(page.getByText("No workspaces match these filters.")).toBeVisible();
  await page.goto("/platform/users?status=disabled&role=super-admin");
  await expect(page.getByText("No users match these filters.")).toBeVisible();
  await page.goto("/t/default/admin/users?status=disabled&role=admin");
  await expect(page.getByText("No members match these filters.")).toBeVisible();
});
