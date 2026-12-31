// =============================================================
// Research groups
// Every test starts from freshly seeded data (beforeEach), so
// nothing depends on what another test changed.
// =============================================================

import type { Page } from "@playwright/test";
import { expect, test, getGroupId, login, resetDb, unique } from "./helpers";

const NSL = "Network Security Lab";

test.beforeEach(async () => {
  await resetDb();
});

// Open a group from the /groups list by clicking its card
async function openGroup(page: Page, name: string) {
  await page.goto("/t/default/groups");
  await page.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

// The "Invite member" dialog on a group page (a dialog, not an always-open form)
async function invite(page: Page, email: string) {
  if (!(await page.getByLabel("Email address").isVisible())) await page.getByRole("button", { name: "Invite member" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send invite" }).click();
}

test.describe("admin", () => {
  test("sees both groups and the New group button", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/groups");
    await expect(page.getByRole("link", { name: /Network Security Lab/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Applied AI Lab/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "New group" })).toBeVisible();
  });

  test("an empty name shows an error", async ({ page }) => {
    await login(page, "admin@lab.test");
    await page.goto("/t/default/groups/new");
    // Spaces get past the browser's "required" check, so this tests the server's zod check
    await page.getByLabel("Name").fill("   ");
    await page.getByLabel("Supervisor").selectOption({ label: "Dr. Nusrat Jahan" });
    await page.getByRole("button", { name: "Create group" }).click();
    await expect(page.getByText("Name must be at least 2 characters")).toBeVisible();
    await expect(page).toHaveURL(/\/t\/default\/groups\/new$/);
  });

  test("creating a group works", async ({ page }) => {
    const name = unique("Robotics Lab");
    await login(page, "admin@lab.test");
    await page.goto("/t/default/groups/new");
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Description").fill("Robots and control systems.");
    await page.getByLabel("Supervisor").selectOption({ label: "Dr. Nusrat Jahan" });
    await page.getByRole("button", { name: "Create group" }).click();

    // Lands on the new group's page, with the supervisor as lead
    await expect(page).toHaveURL(/\/t\/default\/groups\/[^/]+$/);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    // The header paragraph (the hidden "Edit group" textarea holds the same text)
    await expect(page.getByRole("paragraph").filter({ hasText: "Robots and control systems." })).toBeVisible();
    const leadRow = page.getByRole("row", { name: /Dr\. Nusrat Jahan/ });
    await expect(leadRow.getByText("lead", { exact: true })).toBeVisible();

    // ...and it shows up in the list
    await page.goto("/t/default/groups");
    await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
  });

  test("deleting a new group works", async ({ page }) => {
    const name = unique("Temp Group");
    await login(page, "admin@lab.test");
    await page.goto("/t/default/groups/new");
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Supervisor").selectOption({ label: "Dr. Kamal Hossain" });
    await page.getByRole("button", { name: "Create group" }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

    page.once("dialog", (dialog) => dialog.accept()); // say "OK" to the confirm() popup
    await page.getByRole("button", { name: "Delete group" }).click();

    await expect(page).toHaveURL(/\/t\/default\/groups$/);
    await expect(page.getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
  });

  test("delete is disabled on Network Security Lab", async ({ page }) => {
    await login(page, "admin@lab.test");
    await openGroup(page, NSL);
    await expect(page.getByRole("button", { name: "Delete group" })).toBeDisabled();
    await expect(page.getByText(/This group has 2 projects/)).toBeVisible();
  });
});

test.describe("kamal (supervisor) on Network Security Lab", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, "kamal@lab.test");
    await openGroup(page, NSL);
  });

  test("inviting arif says he's already a member", async ({ page }) => {
    await invite(page, "arif@lab.test");
    await expect(page.getByText("This person is already a member")).toBeVisible();
  });

  test("inviting sadia says there's already a pending invite", async ({ page }) => {
    await invite(page, "sadia@lab.test");
    await expect(page.getByText("This email already has a pending invite")).toBeVisible();
  });

  test("inviting mim works, then cancelling it works", async ({ page }) => {
    await invite(page, "mim@lab.test");
    await expect(page.getByText("Invitation sent to mim@lab.test")).toBeVisible();

    // The invite row is the one with a Cancel button (the activity feed also mentions mim)
    const mimInvite = page
      .getByRole("listitem")
      .filter({ hasText: "mim@lab.test" })
      .filter({ has: page.getByRole("button", { name: "Cancel" }) });
    await expect(mimInvite).toBeVisible();
    await mimInvite.getByRole("button", { name: "Cancel" }).click();
    await expect(mimInvite).toHaveCount(0);
  });

  test("removing Tanvir works after confirming", async ({ page }) => {
    const tanvirRow = page.getByRole("row", { name: /Tanvir Ahmed/ });

    // Clicking "Cancel" in the popup must NOT remove him
    page.once("dialog", (dialog) => dialog.dismiss());
    await tanvirRow.getByRole("button", { name: "Remove" }).click();
    await page.reload();
    await expect(tanvirRow).toBeVisible();

    // Clicking "OK" removes him
    let message = "";
    page.once("dialog", (dialog) => {
      message = dialog.message();
      void dialog.accept();
    });
    await tanvirRow.getByRole("button", { name: "Remove" }).click();
    await expect(tanvirRow).toHaveCount(0);
    expect(message).toBe("Remove Tanvir Ahmed from Network Security Lab?");

    // The lead can't be removed
    const kamalRow = page.getByRole("row", { name: /Dr\. Kamal Hossain/ });
    await expect(kamalRow.getByRole("button", { name: "Remove" })).toHaveCount(0);
  });

  test("edit group changes the name, with no supervisor dropdown", async ({ page }) => {
    const newName = unique("Network & Systems Security Lab");
    await page.getByText("Edit group").click(); // opens the <details> section
    await expect(page.getByLabel("Supervisor")).toHaveCount(0); // only admins get it

    await page.getByLabel("Name").fill(newName);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Group updated")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: newName })).toBeVisible();
  });
});

test.describe("sadia (invited researcher)", () => {
  test("sees the invite notice and can accept the invite", async ({ page }) => {
    await login(page, "sadia@lab.test");
    const notice = page.getByRole("link", { name: /You have 1 pending group invitation/ });
    await expect(notice).toBeVisible();

    await notice.click();
    await expect(page).toHaveURL(/\/t\/default\/groups$/);
    await expect(page.getByRole("link", { name: /Network Security Lab/ })).toHaveCount(0); // not a member yet

    const invitations = page.getByRole("heading", { name: "Pending invitations" });
    await expect(invitations).toBeVisible();
    await page.getByRole("button", { name: "Accept" }).click();

    await expect(page.getByRole("link", { name: /Network Security Lab/ })).toBeVisible();
    await expect(invitations).toHaveCount(0); // box hides when nothing is left

    // She can now open the group and is listed as a member
    await openGroup(page, NSL);
    await expect(page.getByRole("row", { name: /Sadia Islam/ })).toBeVisible();
  });
});

test.describe("mim (not a member)", () => {
  test("opening Network Security Lab's URL directly shows No access", async ({ page }) => {
    const id = await getGroupId(NSL);
    await login(page, "mim@lab.test");
    await page.goto(`/t/default/groups/${id}`);
    await expect(page).toHaveURL(/\/forbidden$/);
    await expect(page.getByRole("heading", { name: "No access" })).toBeVisible();
  });
});
