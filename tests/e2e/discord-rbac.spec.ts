import { expect, login, resetDb, test } from "./helpers";

test.describe("Discord-style RBAC (custom roles, hierarchy, invites, and group overrides)", () => {
  test.beforeEach(async () => {
    await resetDb();
  });

  test("custom role creation, multi-role assignment, and granular permission enforcement", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/admin/roles");

    // Seeded starter presets exist
    await expect(page.getByRole("heading", { name: "Roles & permissions", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Admin/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Supervisor/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Researcher/ })).toBeVisible();

    // Create a custom role "Venue Curator" with `manage_venues`
    await page.getByRole("button", { name: "+ New role" }).click();
    await page.getByLabel("Role name").fill("Venue Curator");
    await page.getByLabel("Description (optional)").fill("Maintains conference and journal deadlines.");
    await page.getByLabel("Manage venues").check();
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page.getByRole("button", { name: /^Venue Curator/ })).toBeVisible();

    // Assign "Venue Curator" to Arif Hasan via the multi-role dialog on /admin/users
    await page.goto("/t/default/admin/users");
    const arifRow = page.getByRole("row", { name: "Arif Hasan" });
    await arifRow.getByRole("button", { name: "Roles" }).click();
    const dialog = page.getByRole("dialog", { name: "Manage roles for Arif Hasan" });
    await dialog.getByLabel("Venue Curator").check();
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect(dialog).not.toBeVisible();
    await expect(arifRow.getByText("Venue Curator").first()).toBeVisible();

    // Sign in as Arif: can add a venue, sees colored role pill, still blocked from admin routes
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await expect(page.locator("aside").getByText("Venue Curator")).toBeVisible();

    await page.goto("/t/default/venues");
    await page.getByRole("button", { name: "Add venue" }).click();
    const venueDialog = page.getByRole("dialog", { name: "Add a venue" });
    await venueDialog.getByLabel("Venue name").fill("Discord RBAC Conf 2027");
    await venueDialog.getByRole("button", { name: "Create venue" }).click();
    await expect(page.getByText("Discord RBAC Conf 2027", { exact: true })).toBeVisible();

    await page.goto("/t/default/admin/roles");
    await expect(page).toHaveURL(/\/t\/default\/forbidden/);
    await page.goto("/t/default/admin/users");
    await expect(page).toHaveURL(/\/t\/default\/forbidden/);
  });

  test("role hierarchy anti-escalation prevents lower role managers from editing higher roles or admins", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/admin/roles");

    // Admin creates "Role Manager" (positioned below Admin) with manage_roles + manage_members + manage_venues
    await page.getByRole("button", { name: "+ New role" }).click();
    await page.getByLabel("Role name").fill("Role Manager");
    await page.getByLabel("Manage roles").check();
    await page.getByLabel("Manage members").check();
    await page.getByLabel("Manage venues").check();
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page.getByRole("button", { name: /^Role Manager/ })).toBeVisible();

    // Assign "Role Manager" to Sadia Islam (researcher)
    await page.goto("/t/default/admin/users");
    const sadiaRow = page.getByRole("row", { name: "Sadia Islam" });
    await sadiaRow.getByRole("button", { name: "Roles" }).click();
    const dialog = page.getByRole("dialog", { name: "Manage roles for Sadia Islam" });
    await dialog.getByLabel("Role Manager").check();
    await dialog.getByRole("button", { name: "Save roles" }).click();
    await expect(dialog).not.toBeVisible();

    // Sign in as Sadia: can access /admin/roles and create a lower role, cannot edit Admin or disable Lab Admin
    await page.context().clearCookies();
    await login(page, "sadia@lab.test");
    await page.goto("/t/default/admin/roles");
    await expect(page.getByRole("heading", { name: "Roles & permissions", exact: true })).toBeVisible();

    // Admin role is locked by hierarchy
    await page.getByRole("button", { name: /^Admin/ }).click();
    await expect(page.getByText(/sits at or above your highest role/i)).toBeVisible();

    // Sadia creates a lower role "Junior Curator" with a permission she possesses
    await page.getByRole("button", { name: "+ New role" }).click();
    await page.getByLabel("Role name").fill("Junior Curator");
    await page.getByLabel("Manage venues").check();
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page.getByRole("button", { name: /^Junior Curator/ })).toBeVisible();

    // On /admin/users, Lab Admin is protected by role hierarchy
    await page.goto("/t/default/admin/users");
    const adminRow = page.getByRole("row", { name: "Lab Admin" });
    await expect(adminRow.getByText("Protected by role hierarchy")).toBeVisible();
    await expect(adminRow.getByRole("button", { name: "Disable" })).toHaveCount(0);

    // Sadia can assign "Junior Curator" to Arif Hasan
    const arifRow = page.getByRole("row", { name: "Arif Hasan" });
    await arifRow.getByRole("button", { name: "Roles" }).click();
    const arifDialog = page.getByRole("dialog", { name: "Manage roles for Arif Hasan" });
    await arifDialog.getByLabel("Junior Curator").check();
    await arifDialog.getByRole("button", { name: "Save roles" }).click();
    await expect(arifDialog).not.toBeVisible();
    await expect(arifRow.getByText("Junior Curator").first()).toBeVisible();
  });

  test("custom role workspace invitation grants the invited custom role upon joining", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/admin/roles");

    await page.getByRole("button", { name: "+ New role" }).click();
    await page.getByLabel("Role name").fill("Deadline Editor");
    await page.getByLabel("Manage venues").check();
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page.getByRole("button", { name: /^Deadline Editor/ })).toBeVisible();

    // Invite an existing user from another workspace (Nadia, bio-res@bio.test) with the custom role
    await page.goto("/t/default/admin/users");
    await page.getByLabel("Invite by email").fill("bio-res@bio.test");
    await page.getByRole("combobox", { name: "Role", exact: true }).selectOption({ label: "Deadline Editor" });
    await page.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByText("bio-res@bio.test", { exact: true })).toBeVisible();

    // Nadia logs in and joins /join/default -> automatically gets the custom "Deadline Editor" role
    await page.context().clearCookies();
    await login(page, "bio-res@bio.test");
    await page.goto("/join/default");
    await page.getByRole("button", { name: /Join/i }).click();
    await expect(page).toHaveURL(/\/t\/default\/dashboard/);
    await expect(page.locator("aside").getByText("Deadline Editor")).toBeVisible();

    // Verify they actually have manage_venues permission
    await page.goto("/t/default/venues");
    await expect(page.getByRole("button", { name: "Add venue" })).toBeVisible();
  });

  test("per-group Discord overrides (Role Allow, Member Deny, Member Allow, and Admin immunity)", async ({ page }) => {
    await login(page, "admin@lab.test");

    // Create custom role "Cross-Lab Viewer" and assign it to Arif Hasan
    await page.goto("/t/default/admin/roles");
    await page.getByRole("button", { name: "+ New role" }).click();
    await page.getByLabel("Role name").fill("Cross-Lab Viewer");
    await page.getByRole("button", { name: "Create role" }).click();
    await expect(page.getByRole("button", { name: /^Cross-Lab Viewer/ })).toBeVisible();

    await page.goto("/t/default/admin/users");
    const arifRow = page.getByRole("row", { name: "Arif Hasan" });
    await arifRow.getByRole("button", { name: "Roles" }).click();
    const roleDlg = page.getByRole("dialog", { name: "Manage roles for Arif Hasan" });
    await roleDlg.getByLabel("Cross-Lab Viewer").check();
    await roleDlg.getByRole("button", { name: "Save roles" }).click();
    await expect(roleDlg).not.toBeVisible();

    // Open "Applied AI Lab" (Arif is NOT a member):
    // 1) Add Role override: Cross-Lab Viewer -> View group: Allow
    // 2) Add Member override: Arif Hasan -> Manage projects: Allow
    // 3) Add @everyone override: View group: Deny (to verify Admin immunity!)
    await page.goto("/t/default/groups");
    await page.getByRole("link", { name: "Applied AI Lab" }).click();
    await expect(page).toHaveURL(/\/t\/default\/groups\/[^/]+$/);
    const aiLabUrl = page.url();
    await expect(page.getByRole("heading", { name: /Group permissions/ })).toBeVisible();

    // Role override: Cross-Lab Viewer -> View group: Allow
    await page.getByRole("button", { name: "Add override" }).click();
    let ovDialog = page.getByRole("dialog", { name: "Add group permission override" });
    await ovDialog.getByLabel("Override role").selectOption({ label: "Cross-Lab Viewer" });
    await ovDialog.getByRole("button", { name: "View group: Allow" }).click();
    await ovDialog.getByRole("button", { name: "Save override" }).click();
    await expect(ovDialog).not.toBeVisible();

    // Member override: Arif Hasan -> Manage projects: Allow
    await page.getByRole("button", { name: "Add override" }).click();
    ovDialog = page.getByRole("dialog", { name: "Add group permission override" });
    await ovDialog.getByRole("button", { name: "Member override" }).click();
    await ovDialog.getByLabel("Override member").selectOption({ label: "Arif Hasan (arif@lab.test)" });
    await ovDialog.getByRole("button", { name: "Manage projects: Allow" }).click();
    await ovDialog.getByRole("button", { name: "Save override" }).click();
    await expect(ovDialog).not.toBeVisible();

    // @everyone override: View group: Deny (Admin must remain immune!)
    await page.getByRole("button", { name: "Add override" }).click();
    ovDialog = page.getByRole("dialog", { name: "Add group permission override" });
    await ovDialog.getByLabel("Override role").selectOption({ label: "Researcher (@everyone)" });
    await ovDialog.getByRole("button", { name: "View group: Deny" }).click();
    await ovDialog.getByRole("button", { name: "Save override" }).click();
    await expect(ovDialog).not.toBeVisible();

    // Admin reloads Applied AI Lab — completely immune to @everyone Deny
    await page.reload();
    await expect(page.getByRole("heading", { name: "Applied AI Lab" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Group permissions (3)" })).toBeVisible();

    // Open "Network Security Lab" (Arif IS a member):
    // Add Member override: Arif Hasan -> View group: Deny
    await page.goto("/t/default/groups");
    await page.getByRole("link", { name: "Network Security Lab" }).click();
    await expect(page).toHaveURL(/\/t\/default\/groups\/[^/]+$/);
    const secLabUrl = page.url();
    await page.getByRole("button", { name: "Add override" }).click();
    ovDialog = page.getByRole("dialog", { name: "Add group permission override" });
    await ovDialog.getByRole("button", { name: "Member override" }).click();
    await ovDialog.getByLabel("Override member").selectOption({ label: "Arif Hasan (arif@lab.test)" });
    await ovDialog.getByRole("button", { name: "View group: Deny" }).click();
    await ovDialog.getByRole("button", { name: "Save override" }).click();
    await expect(ovDialog).not.toBeVisible();

    // Sign in as Arif and verify exact Discord precedence!
    await page.context().clearCookies();
    await login(page, "arif@lab.test");
    await page.goto("/t/default/groups");

    // Arif gained Applied AI Lab (Cross-Lab Viewer Role Allow > @everyone Deny)
    await expect(page.getByRole("link", { name: "Applied AI Lab" })).toBeVisible();
    // Arif lost Network Security Lab (Member Deny beats group membership!)
    await expect(page.getByRole("link", { name: "Network Security Lab" })).toHaveCount(0);

    // Inside Applied AI Lab, Arif sees "New project" via Member Allow override
    await page.goto(aiLabUrl);
    await expect(page.getByRole("heading", { name: "Applied AI Lab" })).toBeVisible();
    await expect(page.getByRole("link", { name: "New project" })).toBeVisible();

    // Direct navigation to Network Security Lab is forbidden
    await page.goto(secLabUrl);
    await expect(page).toHaveURL(/\/t\/default\/forbidden/);
  });
});
