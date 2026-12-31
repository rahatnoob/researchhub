import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { createClient } from "@libsql/client";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

const TEST_DB_FILE = "test-tenancy.db";
const TEST_DB_URL = `file:${TEST_DB_FILE}`;

// Must be set BEFORE importing @/db/index so it connects to the isolated test DB
process.env.DATABASE_URL = TEST_DB_URL;

function removeTestDbFiles() {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    rmSync(`${TEST_DB_FILE}${suffix}`, { force: true });
  }
}

type DbModule = typeof import("../../src/db/index");
type SchemaModule = typeof import("../../src/db/schema");
type BackfillModule = typeof import("../../src/db/backfill-multitenant");
type TenantCoreModule = typeof import("../../src/lib/tenant-core");
type GroupsModule = typeof import("../../src/lib/groups");
type ProjectsModule = typeof import("../../src/lib/projects");
type SubmissionsModule = typeof import("../../src/lib/submissions");
type TasksModule = typeof import("../../src/lib/tasks");
type LibraryModule = typeof import("../../src/lib/library");
type ReviewsModule = typeof import("../../src/lib/reviews");
type CommentsModule = typeof import("../../src/lib/comments");
type ReportsModule = typeof import("../../src/lib/reports");
type CalendarModule = typeof import("../../src/lib/calendar");
type StatsModule = typeof import("../../src/lib/stats");
type LiveModule = typeof import("../../src/lib/live");
type UploadsModule = typeof import("../../src/lib/uploads");
type AttachmentsModule = typeof import("../../src/lib/attachments");
type PlatformSettingsModule = typeof import("../../src/lib/platform-settings");
type PermissionsModule = typeof import("../../src/lib/permissions");
type RbacModule = typeof import("../../src/lib/rbac");

let db: DbModule["db"];
let s: SchemaModule;
let backfill: BackfillModule;
let tc: TenantCoreModule;
let groups: GroupsModule;
let projects: ProjectsModule;
let submissions: SubmissionsModule;
let tasks: TasksModule;
let library: LibraryModule;
let reviews: ReviewsModule;
let comments: CommentsModule;
let reports: ReportsModule;
let calendar: CalendarModule;
let stats: StatsModule;
let live: LiveModule;
let uploads: UploadsModule;
let attachments: AttachmentsModule;
let ps: PlatformSettingsModule;
let perms: PermissionsModule;
let rbac: RbacModule;

async function clearAllTables() {
  await db.delete(s.emailOutbox);
  await db.delete(s.emailTokens);
  await db.delete(s.recoveryCodes);
  await db.delete(s.sessions);
  await db.delete(s.securityEvents);
  await db.delete(s.loginAttempts);
  await db.delete(s.rateLimits);
  await db.delete(s.activityLogs);
  await db.delete(s.notifications);
  await db.delete(s.commentMentions);
  await db.delete(s.comments);
  await db.delete(s.submissionReferences);
  await db.delete(s.projectReferences);
  await db.delete(s.reviewTargetVenues);
  await db.delete(s.reviewStudyTaxonomy);
  await db.delete(s.reviewTaxonomyNodes);
  await db.delete(s.reviewQualityAssessments);
  await db.delete(s.reviewQualityCriteria);
  await db.delete(s.reviewGapLinks);
  await db.delete(s.reviewGaps);
  await db.delete(s.reviewExistingReviews);
  await db.delete(s.reviewExtractionValues);
  await db.delete(s.reviewExtractionFields);
  await db.delete(s.reviewScreeningVotes);
  await db.delete(s.reviewStudies);
  await db.delete(s.reviewSearches);
  await db.delete(s.reviewChecklists);
  await db.delete(s.reviewProtocolChanges);
  await db.delete(s.reviewCriteria);
  await db.delete(s.reviewObjectives);
  await db.delete(s.reviewQuestions);
  await db.delete(s.literatureReviews);
  await db.delete(s.libraryReferences);
  await db.delete(s.taskAttachments);
  await db.delete(s.taskChecklistItems);
  await db.delete(s.pushOutbox);
  await db.delete(s.pushSubscriptions);
  await db.delete(s.reviewDecisions);
  await db.delete(s.manuscriptVersions);
  await db.delete(s.submissionAuthors);
  await db.delete(s.submissions);
  await db.delete(s.venues);
  await db.delete(s.tasks);
  await db.delete(s.milestones);
  await db.delete(s.projectMembers);
  await db.delete(s.projects);
  await db.delete(s.groupPermissionOverrides);
  await db.delete(s.groupInvites);
  await db.delete(s.groupMembers);
  await db.delete(s.researchGroups);
  await db.delete(s.tenantInvites);
  await db.delete(s.tenantMemberRoles);
  await db.delete(s.tenantRoles);
  await db.delete(s.tenantMemberships);
  await db.delete(s.platformSettings);
  await db.delete(s.tenants);
  await db.delete(s.users);
}

before(async () => {
  removeTestDbFiles();
  ({ db } = await import("../../src/db/index"));
  s = await import("../../src/db/schema");
  backfill = await import("../../src/db/backfill-multitenant");
  tc = await import("../../src/lib/tenant-core");
  groups = await import("../../src/lib/groups");
  projects = await import("../../src/lib/projects");
  submissions = await import("../../src/lib/submissions");
  tasks = await import("../../src/lib/tasks");
  library = await import("../../src/lib/library");
  reviews = await import("../../src/lib/reviews");
  comments = await import("../../src/lib/comments");
  reports = await import("../../src/lib/reports");
  calendar = await import("../../src/lib/calendar");
  stats = await import("../../src/lib/stats");
  live = await import("../../src/lib/live");
  uploads = await import("../../src/lib/uploads");
  attachments = await import("../../src/lib/attachments");
  ps = await import("../../src/lib/platform-settings");
  perms = await import("../../src/lib/permissions");
  rbac = await import("../../src/lib/rbac");

  await migrate(db, { migrationsFolder: "drizzle" });
});

after(() => {
  removeTestDbFiles();
});

describe("1. Zero-data-loss multi-tenant backfill & idempotency", () => {
  it("skips empty DB when forceCreateDefault is false", async () => {
    await clearAllTables();
    const res = await backfill.backfillMultiTenant(db);
    assert.equal(res.skippedEmptyDb, true);
    assert.equal(res.createdDefaultTenant, false);
    assert.equal((await db.select().from(s.tenants)).length, 0);
  });

  it("migrates orphan users and legacy notification links losslessly on contracted schema and is idempotent", async () => {
    await clearAllTables();

    await db.insert(s.tenants).values({
      id: "tenant-default",
      slug: "default",
      name: "Default Lab",
      status: "active",
    });

    await db.insert(s.users).values([
      {
        id: "u-admin",
        name: "Admin",
        email: "admin@cse.edu",
        passwordHash: "hash",
        isSuperAdmin: true,
        designation: "Office",
        department: "CSE",
      },
      {
        id: "u-sup",
        name: "Supervisor",
        email: "sup@cse.edu",
        passwordHash: "hash",
        designation: "Prof",
        department: "CSE",
      },
      {
        id: "u-res",
        name: "Disabled Researcher",
        email: "res@cse.edu",
        passwordHash: "hash",
        disabled: true,
      },
    ]);

    const [legacyGroup] = await db
      .insert(s.researchGroups)
      .values({ id: "g-legacy", name: "Systems Group", supervisorId: "u-sup", tenantId: "tenant-default" })
      .returning();

    await db.insert(s.projects).values({
      id: "p-legacy",
      groupId: legacyGroup.id,
      title: "Kernel Project",
      createdById: "u-sup",
      tenantId: "tenant-default",
    });

    await db.insert(s.notifications).values([
      { id: "n-workspace", userId: "u-sup", message: "Task update", link: "/tasks/123", tenantId: null },
      { id: "n-global-acct", userId: "u-sup", message: "New sign-in", link: "/account", tenantId: null },
      { id: "n-global-2fa", userId: "u-sup", message: "2FA reset", link: "/account/two-step", tenantId: null },
      { id: "n-global-null", userId: "u-sup", message: "System notice", link: null, tenantId: null },
    ]);

    await db.insert(s.securityEvents).values([
      { id: "se-tenant", type: "role_changed", userId: "u-admin", detail: "changed role", tenantId: null },
      { id: "se-global", type: "login_failed", email: "x@y.z", detail: "bad password", tenantId: null },
    ]);

    // First backfill run (no link rewrite yet)
    const first = await backfill.backfillMultiTenant(db);
    assert.equal(first.createdDefaultTenant, false);
    assert.equal(first.tenantId, "tenant-default");
    assert.equal(first.membershipsCreated, 3);

    const memberships = await db.select().from(s.tenantMemberships);
    assert.equal(memberships.length, 3);
    assert.equal(memberships.find((m) => m.userId === "u-admin")?.role, "admin");
    assert.equal(memberships.find((m) => m.userId === "u-res")?.disabled, true);

    const notifs = await db.select().from(s.notifications);
    const nById = new Map(notifs.map((n) => [n.id, n]));
    assert.equal(nById.get("n-workspace")!.tenantId, "tenant-default");
    assert.equal(nById.get("n-workspace")!.link, "/tasks/123");
    assert.equal(nById.get("n-global-acct")!.tenantId, null);
    assert.equal(nById.get("n-global-2fa")!.tenantId, null);
    assert.equal(nById.get("n-global-null")!.tenantId, null);

    const events = await db.select().from(s.securityEvents);
    const eById = new Map(events.map((e) => [e.id, e]));
    assert.equal(eById.get("se-tenant")!.tenantId, "tenant-default");
    assert.equal(eById.get("se-global")!.tenantId, null);

    // Second run with link rewrite — completely idempotent
    const second = await backfill.backfillMultiTenant(db, { rewriteNotificationLinks: true });
    assert.equal(second.createdDefaultTenant, false);
    assert.equal(second.membershipsCreated, 0);
    assert.equal(second.rowsUpdated.notifications, 0);
    assert.equal(second.rowsUpdated.notificationLinksRewritten, 1);

    const [wsNotif] = await db.select().from(s.notifications).where(eq(s.notifications.id, "n-workspace"));
    const [acctNotif] = await db.select().from(s.notifications).where(eq(s.notifications.id, "n-global-acct"));
    assert.equal(wsNotif.link, "/t/default/tasks/123");
    assert.equal(acctNotif.link, "/account");
  });
});

describe("2. Slug validation, tenant creation, join policies & group-invite auto-join", () => {
  before(async () => {
    await clearAllTables();
    await db.insert(s.users).values([
      { id: "u-creator", name: "Creator", email: "creator@uni.edu", passwordHash: "h" },
      { id: "u-alice", name: "Alice", email: "alice@uni.edu", passwordHash: "h" },
      { id: "u-bob", name: "Bob", email: "bob@other.org", passwordHash: "h" },
      { id: "u-disabled", name: "Disabled", email: "disabled@uni.edu", passwordHash: "h" },
    ]);
  });

  it("rejects reserved, invalid, and duplicate slugs", async () => {
    for (const bad of ["admin", "platform", "api", "t", "ab", "a--b", "-abc", "ABC!"]) {
      assert.equal(tc.isValidTenantSlug(bad), false, `expected ${bad} to be invalid`);
      const res = await tc.createTenantWithAdmin({ name: "Bad", slug: bad, creatorId: "u-creator" }, db);
      assert.equal(res.ok, false);
      assert.equal(res.reason, "invalid_slug");
    }

    const ok = await tc.createTenantWithAdmin({ name: "AI Lab", slug: "ai-lab", creatorId: "u-creator" }, db);
    assert.equal(ok.ok, true);

    const dup = await tc.createTenantWithAdmin({ name: "AI Lab 2", slug: "ai-lab", creatorId: "u-alice" }, db);
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, "slug_taken");

    assert.equal(tc.extractTenantSlugFromPathname("/t/ai-lab/projects/1"), "ai-lab");
    assert.equal(tc.extractTenantSlugFromPathname("/api/t/ai-lab/live"), "ai-lab");
    assert.equal(tc.extractTenantSlugFromPathname("/join/ai-lab"), "ai-lab");
    assert.equal(tc.extractTenantSlugFromPathname("/t/admin/settings"), null);
  });

  it("enforces open, domains, invite, and suspended join policies", async () => {
    const [openT] = await db
      .insert(s.tenants)
      .values({ id: "t-open", slug: "open-lab", name: "Open Lab", registrationMode: "open" })
      .returning();
    const [domainT] = await db
      .insert(s.tenants)
      .values({ id: "t-dom", slug: "dom-lab", name: "Domain Lab", registrationMode: "domains", allowedDomains: ["uni.edu"] })
      .returning();
    const [inviteT] = await db
      .insert(s.tenants)
      .values({ id: "t-inv", slug: "inv-lab", name: "Invite Lab", registrationMode: "invite" })
      .returning();
    const [suspT] = await db
      .insert(s.tenants)
      .values({ id: "t-susp", slug: "susp-lab", name: "Suspended Lab", status: "suspended" })
      .returning();

    // Open
    const jOpen = await tc.joinTenant(openT, { id: "u-bob", email: "bob@other.org", emailVerified: true }, { requireVerifiedEmail: true }, db);
    assert.equal(jOpen.ok, true);

    // Domain mismatch rejected; matching allowed
    const jDomBad = await tc.joinTenant(domainT, { id: "u-bob", email: "bob@other.org", emailVerified: true }, { requireVerifiedEmail: true }, db);
    assert.deepEqual(jDomBad, { ok: false, reason: "domain_not_allowed" });
    const jDomOk = await tc.joinTenant(domainT, { id: "u-alice", email: "alice@uni.edu", emailVerified: true }, { requireVerifiedEmail: true }, db);
    assert.equal(jDomOk.ok, true);

    // Invite-only rejected without invite
    const jInvBad = await tc.joinTenant(inviteT, { id: "u-bob", email: "bob@other.org", emailVerified: true }, { requireVerifiedEmail: true }, db);
    assert.deepEqual(jInvBad, { ok: false, reason: "invite_required" });

    // Pending group invite satisfies invite-only registration
    const [invGroup] = await db
      .insert(s.researchGroups)
      .values({ id: "g-inv", tenantId: inviteT.id, name: "Inv Group", supervisorId: "u-creator" })
      .returning();
    const [gInvite] = await db
      .insert(s.groupInvites)
      .values({ id: "gi-bob", tenantId: inviteT.id, groupId: invGroup.id, email: "bob@other.org", invitedById: "u-creator" })
      .returning();

    const elig = await tc.evaluateJoinEligibility(inviteT, { id: "u-bob", email: "bob@other.org", emailVerified: true }, { requireVerifiedEmail: true }, db);
    assert.deepEqual(elig, { allowed: true, role: "researcher" });

    // acceptGroupInviteWithTenant auto-adds Bob as researcher in inviteT
    const accepted = await tc.acceptGroupInviteWithTenant(
      { id: "u-bob", email: "bob@other.org", emailVerified: true, name: "Bob" },
      gInvite.id,
      { requireVerifiedEmail: true },
      db,
    );
    assert.equal(accepted.ok, true);
    assert.equal(accepted.addedToTenant, true);
    const bobMembership = await tc.getTenantMembership(inviteT.id, "u-bob", db);
    assert.equal(bobMembership?.role, "researcher");

    // Disabled membership MUST NOT be re-enabled by accepting a group invite
    await db.insert(s.tenantMemberships).values({
      tenantId: inviteT.id,
      userId: "u-disabled",
      role: "researcher",
      disabled: true,
    });
    const [gInviteDis] = await db
      .insert(s.groupInvites)
      .values({ id: "gi-dis", tenantId: inviteT.id, groupId: invGroup.id, email: "disabled@uni.edu", invitedById: "u-creator" })
      .returning();
    const blocked = await tc.acceptGroupInviteWithTenant(
      { id: "u-disabled", email: "disabled@uni.edu", emailVerified: true, name: "Disabled" },
      gInviteDis.id,
      { requireVerifiedEmail: true },
      db,
    );
    assert.deepEqual(blocked, { ok: false, reason: "membership_disabled" });
    assert.equal((await tc.getTenantMembership(inviteT.id, "u-disabled", db))?.disabled, true);

    // Suspended tenant blocks joining
    const jSusp = await tc.joinTenant(suspT, { id: "u-alice", email: "alice@uni.edu", emailVerified: true }, {}, db);
    assert.deepEqual(jSusp, { ok: false, reason: "suspended" });
  });
});

describe("3. Cross-tenant DAL isolation (Lab A vs. Lab B)", () => {
  const now = new Date();
  const soon = new Date(now.getTime() + 5 * 86_400_000);
  const scopeA = (userId: string, role: "admin" | "supervisor" | "researcher") => ({
    tenantId: "t-a",
    tenantSlug: "lab-a",
    userId,
    role,
  });
  const scopeB = (userId: string, role: "admin" | "supervisor" | "researcher") => ({
    tenantId: "t-b",
    tenantSlug: "lab-b",
    userId,
    role,
  });

  before(async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "t-a", slug: "lab-a", name: "Lab A", status: "active" },
      { id: "t-b", slug: "lab-b", name: "Lab B", status: "active" },
    ]);
    await db.insert(s.users).values([
      { id: "u-admin-a", name: "Admin A", email: "admin@a.test", passwordHash: "h" },
      { id: "u-admin-b", name: "Admin B", email: "admin@b.test", passwordHash: "h" },
      { id: "u-sup-a", name: "Sup A", email: "sup@a.test", passwordHash: "h" },
      { id: "u-sup-b", name: "Sup B", email: "sup@b.test", passwordHash: "h" },
      { id: "u-shared", name: "Shared User", email: "shared@test", passwordHash: "h" },
      { id: "u-dis-a", name: "DisInA", email: "dis@test", passwordHash: "h" },
      { id: "u-super", name: "Super", email: "super@platform.test", passwordHash: "h", isSuperAdmin: true },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "t-a", userId: "u-admin-a", role: "admin", calendarTokenHash: "tok-admin-a" },
      { tenantId: "t-b", userId: "u-admin-b", role: "admin", calendarTokenHash: "tok-admin-b" },
      { tenantId: "t-a", userId: "u-sup-a", role: "supervisor" },
      { tenantId: "t-b", userId: "u-sup-b", role: "supervisor" },
      // Shared user: researcher in Lab A, supervisor in Lab B
      { tenantId: "t-a", userId: "u-shared", role: "researcher" },
      { tenantId: "t-b", userId: "u-shared", role: "supervisor" },
      // Disabled in Lab A, active in Lab B
      { tenantId: "t-a", userId: "u-dis-a", role: "researcher", disabled: true, calendarTokenHash: "tok-dis-a" },
      { tenantId: "t-b", userId: "u-dis-a", role: "researcher", disabled: false, calendarTokenHash: "tok-dis-b" },
    ]);

    await db.insert(s.researchGroups).values([
      { id: "g-a", tenantId: "t-a", name: "Group A", supervisorId: "u-sup-a" },
      { id: "g-b", tenantId: "t-b", name: "Group B", supervisorId: "u-sup-b" },
    ]);
    await db.insert(s.groupMembers).values([
      { groupId: "g-a", userId: "u-sup-a", role: "lead" },
      { groupId: "g-a", userId: "u-shared", role: "member" },
      { groupId: "g-a", userId: "u-dis-a", role: "member" },
      { groupId: "g-b", userId: "u-sup-b", role: "lead" },
      { groupId: "g-b", userId: "u-shared", role: "member" },
    ]);

    await db.insert(s.projects).values([
      { id: "p-a", tenantId: "t-a", groupId: "g-a", title: "Project A", createdById: "u-sup-a", endDate: soon },
      { id: "p-b", tenantId: "t-b", groupId: "g-b", title: "Project B", createdById: "u-sup-b", endDate: soon },
    ]);
    await db.insert(s.tasks).values([
      { id: "tk-a", projectId: "p-a", title: "Task A", createdById: "u-sup-a", assigneeId: "u-shared", dueDate: soon, status: "done", completedAt: now },
      { id: "tk-b", projectId: "p-b", title: "Task B", createdById: "u-sup-b", assigneeId: "u-shared", dueDate: soon, status: "done", completedAt: now },
    ]);
    await db.insert(s.venues).values([
      { id: "v-a", tenantId: "t-a", name: "Venue A", type: "journal", deadline: soon },
      { id: "v-b", tenantId: "t-b", name: "Venue B", type: "conference", deadline: soon },
    ]);
    await db.insert(s.submissions).values([
      { id: "sub-a", tenantId: "t-a", groupId: "g-a", projectId: "p-a", venueId: "v-a", title: "Paper A", correspondingAuthorId: "u-sup-a" },
      { id: "sub-b", tenantId: "t-b", groupId: "g-b", projectId: "p-b", venueId: "v-b", title: "Paper B", correspondingAuthorId: "u-sup-b" },
    ]);
    await db.insert(s.libraryReferences).values([
      { id: "ref-a", tenantId: "t-a", groupId: "g-a", citationKey: "refA2026", title: "Ref A" },
      { id: "ref-b", tenantId: "t-b", groupId: "g-b", citationKey: "refB2026", title: "Ref B" },
    ]);
    await db.insert(s.activityLogs).values([
      { id: "al-a", tenantId: "t-a", actorId: "u-sup-a", action: "did A", entityType: "project", entityId: "p-a", groupId: "g-a", projectId: "p-a", createdAt: now },
      { id: "al-b", tenantId: "t-b", actorId: "u-sup-b", action: "did B", entityType: "project", entityId: "p-b", groupId: "g-b", projectId: "p-b", createdAt: now },
    ]);
    await db.insert(s.notifications).values([
      { id: "n-a", tenantId: "t-a", userId: "u-shared", message: "Lab A notice", read: false },
      { id: "n-global", tenantId: null, userId: "u-shared", message: "Global alert", read: false },
      { id: "n-b", tenantId: "t-b", userId: "u-shared", message: "Lab B notice", read: false },
    ]);
  });

  it("blocks Lab A admin from viewing/managing Lab B entities", async () => {
    const adminA = scopeA("u-admin-a", "admin");
    assert.equal(await groups.canViewTenantGroup(adminA, "g-a"), true);
    assert.equal(await groups.canViewTenantGroup(adminA, "g-b"), false);
    assert.equal(groups.canManageTenantGroup(adminA, { tenantId: "t-b", supervisorId: "u-sup-b" }), false);
    assert.equal(await groups.getTenantGroup("t-a", "g-b"), undefined);
    assert.deepEqual(await projects.viewableTenantGroupIds(adminA), ["g-a"]);
    assert.equal(await projects.getTenantProjectAccess(adminA, "p-b"), undefined);
    assert.equal(await tasks.loadTenantTaskAccess(adminA, "tk-b"), undefined);
    assert.equal(await submissions.getTenantSubmissionAccess(adminA, "sub-b"), undefined);
    assert.equal(await library.getTenantLibraryAccess(adminA, "g-b"), null);
    assert.equal(await library.getTenantReferenceAccess(adminA, "ref-b"), null);
    assert.equal(await comments.getTenantCommentTargetAccess(adminA, { taskId: "tk-b" }), undefined);
    assert.equal(await comments.getTenantCommentTargetAccess(adminA, { submissionId: "sub-b" }), undefined);

    const fp = await live.tenantFingerprints(adminA, ["group:g-a", "group:g-b", "project:p-b", "task:tk-b", "submission:sub-b"]);
    assert.ok("group:g-a" in fp);
    assert.ok(!("group:g-b" in fp));
    assert.ok(!("project:p-b" in fp));
    assert.ok(!("task:tk-b" in fp));
    assert.ok(!("submission:sub-b" in fp));
  });

  it("prevents slug/entity mismatch even for a user who belongs to BOTH tenants", async () => {
    const sharedAsA = scopeA("u-shared", "researcher");
    const sharedAsB = scopeB("u-shared", "supervisor");

    assert.equal(await projects.getTenantProjectAccess(sharedAsA, "p-b"), undefined);
    assert.equal(await tasks.loadTenantTaskAccess(sharedAsA, "tk-b"), undefined);
    assert.equal(await submissions.getTenantSubmissionAccess(sharedAsA, "sub-b"), undefined);
    assert.equal(await library.getTenantReferenceAccess(sharedAsA, "ref-b"), null);
    assert.ok(await projects.getTenantProjectAccess(sharedAsB, "p-b"));
  });

  it("scopes reports, CSV exports, calendar, stats, mentions, and FK validators strictly", async () => {
    const adminA = scopeA("u-admin-a", "admin");
    const range = { from: new Date(now.getTime() - 86_400_000), end: new Date(now.getTime() + 86_400_000) };

    // Even with groupIds === null, tenantId MUST isolate Lab A
    const rep = await reports.buildTenantReport("t-a", null, range);
    assert.equal(rep.summary.projects, 1);
    assert.equal(rep.summary.papers, 1);
    assert.deepEqual(rep.perProject.map((p) => p.id), ["p-a"]);

    const csvTasks = await reports.tenantTaskRowsForCsv("t-a", null);
    assert.deepEqual(csvTasks.map((t) => t.task), ["Task A"]);
    const csvSubs = await reports.tenantSubmissionRowsForCsv("t-a", null);
    assert.deepEqual(csvSubs.map((r) => r.title), ["Paper A"]);
    const csvMembers = await reports.tenantMemberRowsForCsv("t-a", null);
    assert.ok(csvMembers.every((m) => m.group === "Group A"));

    const events = await calendar.tenantCalendarEvents(adminA, {
      from: new Date(now.getTime() - 86_400_000),
      to: new Date(now.getTime() + 10 * 86_400_000),
      allTasks: true,
    });
    assert.ok(events.every((e) => e.link.startsWith("/t/lab-a/")));
    assert.ok(events.some((e) => e.title.includes("Venue A")));
    assert.ok(!events.some((e) => e.title.includes("Venue B")));

    const act = await stats.tenantActivityPerDay("t-a", 7);
    assert.equal(act.values.reduce((a, b) => a + b, 0), 1);
    const comp = await stats.tenantCompletedPerWeek("t-a", {}, 4);
    assert.equal(comp.values.reduce((a, b) => a + b, 0), 1);

    // groupViewers excludes Lab B users AND disabled Lab A member
    const viewersA = await comments.tenantGroupViewers("t-a", "g-a");
    const viewerIds = viewersA.map((v) => v.id);
    assert.ok(viewerIds.includes("u-admin-a"));
    assert.ok(viewerIds.includes("u-sup-a"));
    assert.ok(viewerIds.includes("u-shared"));
    assert.ok(!viewerIds.includes("u-admin-b"));
    assert.ok(!viewerIds.includes("u-dis-a"));
    assert.deepEqual(await comments.tenantGroupViewers("t-a", "g-b"), []);

    // Cross-tenant FK validation helpers
    assert.equal(await submissions.isTenantVenue("t-a", "v-a"), true);
    assert.equal(await submissions.isTenantVenue("t-a", "v-b"), false);
    assert.equal(await groups.isValidTenantSupervisor("t-a", "u-sup-a"), true);
    assert.equal(await groups.isValidTenantSupervisor("t-a", "u-sup-b"), false);
    assert.equal(await projects.validateTenantGroupMember("t-a", "g-a", "u-shared"), true);
    assert.equal(await projects.validateTenantGroupMember("t-a", "g-a", "u-dis-a"), false);
    assert.equal(await projects.validateTenantGroupMember("t-a", "g-a", "u-sup-b"), false);
    assert.deepEqual(
      await submissions.filterValidTenantUsers("t-a", ["u-sup-a", "u-sup-b", "u-dis-a", "u-shared"]),
      ["u-sup-a", "u-shared"],
    );
  });

  it("scopes notification fingerprints, calendar tokens, and admin 2FA check properly", async () => {
    const sharedAsA = scopeA("u-shared", "researcher");
    const beforeFp = await live.tenantFingerprints(sharedAsA, ["notifications"]);

    // Adding a Lab B notification must NOT change Lab A's fingerprint
    await db.insert(s.notifications).values({
      id: "n-b-2",
      tenantId: "t-b",
      userId: "u-shared",
      message: "Another B notice",
      read: false,
    });
    const afterB = await live.tenantFingerprints(sharedAsA, ["notifications"]);
    assert.equal(afterB.notifications, beforeFp.notifications);

    // Adding a global notification MUST change Lab A's fingerprint
    await db.insert(s.notifications).values({
      id: "n-global-2",
      tenantId: null,
      userId: "u-shared",
      message: "Security alert",
      read: false,
    });
    const afterGlobal = await live.tenantFingerprints(sharedAsA, ["notifications"]);
    assert.notEqual(afterGlobal.notifications, beforeFp.notifications);

    // Calendar token disabled in Lab A still works in Lab B
    assert.equal(await calendar.resolveTenantCalendarToken("tok-dis-a"), null);
    const activeB = await calendar.resolveTenantCalendarToken("tok-dis-b");
    assert.equal(activeB?.tenantId, "t-b");
    assert.equal(activeB?.userId, "u-dis-a");

    // Admin 2FA check
    assert.equal(await tc.hasAnyActiveTenantAdminRole("u-admin-a"), true);
    assert.equal(await tc.hasAnyActiveTenantAdminRole("u-shared"), false);

    // Suspending Lab A disables admin role detection & calendar feed
    await db.update(s.tenants).set({ status: "suspended" }).where(eq(s.tenants.id, "t-a"));
    assert.equal(await tc.hasAnyActiveTenantAdminRole("u-admin-a"), false);
    assert.equal(await calendar.resolveTenantCalendarToken("tok-admin-a"), null);
  });
});

function splitStatements(sqlText: string) {
  return sqlText
    .split("--> statement-breakpoint")
    .map((stmt) => stmt.trim())
    .filter(Boolean);
}

describe("4. Real pre-0009 → 0009 → 0010 live-upgrade simulations", () => {
  const removeDbFile = (dbFile: string) => {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      rmSync(`${dbFile}${suffix}`, { force: true });
    }
  };

  async function seedLegacyPre0009(client: ReturnType<typeof createClient>) {
    const allMigrations = readdirSync("drizzle")
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const pre0009 = allMigrations.filter((f) => f < "0009_");
    const mig0009 = allMigrations.find((f) => f.startsWith("0009_"));
    const mig0010 = allMigrations.find((f) => f.startsWith("0010_"));
    assert.ok(pre0009.length >= 9, "expected migrations 0000 through 0008");
    assert.ok(mig0009, "expected migration 0009");
    assert.ok(mig0010, "expected migration 0010");

    for (const file of pre0009) {
      const sqlText = readFileSync(path.join("drizzle", file), "utf8");
      for (const stmt of splitStatements(sqlText)) {
        await client.execute(stmt);
      }
    }

    const ts = Math.floor(Date.now() / 1000);
    await client.execute({
      sql: `INSERT INTO app_settings (id, lab_name, lab_description, accent_color, registration_mode, allowed_domains, venue_types, research_areas, deadline_warning_days, week_starts_on, updated_at)
            VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: ["Prod CSE Lab", "Live Dept", "rose", "domains", '["uni.edu"]', '["journal","conference","workshop"]', '["AI"]', 21, 0, ts],
    });
    await client.execute({
      sql: `INSERT INTO users (id, name, email, password_hash, role, designation, department, disabled, must_change_password, session_version, digest_frequency, calendar_token_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'weekly', ?, ?)`,
      args: ["up-admin", "Prod Admin", "admin@uni.edu", "hash", "admin", "Director", "CSE", "up-cal-admin", ts],
    });
    await client.execute({
      sql: `INSERT INTO users (id, name, email, password_hash, role, designation, department, disabled, must_change_password, session_version, digest_frequency, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'weekly', ?)`,
      args: ["up-sup", "Prod Sup", "sup@uni.edu", "hash", "supervisor", "Prof", "CSE", ts],
    });
    await client.execute({
      sql: `INSERT INTO users (id, name, email, password_hash, role, designation, department, disabled, must_change_password, session_version, digest_frequency, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'weekly', ?)`,
      args: ["up-res", "Prod Res", "res@uni.edu", "hash", "researcher", "PhD", "CSE", ts],
    });
    await client.execute({
      sql: `INSERT INTO research_groups (id, name, description, supervisor_id, created_at) VALUES (?, ?, ?, ?, ?)`,
      args: ["up-g1", "Prod Group", "Main group", "up-sup", ts],
    });
    await client.execute({
      sql: `INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)`,
      args: ["up-g1", "up-sup", "lead", ts],
    });
    await client.execute({
      sql: `INSERT INTO group_invites (id, group_id, email, invited_by_id, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`,
      args: ["up-gi1", "up-g1", "guest@uni.edu", "up-sup", ts],
    });
    await client.execute({
      sql: `INSERT INTO projects (id, group_id, title, status, created_by_id, created_at) VALUES (?, ?, ?, 'active', ?, ?)`,
      args: ["up-p1", "up-g1", "Prod Project", "up-sup", ts],
    });
    await client.execute({
      sql: `INSERT INTO tasks (id, project_id, title, status, priority, assignee_id, created_by_id, position, created_at, updated_at) VALUES (?, ?, ?, 'todo', 'medium', ?, ?, 0, ?, ?)`,
      args: ["up-t1", "up-p1", "Prod Task", "up-res", "up-sup", ts, ts],
    });
    await client.execute({
      sql: `INSERT INTO venues (id, name, type, created_at) VALUES (?, ?, ?, ?)`,
      args: ["up-v1", "NeurIPS", "conference", ts],
    });
    await client.execute({
      sql: `INSERT INTO submissions (id, group_id, project_id, venue_id, title, status, corresponding_author_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'drafting', ?, ?, ?)`,
      args: ["up-s1", "up-g1", "up-p1", "up-v1", "Prod Paper", "up-res", ts, ts],
    });
    await client.execute({
      sql: `INSERT INTO library_references (id, group_id, citation_key, entry_type, title, created_at) VALUES (?, ?, ?, 'article', ?, ?)`,
      args: ["up-r1", "up-g1", "prod2026", "Prod Ref", ts],
    });
    await client.execute({
      sql: `INSERT INTO activity_logs (id, actor_id, action, entity_type, entity_id, group_id, project_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: ["up-a1", "up-sup", "created project", "project", "up-p1", "up-g1", "up-p1", ts],
    });
    await client.execute({
      sql: `INSERT INTO notifications (id, user_id, message, link, read, created_at) VALUES (?, ?, ?, ?, 0, ?)`,
      args: ["up-n-ws", "up-res", "Task assigned", "/tasks/up-t1", ts],
    });
    await client.execute({
      sql: `INSERT INTO notifications (id, user_id, message, link, read, created_at) VALUES (?, ?, ?, ?, 0, ?)`,
      args: ["up-n-acct", "up-res", "New login", "/account", ts],
    });
    await client.execute({
      sql: `INSERT INTO security_events (id, type, user_id, email, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: ["up-se-tenant", "role_changed", "up-admin", "res@uni.edu", "promoted", ts],
    });
    await client.execute({
      sql: `INSERT INTO security_events (id, type, email, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
      args: ["up-se-global", "login_failed", "bad@uni.edu", "wrong password", ts],
    });

    return { mig0009, mig0010 };
  }

  async function assertContractedState(client: ReturnType<typeof createClient>, expectLinksRewritten: boolean) {
    // Zero FK violations
    const fkCheck = await client.execute("PRAGMA foreign_key_check;");
    assert.equal(fkCheck.rows.length, 0, `FK violations found: ${JSON.stringify(fkCheck.rows)}`);

    // app_settings dropped
    const appSettings = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='app_settings'");
    assert.equal(appSettings.rows.length, 0, "app_settings should be dropped");

    // users.role & users.calendar_token_hash dropped
    const userCols = new Set((await client.execute("PRAGMA table_info(users)")).rows.map((r) => String(r.name)));
    assert.equal(userCols.has("role"), false, "users.role should be dropped");
    assert.equal(userCols.has("calendar_token_hash"), false, "users.calendar_token_hash should be dropped");

    // Default tenant copied app_settings
    const [tenantRow] = (await client.execute("SELECT name, accent_color, registration_mode, deadline_warning_days, week_starts_on FROM tenants WHERE id = 'tenant-default'")).rows;
    assert.equal(tenantRow.name, "Prod CSE Lab");
    assert.equal(tenantRow.accent_color, "rose");
    assert.equal(tenantRow.registration_mode, "domains");
    assert.equal(Number(tenantRow.deadline_warning_days), 21);
    assert.equal(Number(tenantRow.week_starts_on), 0);

    // Memberships, calendar token hash & super-admin preserved
    const adminRow = (await client.execute("SELECT is_super_admin FROM users WHERE id = 'up-admin'")).rows[0];
    assert.equal(Number(adminRow.is_super_admin), 1);
    assert.equal((await client.execute("SELECT count(*) as n FROM tenant_memberships WHERE tenant_id = 'tenant-default'")).rows[0].n, 3);
    const adminCal = (await client.execute("SELECT calendar_token_hash FROM tenant_memberships WHERE user_id = 'up-admin'")).rows[0];
    assert.equal(adminCal.calendar_token_hash, "up-cal-admin");

    // Zero NULL tenant_id on domain tables
    for (const table of ["research_groups", "group_invites", "projects", "venues", "submissions", "library_references", "activity_logs"]) {
      const nullCount = Number((await client.execute(`SELECT count(*) as n FROM ${table} WHERE tenant_id IS NULL`)).rows[0].n);
      assert.equal(nullCount, 0, `expected 0 NULL tenant_id rows in ${table}`);
    }

    // Notification scoping
    const wsNotif = (await client.execute("SELECT tenant_id, link FROM notifications WHERE id = 'up-n-ws'")).rows[0];
    const acctNotif = (await client.execute("SELECT tenant_id, link FROM notifications WHERE id = 'up-n-acct'")).rows[0];
    assert.equal(wsNotif.tenant_id, "tenant-default");
    assert.equal(wsNotif.link, expectLinksRewritten ? "/t/default/tasks/up-t1" : "/tasks/up-t1");
    assert.equal(acctNotif.tenant_id, null);
    assert.equal(acctNotif.link, "/account");
  }

  it("Path A: 0000..0008 → 0009 → backfillMultiTenant → 0010", async () => {
    const dbFile = "test-upgrade-a.db";
    removeDbFile(dbFile);
    const client = createClient({ url: `file:${dbFile}`, timeout: 5000 });
    try {
      await client.execute("PRAGMA foreign_keys = ON;");
      const { mig0009, mig0010 } = await seedLegacyPre0009(client);

      for (const stmt of splitStatements(readFileSync(path.join("drizzle", mig0009), "utf8"))) {
        await client.execute(stmt);
      }

      const upgradeDb = drizzle(client, { schema: s }) as unknown as DbModule["db"];
      const res1 = await backfill.backfillMultiTenant(upgradeDb, { rewriteNotificationLinks: true });
      assert.equal(res1.createdDefaultTenant, true);
      assert.equal(res1.membershipsCreated, 3);
      assert.equal(res1.superAdminsPromoted, 1);

      for (const stmt of splitStatements(readFileSync(path.join("drizzle", mig0010), "utf8"))) {
        await client.execute(stmt);
      }

      await assertContractedState(client, true);

      const res2 = await backfill.backfillMultiTenant(upgradeDb, { rewriteNotificationLinks: true });
      assert.equal(res2.createdDefaultTenant, false);
      assert.equal(res2.membershipsCreated, 0);
      assert.equal(res2.rowsUpdated.notificationLinksRewritten, 0);
    } finally {
      client.close();
      removeDbFile(dbFile);
    }
  });

  it("Path B: 0000..0008 → 0009 → 0010 directly (self-backfilling migration)", async () => {
    const dbFile = "test-upgrade-b.db";
    removeDbFile(dbFile);
    const client = createClient({ url: `file:${dbFile}`, timeout: 5000 });
    try {
      await client.execute("PRAGMA foreign_keys = ON;");
      const { mig0009, mig0010 } = await seedLegacyPre0009(client);

      for (const stmt of splitStatements(readFileSync(path.join("drizzle", mig0009), "utf8"))) {
        await client.execute(stmt);
      }
      for (const stmt of splitStatements(readFileSync(path.join("drizzle", mig0010), "utf8"))) {
        await client.execute(stmt);
      }

      await assertContractedState(client, false);
    } finally {
      client.close();
      removeDbFile(dbFile);
    }
  });
});

describe("5. Additional DAL helper & edge-case coverage", () => {
  before(async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "t-1", slug: "lab-one", name: "Lab One", status: "active", registrationMode: "domains", allowedDomains: ["uni.edu"] },
      { id: "t-2", slug: "lab-two", name: "Lab Two", status: "active" },
      { id: "t-3", slug: "lab-three", name: "Lab Three", status: "suspended" },
    ]);
    await db.insert(s.users).values([
      { id: "u-a1", name: "Admin One", email: "a1@uni.edu", passwordHash: "h" },
      { id: "u-a2", name: "Admin Two", email: "a2@uni.edu", passwordHash: "h", disabled: true },
      { id: "u-s1", name: "Sup One", email: "s1@uni.edu", passwordHash: "h" },
      { id: "u-ext", name: "External", email: "ext@outside.org", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "t-1", userId: "u-a1", role: "admin" },
      { tenantId: "t-1", userId: "u-a2", role: "admin" }, // globally disabled -> must not count
      { tenantId: "t-1", userId: "u-s1", role: "supervisor" },
      { tenantId: "t-2", userId: "u-s1", role: "researcher" },
      { tenantId: "t-3", userId: "u-s1", role: "admin" }, // suspended tenant -> excluded from getUserTenants
    ]);
    await db.insert(s.researchGroups).values([
      { id: "g-1", tenantId: "t-1", name: "G1", supervisorId: "u-s1" },
      { id: "g-2", tenantId: "t-2", name: "G2", supervisorId: "u-s1" },
    ]);
    await db.insert(s.projects).values([
      { id: "p-1", tenantId: "t-1", groupId: "g-1", title: "P1", createdById: "u-s1" },
      { id: "p-2", tenantId: "t-2", groupId: "g-2", title: "P2", createdById: "u-s1" },
    ]);
    await db.insert(s.submissions).values([
      { id: "sub-1", tenantId: "t-1", groupId: "g-1", projectId: "p-1", title: "Sub1", correspondingAuthorId: "u-s1" },
      { id: "sub-2", tenantId: "t-2", groupId: "g-2", title: "Sub2", correspondingAuthorId: "u-s1" },
    ]);
    await db.insert(s.tenantInvites).values([
      { id: "ti-ext", tenantId: "t-2", email: "ext@outside.org", role: "researcher", invitedById: "u-s1", status: "pending" },
    ]);
    await db.insert(s.groupInvites).values([
      { id: "gi-ext", tenantId: "t-1", groupId: "g-1", email: "ext@outside.org", invitedById: "u-s1", status: "pending" },
    ]);
  });

  it("covers membership, invite, project/submission, prefix, and domains+groupInvite helpers", async () => {
    // Admin count ignores globally disabled admin
    assert.equal(await tc.countActiveTenantAdmins("t-1"), 1);

    // getUserTenants excludes suspended tenant t-3
    const s1Tenants = await tc.getUserTenants("u-s1");
    assert.deepEqual(s1Tenants.map((r) => r.tenant.id), ["t-1", "t-2"]);

    // Membership status helpers
    assert.equal(await tc.isActiveTenantMember("t-1", "u-a1"), true);
    assert.equal(await tc.isActiveTenantMember("t-1", "u-a2"), false);
    assert.equal(await tc.isActiveTenantMember("t-2", "u-a1"), false);
    assert.equal(await tc.getActiveTenantMemberRole("t-1", "u-s1"), "supervisor");
    assert.equal(await tc.getActiveTenantMemberRole("t-2", "u-s1"), "researcher");
    assert.equal(await tc.getActiveTenantMemberRole("t-1", "u-a2"), null);

    // Pending invite lookups
    const allInvites = await groups.getAllPendingInvitesForEmail("EXT@outside.org");
    assert.deepEqual(allInvites.tenantInvites.map((i) => i.id), ["ti-ext"]);
    assert.deepEqual(allInvites.groupInvites.map((i) => i.id), ["gi-ext"]);
    const t1GroupInvites = await groups.getTenantPendingGroupInvites("t-1", "ext@outside.org");
    assert.deepEqual(t1GroupInvites.map((i) => i.id), ["gi-ext"]);
    assert.deepEqual(await groups.getTenantPendingGroupInvites("t-2", "ext@outside.org"), []);

    // domains registration mode + pending group invite allows joining
    const [domTenant] = await db.select().from(s.tenants).where(eq(s.tenants.id, "t-1"));
    const elig = await tc.evaluateJoinEligibility(
      domTenant,
      { id: "u-ext", email: "ext@outside.org", emailVerified: true },
      { requireVerifiedEmail: true },
      db,
    );
    assert.deepEqual(elig, { allowed: true, role: "researcher" });

    // managedTenantGroups, canManageTenantProject, canViewTenantProject, canViewTenantSubmission
    const scopeOne = { tenantId: "t-1", tenantSlug: "lab-one", userId: "u-a1", role: "admin" as const };
    assert.deepEqual((await projects.managedTenantGroups(scopeOne)).map((g) => g.id), ["g-1"]);
    assert.equal(await projects.canManageTenantProject(scopeOne, { id: "p-1", groupId: "g-1", tenantId: "t-1" }), true);
    assert.equal(await projects.canManageTenantProject(scopeOne, { id: "p-2", groupId: "g-2", tenantId: "t-2" }), false);
    assert.equal(await projects.canViewTenantProject(scopeOne, { id: "p-1", groupId: "g-1", tenantId: "t-1" }), true);
    assert.equal(await projects.canViewTenantProject(scopeOne, { id: "p-2", groupId: "g-2", tenantId: "t-2" }), false);
    assert.equal(await submissions.canViewTenantSubmission(scopeOne, { groupId: "g-1", tenantId: "t-1" }), true);
    assert.equal(await submissions.canViewTenantSubmission(scopeOne, { groupId: "g-2", tenantId: "t-2" }), false);

    // Storage prefixes
    assert.equal(uploads.tenantUploadPrefix("t-1", "sub-1"), "tenants/t-1/submissions/sub-1/");
    assert.equal(uploads.tenantLogoPrefix("t-1"), "tenants/t-1/settings/");
    assert.equal(attachments.tenantAttachmentPrefix("t-1", "tk-1"), "tenants/t-1/tasks/tk-1/");

    // PRAGMA foreign_key_check on test-tenancy.db
    const checkClient = createClient({ url: TEST_DB_URL, timeout: 5000 });
    try {
      const fk = await checkClient.execute("PRAGMA foreign_key_check;");
      assert.equal(fk.rows.length, 0, `FK violations found: ${JSON.stringify(fk.rows)}`);
    } finally {
      checkClient.close();
    }
  });
});



describe("6. Systematic Literature Review (SLR) multi-tenant DAL isolation", () => {
  before(async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "slr-t1", slug: "slr-lab-one", name: "SLR Lab One", status: "active" },
      { id: "slr-t2", slug: "slr-lab-two", name: "SLR Lab Two", status: "active" },
    ]);
    await db.insert(s.users).values([
      { id: "slr-super", name: "Super Outsider", email: "super@slr.test", passwordHash: "h", isSuperAdmin: true },
      { id: "slr-a1", name: "Admin T1", email: "a1@slr.test", passwordHash: "h" },
      { id: "slr-s1", name: "Sup G1", email: "s1@slr.test", passwordHash: "h" },
      { id: "slr-r1", name: "Res G1", email: "r1@slr.test", passwordHash: "h" },
      { id: "slr-r2", name: "Res G2", email: "r2@slr.test", passwordHash: "h" },
      { id: "slr-a2", name: "Admin T2", email: "a2@slr.test", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "slr-t1", userId: "slr-a1", role: "admin" },
      { tenantId: "slr-t1", userId: "slr-s1", role: "supervisor" },
      { tenantId: "slr-t1", userId: "slr-r1", role: "researcher" },
      { tenantId: "slr-t1", userId: "slr-r2", role: "researcher" },
      { tenantId: "slr-t2", userId: "slr-a2", role: "admin" },
    ]);
    await db.insert(s.researchGroups).values([
      { id: "slr-g1", tenantId: "slr-t1", name: "Group 1", supervisorId: "slr-s1" },
      { id: "slr-g2", tenantId: "slr-t1", name: "Group 2", supervisorId: "slr-a1" },
      { id: "slr-g3", tenantId: "slr-t2", name: "Group 3", supervisorId: "slr-a2" },
    ]);
    await db.insert(s.groupMembers).values([
      { groupId: "slr-g1", userId: "slr-s1", role: "lead" },
      { groupId: "slr-g1", userId: "slr-r1", role: "member" },
      { groupId: "slr-g2", userId: "slr-r2", role: "member" },
      { groupId: "slr-g3", userId: "slr-a2", role: "lead" },
    ]);
    await db.insert(s.projects).values([
      { id: "slr-p1", tenantId: "slr-t1", groupId: "slr-g1", title: "P1", createdById: "slr-s1" },
      { id: "slr-p2", tenantId: "slr-t1", groupId: "slr-g2", title: "P2", createdById: "slr-a1" },
      { id: "slr-p3", tenantId: "slr-t2", groupId: "slr-g3", title: "P3", createdById: "slr-a2" },
    ]);
    await db.insert(s.submissions).values([
      { id: "slr-sub1", tenantId: "slr-t1", groupId: "slr-g1", title: "Sub1", correspondingAuthorId: "slr-r1" },
      { id: "slr-sub2", tenantId: "slr-t1", groupId: "slr-g2", title: "Sub2", correspondingAuthorId: "slr-r2" },
      { id: "slr-sub3", tenantId: "slr-t2", groupId: "slr-g3", title: "Sub3", correspondingAuthorId: "slr-a2" },
    ]);
    await db.insert(s.literatureReviews).values([
      { id: "slr-rev1", tenantId: "slr-t1", groupId: "slr-g1", title: "UAV VIO Review", topic: "UAV state estimation", phase: "exploratory", createdById: "slr-r1" },
      { id: "slr-rev2", tenantId: "slr-t2", groupId: "slr-g3", title: "Bio Review", topic: "Protein folding", phase: "protocol_draft", createdById: "slr-a2" },
    ]);
  });

  it("reserves slug 'reviews', isolates tenants/groups/super-admin, validates links, and fingerprints live scope", async () => {
    assert.equal(tc.RESERVED_TENANT_SLUGS.has("reviews"), true);
    assert.equal(tc.isValidTenantSlug("reviews"), false);

    const adminT1 = { tenantId: "slr-t1", tenantSlug: "slr-lab-one", userId: "slr-a1", role: "admin" as const };
    const supG1 = { tenantId: "slr-t1", tenantSlug: "slr-lab-one", userId: "slr-s1", role: "supervisor" as const };
    const resG1 = { tenantId: "slr-t1", tenantSlug: "slr-lab-one", userId: "slr-r1", role: "researcher" as const };
    const resG2 = { tenantId: "slr-t1", tenantSlug: "slr-lab-one", userId: "slr-r2", role: "researcher" as const };
    const adminT2 = { tenantId: "slr-t2", tenantSlug: "slr-lab-two", userId: "slr-a2", role: "admin" as const };
    const superOut = { tenantId: "slr-t1", tenantSlug: "slr-lab-one", userId: "slr-super", role: "researcher" as const };

    // Cross-tenant review access returns undefined
    assert.equal(await reviews.getTenantReviewAccess(adminT1, "slr-rev2"), undefined);
    assert.equal(await reviews.getTenantReviewAccess(adminT2, "slr-rev1"), undefined);

    // Same-tenant group isolation
    const r1Access = await reviews.getTenantReviewAccess(resG1, "slr-rev1");
    assert.equal(r1Access?.canView, true);
    assert.equal(r1Access?.canContribute, true);
    assert.equal(r1Access?.canManage, false);

    const s1Access = await reviews.getTenantReviewAccess(supG1, "slr-rev1");
    assert.equal(s1Access?.canManage, true);

    const r2Access = await reviews.getTenantReviewAccess(resG2, "slr-rev1");
    assert.equal(r2Access?.canView, false);

    const superAccess = await reviews.getTenantReviewAccess(superOut, "slr-rev1");
    assert.equal(superAccess?.canView, false);

    // List filters respect tenant and group membership
    assert.deepEqual((await reviews.listViewableTenantReviews(resG1)).map((r) => r.id), ["slr-rev1"]);
    assert.deepEqual((await reviews.listViewableTenantReviews(resG2)).map((r) => r.id), []);
    assert.deepEqual((await reviews.listViewableTenantReviews(adminT2)).map((r) => r.id), ["slr-rev2"]);

    // Cross-tenant & cross-group project/submission link guards
    assert.equal(await reviews.validateReviewProjectLink("slr-t1", "slr-g1", "slr-p1"), true);
    assert.equal(await reviews.validateReviewProjectLink("slr-t1", "slr-g1", "slr-p2"), false);
    assert.equal(await reviews.validateReviewProjectLink("slr-t1", "slr-g1", "slr-p3"), false);
    assert.equal(await reviews.validateReviewSubmissionLink("slr-t1", "slr-g1", "slr-sub1"), true);
    assert.equal(await reviews.validateReviewSubmissionLink("slr-t1", "slr-g1", "slr-sub2"), false);
    assert.equal(await reviews.validateReviewSubmissionLink("slr-t1", "slr-g1", "slr-sub3"), false);

    // Initial checklist row template integrity (12 preliminary + 15 topic_selection = 27)
    const { initialChecklistRows } = await import("../../src/lib/review-templates");
    const checklist = initialChecklistRows("slr-rev1");
    assert.equal(checklist.length, 27);
    assert.equal(checklist.filter((c) => c.kind === "preliminary").length, 12);
    assert.equal(checklist.filter((c) => c.kind === "topic_selection").length, 15);

    // Live fingerprints authorize only viewers inside the tenant
    assert.deepEqual(live.parseScopes("review:slr-rev1,review:slr-rev2"), ["review:slr-rev1", "review:slr-rev2"]);
    const fpG1 = await live.tenantFingerprints(resG1, ["review:slr-rev1", "review:slr-rev2"]);
    assert.ok(fpG1["review:slr-rev1"]);
    assert.equal(fpG1["review:slr-rev2"], undefined);
    const fpG2 = await live.tenantFingerprints(resG2, ["review:slr-rev1"]);
    assert.equal(fpG2["review:slr-rev1"], undefined);

    // Foreign key integrity
    const checkClient = createClient({ url: TEST_DB_URL, timeout: 5000 });
    try {
      const fk = await checkClient.execute("PRAGMA foreign_key_check;");
      assert.equal(fk.rows.length, 0, `FK violations found: ${JSON.stringify(fk.rows)}`);
    } finally {
      checkClient.close();
    }
  });
});



describe("7. SLR Phase 2 parsers, deduplication, PRISMA 2020, Cohen's kappa & cross-tenant refs", () => {
  it("parses RIS, CSV, and BibTeX (with abstracts), exports RIS, and deduplicates accurately", async () => {
    const risMod = await import("../../src/lib/ris");
    const prismaMod = await import("../../src/lib/prisma");

    const risText = [
      "TY  - JOUR",
      "TI  - Lightweight VIO for Drones",
      "AU  - Doe, Jane",
      "AU  - Smith, John",
      "PY  - 2024",
      "JO  - IEEE Access",
      "VL  - 12",
      "SP  - 100",
      "EP  - 115",
      "DO  - 10.1109/ACCESS.2024.0001",
      "AB  - Evaluates low-power drone odometry.",
      "ER  - ",
      "",
      "TY  - CONF",
      "TI  - Duplicate Entry by DOI",
      "PY  - 2024",
      "DO  - https://doi.org/10.1109/access.2024.0001",
      "ER  - ",
    ].join("\r\n");

    const risParsed = risMod.parseImportText("ris", risText);
    assert.equal(risParsed.ok, true);
    if (!risParsed.ok) return;
    assert.equal(risParsed.entries.length, 2);
    assert.equal(risParsed.entries[0].pages, "100-115");
    assert.equal(risParsed.entries[0].abstract, "Evaluates low-power drone odometry.");

    const dedup = risMod.planStudyDeduplication(risParsed.entries, [
      { doi: null, title: "Existing Paper!", year: 2022 },
    ]);
    assert.equal(dedup.fresh.length, 1);
    assert.equal(dedup.duplicateCount, 1);
    assert.equal(dedup.items[1].duplicateReason, "Duplicate DOI");

    // Title+year dedup & RIS round-trip
    const csvText = 'Title,Authors,Year,Journal,DOI,Abstract\n"Existing Paper","A. B.",2022,"Sensors","","Hello, world"';
    const csvParsed = risMod.parseImportText("csv", csvText);
    assert.equal(csvParsed.ok, true);
    if (!csvParsed.ok) return;
    const csvDedup = risMod.planStudyDeduplication(csvParsed.entries, [
      { doi: null, title: "Existing Paper!", year: 2022 },
    ]);
    assert.equal(csvDedup.duplicateCount, 1);
    assert.equal(csvDedup.items[0].duplicateReason, "Duplicate title & year");

    const bibText = `@article{test2025vio,\n  title = {Fast VIO},\n  author = {Ali, Reza},\n  year = {2025},\n  abstract = {Real-time {UAV} state estimation.}\n}`;
    const bibParsed = risMod.parseImportText("bibtex", bibText);
    assert.equal(bibParsed.ok, true);
    if (bibParsed.ok) {
      assert.equal(bibParsed.entries[0].abstract, "Real-time UAV state estimation.");
    }

    const exportedRis = risMod.toRisFile(risParsed.entries.slice(0, 1));
    assert.ok(exportedRis.includes("TY  - JOUR"));
    assert.ok(exportedRis.includes("AB  - Evaluates low-power drone odometry."));
    assert.ok(exportedRis.includes("ER  - "));

    // PRISMA counts exclude exploratory pool and group exclusion reasons; SVG escapes XML
    const criteriaMap = new Map([["ec-1", { code: "EC1", description: "Non-aerial <robot> & toy" }]]);
    const counts = prismaMod.computePrismaCounts(
      [{ phase: "formal", recordsRetrieved: 50, duplicatesRemoved: 10 }, { phase: "exploratory", recordsRetrieved: 99, duplicatesRemoved: 5 }],
      [
        { pool: "formal", discoveryMethod: "database", screeningStage: "full_text", finalDecision: "included", fullTextStatus: "retrieved", exclusionCriterionId: null, exclusionReason: null },
        { pool: "formal", discoveryMethod: "database", screeningStage: "full_text", finalDecision: "excluded_ft", fullTextStatus: "retrieved", exclusionCriterionId: "ec-1", exclusionReason: null },
        { pool: "formal", discoveryMethod: "database", screeningStage: "title_abstract", finalDecision: "excluded_ta", fullTextStatus: "unknown", exclusionCriterionId: null, exclusionReason: null },
        { pool: "formal", discoveryMethod: "backward_citation", screeningStage: "full_text", finalDecision: "included", fullTextStatus: "retrieved", exclusionCriterionId: null, exclusionReason: null },
        { pool: "exploratory", discoveryMethod: "database", screeningStage: "full_text", finalDecision: "included", fullTextStatus: "retrieved", exclusionCriterionId: null, exclusionReason: null },
      ],
      criteriaMap,
    );
    assert.equal(counts.dbRecordsIdentified, 50);
    assert.equal(counts.dbDuplicatesRemoved, 10);
    assert.equal(counts.dbRecordsScreened, 3);
    assert.equal(counts.dbExcludedTA, 1);
    assert.equal(counts.dbExcludedFT, 1);
    assert.equal(counts.dbIncluded, 1);
    assert.equal(counts.otherIncluded, 1);
    assert.equal(counts.totalIncluded, 2);
    assert.equal(counts.exploratoryCount, 1);

    const svg = prismaMod.renderPrismaSvg(counts);
    assert.ok(svg.startsWith("<?xml"));
    assert.ok(svg.includes("&lt;robot&gt; &amp; toy"));
    assert.ok(!svg.includes("<robot>"));

    // Dual-blind evaluation & Cohen's kappa
    assert.equal(prismaMod.evaluateDualBlindStage([{ reviewerId: "u1", vote: "include" }]).status, "awaiting_second");
    assert.equal(
      prismaMod.evaluateDualBlindStage([
        { reviewerId: "u1", vote: "include" },
        { reviewerId: "u2", vote: "exclude" },
      ]).status,
      "conflict",
    );
    assert.equal(
      prismaMod.evaluateDualBlindStage([
        { reviewerId: "u1", vote: "include" },
        { reviewerId: "u2", vote: "include" },
      ]).status,
      "agreed_include",
    );
    const kappa = prismaMod.computeCohensKappa([
      { a: "include", b: "include" },
      { a: "exclude", b: "exclude" },
      { a: "include", b: "include" },
      { a: "exclude", b: "exclude" },
    ]);
    assert.equal(kappa.kappa, 1);
    const checklist = prismaMod.prismaChecklistRows("r1");
    assert.equal(checklist.length, 42);
    assert.equal(new Set(checklist.map(i=>i.itemKey)).size, 42);
  });

  it("preserves wrapped MEDLINE abstracts, WoS fields and human overrides for near matches", async () => {
    const {parseImportText,planStudyDeduplication} = await import("../../src/lib/ris");
    const medline = parseImportText("nbib", [
      "PMID- 123", "TI  - A systematic review of autonomous navigation methods for aerial robots", "FAU - Walker, Jane",
      "DP  - 2024 Jan", "AB  - First line", "      and second line", "AID - 10.1000/example [doi]"
    ].join("\n"));
    assert.ok(medline.ok);
    assert.equal(medline.entries[0].abstract,"First line and second line");
    assert.equal(medline.entries[0].doi,"10.1000/example");
    const wos = parseImportText("wos","TI\tAU\tPY\tDI\nArticle on navigation\tWalker, Jane\t2025\t10.1000/navigation");
    assert.ok(wos.ok);
    assert.equal(wos.entries[0].year,2025);
    assert.equal(wos.entries[0].doi,"10.1000/navigation");
    const original = {...medline.entries[0],doi:null,year:2023,title:medline.entries[0].title+" today"};
    assert.equal(planStudyDeduplication(medline.entries,[original]).duplicateCount,1);
    assert.equal(planStudyDeduplication(medline.entries,[original],new Set([0])).fresh.length,1);
    assert.equal(planStudyDeduplication(medline.entries,[{...original,year:2019}]).fresh.length,1);
  });

  it("enforces cross-tenant/group library ref checks, paper code sequencing, and live fingerprint updates", async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "p2-t1", slug: "p2-one", name: "P2 One", status: "active" },
      { id: "p2-t2", slug: "p2-two", name: "P2 Two", status: "active" },
    ]);
    await db.insert(s.users).values([
      { id: "p2-u1", name: "User One", email: "u1@p2.test", passwordHash: "h" },
      { id: "p2-u2", name: "User Two", email: "u2@p2.test", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "p2-t1", userId: "p2-u1", role: "admin" },
      { tenantId: "p2-t2", userId: "p2-u2", role: "admin" },
    ]);
    await db.insert(s.researchGroups).values([
      { id: "p2-g1", tenantId: "p2-t1", name: "G1", supervisorId: "p2-u1" },
      { id: "p2-g2", tenantId: "p2-t1", name: "G2", supervisorId: "p2-u1" },
      { id: "p2-g3", tenantId: "p2-t2", name: "G3", supervisorId: "p2-u2" },
    ]);
    await db.insert(s.libraryReferences).values([
      { id: "p2-r1", tenantId: "p2-t1", groupId: "p2-g1", citationKey: "k1", title: "Ref 1" },
      { id: "p2-r2", tenantId: "p2-t1", groupId: "p2-g2", citationKey: "k2", title: "Ref 2" },
      { id: "p2-r3", tenantId: "p2-t2", groupId: "p2-g3", citationKey: "k3", title: "Ref 3" },
    ]);
    await db.insert(s.literatureReviews).values([
      { id: "p2-rev1", tenantId: "p2-t1", groupId: "p2-g1", title: "R1", topic: "Topic 1", createdById: "p2-u1" },
    ]);

    assert.equal(await reviews.validateReviewReferenceLink("p2-t1", "p2-g1", "p2-r1"), true);
    assert.equal(await reviews.validateReviewReferenceLink("p2-t1", "p2-g1", "p2-r2"), false);
    assert.equal(await reviews.validateReviewReferenceLink("p2-t1", "p2-g1", "p2-r3"), false);

    const scope1 = { tenantId: "p2-t1", tenantSlug: "p2-one", userId: "p2-u1", role: "admin" as const };
    const scope2 = { tenantId: "p2-t2", tenantSlug: "p2-two", userId: "p2-u2", role: "admin" as const };
    const fpBefore = await live.tenantFingerprints(scope1, ["review:p2-rev1"]);
    assert.ok(fpBefore["review:p2-rev1"]);
    assert.equal((await live.tenantFingerprints(scope2, ["review:p2-rev1"]))["review:p2-rev1"], undefined);

    const codes = await reviews.nextPaperCodes("p2-rev1", 2);
    assert.deepEqual(codes, ["P001", "P002"]);

    await db.insert(s.reviewStudies).values({
      id: "p2-st1",
      tenantId: "p2-t1",
      reviewId: "p2-rev1",
      referenceId: "p2-r1",
      paperCode: codes[0],
      pool: "formal",
      discoveryMethod: "database",
    });
    const fpAfter = await live.tenantFingerprints(scope1, ["review:p2-rev1"]);
    assert.notEqual(fpAfter["review:p2-rev1"], fpBefore["review:p2-rev1"]);
    assert.deepEqual(await reviews.nextPaperCodes("p2-rev1", 2), ["P002", "P003"]);

    const checkClient = createClient({ url: TEST_DB_URL, timeout: 5000 });
    try {
      const fk = await checkClient.execute("PRAGMA foreign_key_check;");
      assert.equal(fk.rows.length, 0, `FK violations found: ${JSON.stringify(fk.rows)}`);
    } finally {
      checkClient.close();
    }
  });
});


describe("8. SLR Phase 3 extraction templates, cell formatting, gap corroboration, CSV safety & tenant isolation", () => {
  it("validates templates, slugification, NR/NA cell formatting, gap corroboration & CSV formula escaping", async () => {
    const extMod = await import("../../src/lib/extraction-templates");
    const csvMod = await import("../../src/lib/csv");

    assert.deepEqual(
      extMod.EXTRACTION_TEMPLATES.map((t) => t.id),
      ["general_cs", "uav_vio", "ml_benchmarks", "iot_security", "blank"],
    );

    const uav = extMod.getExtractionTemplate("uav_vio");
    assert.ok(uav);
    assert.equal(uav.fields.length, 16);
    assert.equal(uav.fields.filter((f) => f.isStarter).length, 5);
    assert.equal(uav.fields.filter((f) => f.isComparisonContext).length, 4);
    assert.equal(extMod.getExtractionTemplate("blank")?.fields.length, 0);

    // Slug collision handling
    assert.equal(extMod.slugifyFieldKey("Power Usage (W)", []), "power_usage_w");
    assert.equal(extMod.slugifyFieldKey("Power Usage (W)", ["power_usage_w"]), "power_usage_w_2");

    // Formatting cells honestly (NR / NA / units / conditions / source)
    assert.equal(extMod.formatExtractionCell(undefined), "");
    assert.equal(extMod.formatExtractionCell({ status: "empty", value: "ignored" }), "");
    assert.equal(extMod.formatExtractionCell({ status: "nr", value: "ignored" }), "NR");
    assert.equal(extMod.formatExtractionCell({ status: "na" }), "NA");
    assert.equal(
      extMod.formatExtractionCell({
        status: "extracted",
        value: "0.15",
        unit: "m RMSE",
        conditionNote: "EuRoC MH_01",
        sourceLocation: "Table II",
      }),
      "0.15 m RMSE [EuRoC MH_01] (Table II)",
    );

    // Principle #3 corroboration warning
    assert.deepEqual(extMod.summarizeGapVerification([]), {
      supportsCount: 0,
      challengesCount: 0,
      previousReviewsCount: 0,
      exploratorySupportsCount: 0,
      formalIncludedSupportsCount: 0,
      exploratoryChallengesCount: 0,
      formalIncludedChallengesCount: 0,
      needsCorroboration: true,
      nextSuggestedAction: "Link supporting evidence from exploratory or formal reading.",
    });
    assert.deepEqual(extMod.summarizeGapVerification([{ stance: "supports" }]), {
      supportsCount: 1,
      challengesCount: 0,
      previousReviewsCount: 0,
      exploratorySupportsCount: 0,
      formalIncludedSupportsCount: 0,
      exploratoryChallengesCount: 0,
      formalIncludedChallengesCount: 0,
      needsCorroboration: true,
      nextSuggestedAction: "Corroborate with at least one additional supporting paper.",
    });
    assert.deepEqual(
      extMod.summarizeGapVerification([
        { stance: "supports" },
        { stance: "supports" },
        { stance: "challenges" },
        { stance: "previous_review" },
      ]),
      {
        supportsCount: 2,
        challengesCount: 1,
        previousReviewsCount: 1,
        exploratorySupportsCount: 0,
        formalIncludedSupportsCount: 0,
        exploratoryChallengesCount: 0,
        formalIncludedChallengesCount: 0,
        needsCorroboration: false,
        nextSuggestedAction: "Ready for exploratory justification; verify later with formally included studies.",
      },
    );

    // Formula-injection neutralization on extraction/gap CSV cells
    const csv = csvMod.toCsv(
      ["Paper ID", "Value"],
      [
        ["P001", "=SUM(A1:A2)"],
        ["P002", "+cmd|' /C calc'!A0"],
        ["P003", "-1+1"],
        ["P004", "@SUM(1,2)"],
      ],
    );
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes('"\'=SUM(A1:A2)"'));
    assert.ok(csv.includes('"\'+cmd|\' /C calc\'!A0"'));
    assert.ok(csv.includes('"\'-1+1"'));
    assert.ok(csv.includes('"\'@SUM(1,2)"'));
  });

  it("enforces cross-tenant/cross-review study links and updates live fingerprints on Phase 3 writes", async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "p3-t1", slug: "p3-one", name: "P3 One", status: "active" },
      { id: "p3-t2", slug: "p3-two", name: "P3 Two", status: "active" },
    ]);
    await db.insert(s.users).values([
      { id: "p3-u1", name: "User One", email: "u1@p3.test", passwordHash: "h" },
      { id: "p3-u2", name: "User Two", email: "u2@p3.test", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "p3-t1", userId: "p3-u1", role: "admin" },
      { tenantId: "p3-t2", userId: "p3-u2", role: "admin" },
    ]);
    await db.insert(s.researchGroups).values([
      { id: "p3-g1", tenantId: "p3-t1", name: "G1", supervisorId: "p3-u1" },
      { id: "p3-g2", tenantId: "p3-t2", name: "G2", supervisorId: "p3-u2" },
    ]);
    await db.insert(s.libraryReferences).values([
      { id: "p3-r1", tenantId: "p3-t1", groupId: "p3-g1", citationKey: "r1", title: "Ref 1" },
      { id: "p3-r2", tenantId: "p3-t1", groupId: "p3-g1", citationKey: "r2", title: "Ref 2" },
      { id: "p3-r3", tenantId: "p3-t2", groupId: "p3-g2", citationKey: "r3", title: "Ref 3" },
    ]);
    await db.insert(s.literatureReviews).values([
      { id: "p3-rev1", tenantId: "p3-t1", groupId: "p3-g1", title: "R1", topic: "T1", createdById: "p3-u1" },
      { id: "p3-rev2", tenantId: "p3-t1", groupId: "p3-g1", title: "R2", topic: "T2", createdById: "p3-u1" },
      { id: "p3-rev3", tenantId: "p3-t2", groupId: "p3-g2", title: "R3", topic: "T3", createdById: "p3-u2" },
    ]);
    await db.insert(s.reviewStudies).values([
      { id: "p3-s1", tenantId: "p3-t1", reviewId: "p3-rev1", referenceId: "p3-r1", paperCode: "P001" },
      { id: "p3-s2", tenantId: "p3-t1", reviewId: "p3-rev2", referenceId: "p3-r2", paperCode: "P001" },
      { id: "p3-s3", tenantId: "p3-t2", reviewId: "p3-rev3", referenceId: "p3-r3", paperCode: "P001" },
    ]);

    // validateReviewStudyLink rejects other reviews in the same tenant AND other tenants
    assert.equal(await reviews.validateReviewStudyLink("p3-t1", "p3-rev1", "p3-s1"), true);
    assert.equal(await reviews.validateReviewStudyLink("p3-t1", "p3-rev1", "p3-s2"), false);
    assert.equal(await reviews.validateReviewStudyLink("p3-t1", "p3-rev1", "p3-s3"), false);

    const scope1 = { tenantId: "p3-t1", tenantSlug: "p3-one", userId: "p3-u1", role: "admin" as const };
    const scope2 = { tenantId: "p3-t2", tenantSlug: "p3-two", userId: "p3-u2", role: "admin" as const };
    const fp0 = await live.tenantFingerprints(scope1, ["review:p3-rev1"]);
    assert.ok(fp0["review:p3-rev1"]);
    assert.equal((await live.tenantFingerprints(scope2, ["review:p3-rev1"]))["review:p3-rev1"], undefined);

    // Fingerprint changes on extraction value insert
    await db.insert(s.reviewExtractionFields).values({
      id: "p3-f1",
      tenantId: "p3-t1",
      reviewId: "p3-rev1",
      key: "method",
      label: "Method",
    });
    await db.insert(s.reviewExtractionValues).values({
      id: "p3-v1",
      tenantId: "p3-t1",
      reviewId: "p3-rev1",
      studyId: "p3-s1",
      fieldId: "p3-f1",
      status: "nr",
    });
    const fp1 = await live.tenantFingerprints(scope1, ["review:p3-rev1"]);
    assert.notEqual(fp1["review:p3-rev1"], fp0["review:p3-rev1"]);

    // Fingerprint changes on gap insert
    await db.insert(s.reviewGaps).values({
      id: "p3-gap1",
      tenantId: "p3-t1",
      reviewId: "p3-rev1",
      title: "Gap 1",
    });
    const fp2 = await live.tenantFingerprints(scope1, ["review:p3-rev1"]);
    assert.notEqual(fp2["review:p3-rev1"], fp1["review:p3-rev1"]);

    // Fingerprint changes on existing review insert
    await db.insert(s.reviewExistingReviews).values({
      id: "p3-er1",
      tenantId: "p3-t1",
      reviewId: "p3-rev1",
      title: "Survey 1",
      authorsYear: "Lee (2022)",
    });
    const fp3 = await live.tenantFingerprints(scope1, ["review:p3-rev1"]);
    assert.notEqual(fp3["review:p3-rev1"], fp2["review:p3-rev1"]);

    const checkClient = createClient({ url: TEST_DB_URL, timeout: 5000 });
    try {
      const fk = await checkClient.execute("PRAGMA foreign_key_check;");
      assert.equal(fk.rows.length, 0, `FK violations found: ${JSON.stringify(fk.rows)}`);
    } finally {
      checkClient.close();
    }
  });
});


describe("9. Platform tenancy mode toggles (single-tenant & self-serve)", () => {
  before(async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "t-1", slug: "primary-lab", name: "Primary Lab", status: "active", registrationMode: "open" },
      { id: "t-2", slug: "second-lab", name: "Second Lab", status: "active", registrationMode: "open" },
      { id: "t-susp", slug: "susp-lab", name: "Suspended Lab", status: "suspended", registrationMode: "open" },
    ]);
    await db.insert(s.users).values([
      { id: "u-dual", name: "Dual", email: "dual@uni.edu", passwordHash: "h", emailVerifiedAt: new Date() },
      { id: "u-joiner", name: "Joiner", email: "joiner@other.org", passwordHash: "h", emailVerifiedAt: new Date() },
      { id: "u-sup", name: "Sup", email: "sup@uni.edu", passwordHash: "h", emailVerifiedAt: new Date() },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "t-1", userId: "u-dual", role: "researcher", calendarTokenHash: "cal-t1" },
      { tenantId: "t-2", userId: "u-dual", role: "supervisor", calendarTokenHash: "cal-t2" },
    ]);
  });

  it("falls back to default multi-tenant settings when row id=1 is absent", async () => {
    const current = await ps.getPlatformSettings(db);
    assert.deepEqual(current, {
      multiTenantEnabled: true,
      allowSelfServeWorkspaces: true,
      primaryTenantId: "tenant-default",
    });
  });

  it("rejects switching to single-tenant mode with a missing or suspended primary tenant", async () => {
    const missing = await ps.updatePlatformSettings(
      { multiTenantEnabled: false, allowSelfServeWorkspaces: false, primaryTenantId: "nope" },
      db,
    );
    assert.deepEqual(missing, { ok: false, reason: "invalid_primary_tenant" });

    const suspended = await ps.updatePlatformSettings(
      { multiTenantEnabled: false, allowSelfServeWorkspaces: false, primaryTenantId: "t-susp" },
      db,
    );
    assert.deepEqual(suspended, { ok: false, reason: "invalid_primary_tenant" });

    const blank = await ps.updatePlatformSettings(
      { multiTenantEnabled: false, allowSelfServeWorkspaces: false, primaryTenantId: null },
      db,
    );
    assert.deepEqual(blank, { ok: false, reason: "invalid_primary_tenant" });
  });

  it("scopes tenants, joins, and calendar feeds to the primary workspace in single-tenant mode", async () => {
    const updated = await ps.updatePlatformSettings(
      { multiTenantEnabled: false, allowSelfServeWorkspaces: true, primaryTenantId: "t-1" },
      db,
    );
    assert.equal(updated.ok, true);

    assert.equal(await ps.isTenantEnabledByPlatform("t-1", undefined, db), true);
    assert.equal(await ps.isTenantEnabledByPlatform("t-2", undefined, db), false);

    // getUserTenants filters out secondary workspace
    const userTenants = await tc.getUserTenants("u-dual", db);
    assert.deepEqual(
      userTenants.map((m) => m.tenant.id),
      ["t-1"],
    );

    // Joining secondary workspace returns multi_tenant_disabled
    const t2 = (await tc.getTenantById("t-2", db))!;
    const elig = await tc.evaluateJoinEligibility(
      t2,
      { id: "u-joiner", email: "joiner@other.org", emailVerified: true },
      {},
      db,
    );
    assert.deepEqual(elig, { allowed: false, reason: "multi_tenant_disabled" });

    // Calendar feed resolves only for primary tenant
    const cal1 = await calendar.resolveTenantCalendarToken("cal-t1");
    const cal2 = await calendar.resolveTenantCalendarToken("cal-t2");
    assert.equal(cal1?.tenantId, "t-1");
    assert.equal(cal2, null);

    // Re-enabling multi-tenant mode restores secondary workspace immediately
    const restored = await ps.updatePlatformSettings(
      { multiTenantEnabled: true, allowSelfServeWorkspaces: true, primaryTenantId: "t-1" },
      db,
    );
    assert.equal(restored.ok, true);
    assert.equal(await ps.isTenantEnabledByPlatform("t-2", undefined, db), true);
    assert.deepEqual(
      (await tc.getUserTenants("u-dual", db)).map((m) => m.tenant.id).sort(),
      ["t-1", "t-2"],
    );
    assert.equal((await calendar.resolveTenantCalendarToken("cal-t2"))?.tenantId, "t-2");
  });

  it("evaluateRegistrationPolicy enforces open, domains (+group invite override), and invite (+role preservation)", async () => {
    await db.insert(s.tenants).values([
      { id: "t-pol-open", slug: "pol-open", name: "Open", status: "active", registrationMode: "open" },
      {
        id: "t-pol-dom",
        slug: "pol-dom",
        name: "Dom",
        status: "active",
        registrationMode: "domains",
        allowedDomains: ["uni.edu"],
      },
      { id: "t-pol-inv", slug: "pol-inv", name: "Inv", status: "active", registrationMode: "invite" },
    ]);

    const openT = (await tc.getTenantById("t-pol-open", db))!;
    const domT = (await tc.getTenantById("t-pol-dom", db))!;
    const invT = (await tc.getTenantById("t-pol-inv", db))!;

    // Open allows anyone as researcher
    assert.deepEqual(await tc.evaluateRegistrationPolicy(openT, "anyone@example.com", db), {
      allowed: true,
      role: "researcher",
      tenantInviteId: undefined,
    });

    // Domains blocks external, allows uni.edu, allows external with pending group invite
    assert.deepEqual(await tc.evaluateRegistrationPolicy(domT, "ext@gmail.com", db), {
      allowed: false,
      reason: "domain_not_allowed",
    });
    assert.deepEqual(await tc.evaluateRegistrationPolicy(domT, "ok@uni.edu", db), {
      allowed: true,
      role: "researcher",
      tenantInviteId: undefined,
    });
    await db.insert(s.researchGroups).values({
      id: "g-pol-dom",
      tenantId: domT.id,
      name: "Dom Group",
      supervisorId: "u-sup",
    });
    await db.insert(s.groupInvites).values({
      id: "gi-pol-dom",
      tenantId: domT.id,
      groupId: "g-pol-dom",
      email: "ext@gmail.com",
      invitedById: "u-sup",
      status: "pending",
    });
    assert.deepEqual(await tc.evaluateRegistrationPolicy(domT, "ext@gmail.com", db), {
      allowed: true,
      role: "researcher",
    });

    // Invite-only blocks uninvited, honors direct tenant invite role & ID
    assert.deepEqual(await tc.evaluateRegistrationPolicy(invT, "stranger@uni.edu", db), {
      allowed: false,
      reason: "invite_required",
    });
    await db.insert(s.tenantInvites).values({
      id: "ti-pol-inv",
      tenantId: invT.id,
      email: "vip@example.org",
      role: "supervisor",
      invitedById: "u-sup",
      status: "pending",
    });
    assert.deepEqual(await tc.evaluateRegistrationPolicy(invT, "vip@example.org", db), {
      allowed: true,
      role: "supervisor",
      tenantInviteId: "ti-pol-inv",
    });
  });
});

describe("10. SLR Phase 4 quality appraisal, comparability guardrails, taxonomy, exports & tenant isolation", () => {
  it("validates quality summary, SVG XML escaping, comparability warnings, LaTeX escaping & VOSviewer CSV safety", async () => {
    const syn = await import("../../src/lib/review-synthesis");

    assert.equal(syn.DEFAULT_QUALITY_CRITERIA.length, 8);
    assert.equal(syn.SUBMISSION_PACKAGE_ITEMS.length, 7);

    // Quality summary & XML-escaped SVG
    const summary = syn.summarizeQualityAssessments(
      [{ id: "c1", code: "QA<1>", question: "Clear objective?" }],
      ["s1", "s2"],
      [
        { studyId: "s1", criterionId: "c1", judgment: "yes" },
        { studyId: "s2", criterionId: "c1", judgment: "partial" },
      ],
    );
    assert.equal(summary[0].yes, 1);
    assert.equal(summary[0].partial, 1);
    const qSvg = syn.renderQualitySvg(summary);
    assert.ok(qSvg.includes("QA&lt;1&gt;"));
    assert.ok(!qSvg.includes("QA<1>"));

    // Comparability guardrails (Principle #10)
    const valMapSame = new Map([
      ["s1:ctx", { status: "extracted" as const, value: "EuRoC MAV" }],
      ["s2:ctx", { status: "extracted" as const, value: "EuRoC MAV" }],
    ]);
    assert.equal(syn.checkComparisonComparability(["s1", "s2"], [{ id: "ctx", label: "Dataset" }], valMapSame).comparable, true);

    const valMapDiff = new Map([
      ["s1:ctx", { status: "extracted" as const, value: "EuRoC MAV" }],
      ["s2:ctx", { status: "extracted" as const, value: "TUM VI" }],
    ]);
    const diffRes = syn.checkComparisonComparability(["s1", "s2"], [{ id: "ctx", label: "Dataset" }], valMapDiff);
    assert.equal(diffRes.comparable, false);
    assert.deepEqual(diffRes.warnings[0].distinctValues, ["EuRoC MAV", "TUM VI"]);

    // Synthesis charts & XML-escaped SVG
    const chartData = syn.computeSynthesisCharts(
      [{ id: "s1", year: 2024 }, { id: "s2", year: 2024 }],
      [{ id: "n1", name: "Feature <VIO>" }],
      [{ studyId: "s1", nodeId: "n1" }],
      [{ id: "f1", label: "Power" }],
      [{ studyId: "s1", fieldId: "f1", status: "nr" }],
    );
    assert.equal(chartData.byYear[0].count, 2);
    assert.equal(chartData.completeness[0].nr, 1);
    const sSvg = syn.renderSynthesisSvg(chartData);
    assert.ok(sSvg.includes("Feature &lt;VIO&gt;"));
    assert.ok(!sSvg.includes("Feature <VIO>"));

    // Markdown, LaTeX escaping & VOSviewer formula-safe CSV
    const bundle = {
      title: "Review & Test_1 100% #1 $5",
      topic: "Test topic",
      objective: null,
      phase: "synthesis",
      frameworkType: "picoc",
      frameworkData: {},
      synthesisApproach: "narrative" as const,
      synthesisRationale: "Heterogeneous studies.",
      draft: {},
      rqs: [{ code: "RQ1", question: "What works?" }],
      criteria: [{ kind: "inclusion", code: "IC1", description: "Aerial" }],
      searches: [],
      prisma: { dbRecordsIdentified: 10, dbDuplicatesRemoved: 2, dbRecordsScreened: 8, dbExcludedTA: 4, dbExcludedFT: 3, totalIncluded: 1 },
      qualitySummary: summary,
      taxonomy: [{ name: "Feature", count: 1 }],
      gaps: [{ title: "Energy", status: "verified", cautiousFormulation: "Needs reporting", supportsCount: 2, challengesCount: 0 }],
      studies: [{ paperCode: "P001", citationKey: "qin2018", title: "VINS_Mono", authors: "Qin", year: 2018, venue: "TRO" }],
    };
    assert.ok(syn.renderReviewMarkdown(bundle).includes("# Review & Test_1 100% #1 $5"));
    const tex = syn.renderReviewLatex(bundle);
    assert.ok(tex.includes("Review \\& Test\\_1 100\\% \\#1 \\$5"));
    assert.ok(tex.includes("\\cite{qin2018}"));

    const vos = syn.buildVosviewerCsv(
      [{ id: "s1", authors: "=SUM(1,2)", title: "Study", year: 2024, venue: "IEEE", doi: null, abstract: null, entryType: "article" }],
      new Map([["s1", ["Tag A", "Tag B"]]]),
    );
    assert.ok(vos.startsWith("\uFEFF"));
    assert.ok(vos.includes('"\'=SUM(1,2)"'));
    assert.ok(vos.includes('"Tag A; Tag B"'));
  });

  it("enforces cross-tenant/cross-review quality & taxonomy links and updates live fingerprints", async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "p4-t1", slug: "p4-one", name: "P4 One", status: "active" },
      { id: "p4-t2", slug: "p4-two", name: "P4 Two", status: "active" },
    ]);
    await db.insert(s.users).values([
      { id: "p4-u1", name: "U1", email: "u1@p4.test", passwordHash: "h" },
      { id: "p4-u2", name: "U2", email: "u2@p4.test", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "p4-t1", userId: "p4-u1", role: "admin" },
      { tenantId: "p4-t2", userId: "p4-u2", role: "admin" },
    ]);
    await db.insert(s.researchGroups).values([
      { id: "p4-g1", tenantId: "p4-t1", name: "G1", supervisorId: "p4-u1" },
      { id: "p4-g2", tenantId: "p4-t2", name: "G2", supervisorId: "p4-u2" },
    ]);
    await db.insert(s.libraryReferences).values([
      { id: "p4-r1", tenantId: "p4-t1", groupId: "p4-g1", citationKey: "k1", title: "Ref 1" },
    ]);
    await db.insert(s.literatureReviews).values([
      { id: "p4-rev1", tenantId: "p4-t1", groupId: "p4-g1", title: "R1", topic: "T1", createdById: "p4-u1" },
      { id: "p4-rev2", tenantId: "p4-t1", groupId: "p4-g1", title: "R2", topic: "T2", createdById: "p4-u1" },
      { id: "p4-rev3", tenantId: "p4-t2", groupId: "p4-g2", title: "R3", topic: "T3", createdById: "p4-u2" },
    ]);
    await db.insert(s.reviewStudies).values([
      { id: "p4-s1", tenantId: "p4-t1", reviewId: "p4-rev1", referenceId: "p4-r1", paperCode: "P001" },
    ]);
    await db.insert(s.reviewQualityCriteria).values([
      { id: "p4-qc1", tenantId: "p4-t1", reviewId: "p4-rev1", code: "QA1", question: "Q1" },
      { id: "p4-qc2", tenantId: "p4-t1", reviewId: "p4-rev2", code: "QA1", question: "Q2" },
      { id: "p4-qc3", tenantId: "p4-t2", reviewId: "p4-rev3", code: "QA1", question: "Q3" },
    ]);
    await db.insert(s.reviewTaxonomyNodes).values([
      { id: "p4-tn1", tenantId: "p4-t1", reviewId: "p4-rev1", name: "Cat 1" },
      { id: "p4-tn2", tenantId: "p4-t1", reviewId: "p4-rev2", name: "Cat 2" },
      { id: "p4-tn3", tenantId: "p4-t2", reviewId: "p4-rev3", name: "Cat 3" },
    ]);

    assert.equal(await reviews.validateReviewQualityCriterionLink("p4-t1", "p4-rev1", "p4-qc1"), true);
    assert.equal(await reviews.validateReviewQualityCriterionLink("p4-t1", "p4-rev1", "p4-qc2"), false);
    assert.equal(await reviews.validateReviewQualityCriterionLink("p4-t1", "p4-rev1", "p4-qc3"), false);

    assert.equal(await reviews.validateReviewTaxonomyNodeLink("p4-t1", "p4-rev1", "p4-tn1"), true);
    assert.equal(await reviews.validateReviewTaxonomyNodeLink("p4-t1", "p4-rev1", "p4-tn2"), false);
    assert.equal(await reviews.validateReviewTaxonomyNodeLink("p4-t1", "p4-rev1", "p4-tn3"), false);

    const scope1 = { tenantId: "p4-t1", tenantSlug: "p4-one", userId: "p4-u1", role: "admin" as const };
    const scope2 = { tenantId: "p4-t2", tenantSlug: "p4-two", userId: "p4-u2", role: "admin" as const };
    const fp0 = await live.tenantFingerprints(scope1, ["review:p4-rev1"]);
    assert.ok(fp0["review:p4-rev1"]);
    assert.equal((await live.tenantFingerprints(scope2, ["review:p4-rev1"]))["review:p4-rev1"], undefined);

    await db.insert(s.reviewQualityAssessments).values({
      id: "p4-qa1",
      tenantId: "p4-t1",
      reviewId: "p4-rev1",
      studyId: "p4-s1",
      criterionId: "p4-qc1",
      judgment: "yes",
    });
    const fp1 = await live.tenantFingerprints(scope1, ["review:p4-rev1"]);
    assert.notEqual(fp1["review:p4-rev1"], fp0["review:p4-rev1"]);

    await db.insert(s.reviewTargetVenues).values({
      id: "p4-tv1",
      tenantId: "p4-t1",
      reviewId: "p4-rev1",
      name: "Drones",
    });
    const fp2 = await live.tenantFingerprints(scope1, ["review:p4-rev1"]);
    assert.notEqual(fp2["review:p4-rev1"], fp1["review:p4-rev1"]);

    const checkClient = createClient({ url: TEST_DB_URL, timeout: 5000 });
    try {
      const fk = await checkClient.execute("PRAGMA foreign_key_check;");
      assert.equal(fk.rows.length, 0, `FK violations found: ${JSON.stringify(fk.rows)}`);
    } finally {
      checkClient.close();
    }
  });
});

describe("11. SLR Phase 5 study PDF prefix, OpenAlex mock/SSRF guards, review comments & live fingerprints", () => {
  it("validates PDF storage prefix, OpenAlex SSRF/mock responses, comment target access & live bump", async () => {
    const oa = await import("../../src/lib/openalex");
    const prevMode = process.env.OPENALEX_MODE;
    process.env.OPENALEX_MODE = "mock";
    try {
      assert.equal(uploads.tenantStudyPdfPrefix("t1", "rev1"), "tenants/t1/reviews/rev1/studies/");

      const badUrl = await oa.fetchOpenAlexCitations("http://169.254.169.254/latest", "backward");
      assert.equal(badUrl.ok, false);
      const badDoi = await oa.fetchOpenAlexCitations("not-a-doi", "forward");
      assert.equal(badDoi.ok, false);

      const back = await oa.fetchOpenAlexCitations("10.1109/TRO.2018.2853729", "backward");
      assert.equal(back.ok, true);
      if (back.ok) {
        assert.equal(back.records.length, 2);
        assert.ok(back.records.every((r) => r.title && r.doi && r.abstract));
      }

      const fwd = await oa.fetchOpenAlexCitations("10.1109/TRO.2018.2853729", "forward");
      assert.equal(fwd.ok, true);
      if (fwd.ok) {
        assert.equal(fwd.records.length, 2);
        assert.ok(fwd.records.every((r) => r.title && r.doi && r.abstract));
      }

      assert.equal(oa.reconstructAbstract({ Hello: [0], world: [1] }), "Hello world");
    } finally {
      if (prevMode === undefined) delete process.env.OPENALEX_MODE;
      else process.env.OPENALEX_MODE = prevMode;
    }

    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "p5-t1", slug: "p5-one", name: "P5 One", status: "active" },
      { id: "p5-t2", slug: "p5-two", name: "P5 Two", status: "active" },
    ]);
    await db.insert(s.users).values([
      { id: "p5-admin", name: "Admin", email: "a@p5.test", passwordHash: "h" },
      { id: "p5-sup", name: "Sup", email: "s@p5.test", passwordHash: "h" },
      { id: "p5-mem", name: "Member", email: "m@p5.test", passwordHash: "h" },
      { id: "p5-out", name: "Outsider", email: "o@p5.test", passwordHash: "h" },
      { id: "p5-other", name: "OtherTenant", email: "x@p5.test", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "p5-t1", userId: "p5-admin", role: "admin" },
      { tenantId: "p5-t1", userId: "p5-sup", role: "supervisor" },
      { tenantId: "p5-t1", userId: "p5-mem", role: "researcher" },
      { tenantId: "p5-t1", userId: "p5-out", role: "researcher" },
      { tenantId: "p5-t2", userId: "p5-other", role: "admin" },
    ]);
    await db.insert(s.researchGroups).values([
      { id: "p5-g1", tenantId: "p5-t1", name: "G1", supervisorId: "p5-sup" },
      { id: "p5-g2", tenantId: "p5-t2", name: "G2", supervisorId: "p5-other" },
    ]);
    await db.insert(s.groupMembers).values([
      { groupId: "p5-g1", userId: "p5-sup", role: "lead" },
      { groupId: "p5-g1", userId: "p5-mem", role: "member" },
    ]);
    await db.insert(s.libraryReferences).values([
      { id: "p5-ref1", tenantId: "p5-t1", groupId: "p5-g1", citationKey: "k1", title: "Seed Study" },
    ]);
    await db.insert(s.literatureReviews).values([
      { id: "p5-rev1", tenantId: "p5-t1", groupId: "p5-g1", title: "P5 Review", topic: "Topic", createdById: "p5-mem" },
    ]);
    await db.insert(s.reviewStudies).values([
      { id: "p5-st1", tenantId: "p5-t1", reviewId: "p5-rev1", referenceId: "p5-ref1", paperCode: "P001" },
    ]);

    const adminScope = { tenantId: "p5-t1", tenantSlug: "p5-one", userId: "p5-admin", role: "admin" as const };
    const supScope = { tenantId: "p5-t1", tenantSlug: "p5-one", userId: "p5-sup", role: "supervisor" as const };
    const memScope = { tenantId: "p5-t1", tenantSlug: "p5-one", userId: "p5-mem", role: "researcher" as const };
    const outScope = { tenantId: "p5-t1", tenantSlug: "p5-one", userId: "p5-out", role: "researcher" as const };
    const foreignScope = { tenantId: "p5-t2", tenantSlug: "p5-two", userId: "p5-other", role: "admin" as const };

    // Review comment target access
    const memRev = await comments.getTenantCommentTargetAccess(memScope, { reviewId: "p5-rev1" });
    assert.equal(memRev?.canView, true);
    assert.equal(memRev?.canModerate, false);
    assert.equal(memRev?.entityType, "review");

    const supRev = await comments.getTenantCommentTargetAccess(supScope, { reviewId: "p5-rev1" });
    assert.equal(supRev?.canModerate, true);
    const adminRev = await comments.getTenantCommentTargetAccess(adminScope, { reviewId: "p5-rev1" });
    assert.equal(adminRev?.canModerate, true);

    const outRev = await comments.getTenantCommentTargetAccess(outScope, { reviewId: "p5-rev1" });
    assert.equal(outRev?.canView, false);
    assert.equal(await comments.getTenantCommentTargetAccess(foreignScope, { reviewId: "p5-rev1" }), undefined);

    // Study comment target access
    const memSt = await comments.getTenantCommentTargetAccess(memScope, { reviewStudyId: "p5-st1" });
    assert.equal(memSt?.canView, true);
    assert.equal(memSt?.canModerate, false);
    assert.equal((await comments.getTenantCommentTargetAccess(supScope, { reviewStudyId: "p5-st1" }))?.canModerate, true);
    assert.equal((await comments.getTenantCommentTargetAccess(outScope, { reviewStudyId: "p5-st1" }))?.canView, false);
    assert.equal(await comments.getTenantCommentTargetAccess(foreignScope, { reviewStudyId: "p5-st1" }), undefined);

    // Live fingerprint bump on review comment
    const fpBefore = await live.tenantFingerprints(memScope, ["review:p5-rev1"]);
    await db.insert(s.comments).values({
      id: "p5-c1",
      reviewId: "p5-rev1",
      authorId: "p5-mem",
      body: "Check protocol notes",
    });
    const fpAfter = await live.tenantFingerprints(memScope, ["review:p5-rev1"]);
    assert.notEqual(fpAfter["review:p5-rev1"], fpBefore["review:p5-rev1"]);

    const checkClient = createClient({ url: TEST_DB_URL, timeout: 5000 });
    try {
      const fk = await checkClient.execute("PRAGMA foreign_key_check;");
      assert.equal(fk.rows.length, 0, `FK violations found: ${JSON.stringify(fk.rows)}`);
    } finally {
      checkClient.close();
    }
  });
});

describe("12. Batch 1 profile propagation (designation & department on join)", () => {
  it("copies users.designation and users.department into tenant_memberships on joinTenant and acceptGroupInviteWithTenant", async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "b1-t1", slug: "b1-open", name: "B1 Open", status: "active", registrationMode: "open" },
      { id: "b1-t2", slug: "b1-inv", name: "B1 Invite", status: "active", registrationMode: "invite" },
    ]);
    await db.insert(s.users).values([
      { id: "b1-sup", name: "Sup", email: "sup@b1.test", passwordHash: "h", emailVerifiedAt: new Date() },
      {
        id: "b1-u1",
        name: "Dr. Alice",
        email: "alice@b1.test",
        passwordHash: "h",
        designation: "Associate Professor",
        department: "AI & Robotics",
        emailVerifiedAt: new Date(),
      },
      {
        id: "b1-u2",
        name: "Bob",
        email: "bob@b1.test",
        passwordHash: "h",
        designation: "PhD Fellow",
        department: "Bioinformatics",
        emailVerifiedAt: new Date(),
      },
    ]);
    await db.insert(s.researchGroups).values([
      { id: "b1-g2", tenantId: "b1-t2", name: "Bio Group", supervisorId: "b1-sup" },
    ]);
    const [inv] = await db
      .insert(s.groupInvites)
      .values({ id: "b1-gi1", tenantId: "b1-t2", groupId: "b1-g2", email: "bob@b1.test", invitedById: "b1-sup" })
      .returning();

    const t1 = (await tc.getTenantById("b1-t1", db))!;
    const joined = await tc.joinTenant(t1, { id: "b1-u1", email: "alice@b1.test", emailVerified: true }, {}, db);
    assert.equal(joined.ok, true);
    const m1 = await tc.getTenantMembership("b1-t1", "b1-u1", db);
    assert.equal(m1?.designation, "Associate Professor");
    assert.equal(m1?.department, "AI & Robotics");

    const accepted = await tc.acceptGroupInviteWithTenant(
      { id: "b1-u2", email: "bob@b1.test", emailVerified: true, name: "Bob" },
      inv.id,
      {},
      db,
    );
    assert.equal(accepted.ok, true);
    const m2 = await tc.getTenantMembership("b1-t2", "b1-u2", db);
    assert.equal(m2?.designation, "PhD Fellow");
    assert.equal(m2?.department, "Bioinformatics");
  });
});

describe("13. Discord-style RBAC engine, hierarchy, group overrides & migration 0018", () => {
  it("resolves workspace multi-role unions, Discord group override precedence, and hierarchy anti-escalation", () => {
    const everyone = { id: "r-everyone", permissions: ["create_submissions", "contribute_library"], position: 0 };
    const reviewer = { id: "r-rev", permissions: ["manage_reviews"], position: 20 };
    const curator = { id: "r-cur", permissions: ["manage_venues", "view_reports"], position: 40 };
    const admin = { id: "r-admin", permissions: ["administrator"], position: 100 };

    // 1. Multi-role union (@everyone ∪ assigned roles)
    const multi = perms.resolveWorkspacePermissions({
      defaultRole: everyone,
      assignedRoles: [reviewer, curator],
    });
    assert.equal(multi.highestPosition, 40);
    assert.equal(multi.permissions.has("create_submissions"), true);
    assert.equal(multi.permissions.has("manage_reviews"), true);
    assert.equal(multi.permissions.has("manage_venues"), true);
    assert.equal(multi.permissions.has("administrator"), false);

    // 2. Administrator grants every permission
    const adminRes = perms.resolveWorkspacePermissions({
      defaultRole: everyone,
      assignedRoles: [admin],
    });
    for (const key of perms.PERMISSION_KEYS) {
      assert.equal(adminRes.permissions.has(key), true);
    }

    // 3. Group overrides precedence:
    //    @everyone deny → role deny/allow (Allow > Deny) → member deny/allow (beats roles)
    const groupPerms = perms.resolveGroupPermissions({
      workspacePermissions: multi.permissions,
      defaultRoleId: "r-everyone",
      assignedRoleIds: ["r-rev", "r-cur"],
      userId: "u-1",
      isGroupMember: false,
      isGroupSupervisor: false,
      overrides: [
        { targetType: "role", targetId: "r-everyone", allow: [], deny: ["create_submissions"] },
        { targetType: "role", targetId: "r-rev", allow: [], deny: ["view_group", "manage_projects"] },
        // Role Allow beats Role Deny on the same permission!
        { targetType: "role", targetId: "r-cur", allow: ["view_group", "manage_projects"], deny: [] },
        // Member override beats all role overrides!
        { targetType: "member", targetId: "u-1", allow: ["approve_submissions"], deny: ["manage_projects"] },
      ],
    });
    assert.equal(groupPerms.has("create_submissions"), false); // denied by @everyone
    assert.equal(groupPerms.has("view_group"), true); // role allow > role deny
    assert.equal(groupPerms.has("manage_projects"), false); // member deny beats role allow
    assert.equal(groupPerms.has("approve_submissions"), true); // member allow

    // 4. Administrator is completely immune to @everyone & member denies
    const adminGroupPerms = perms.resolveGroupPermissions({
      workspacePermissions: adminRes.permissions,
      defaultRoleId: "r-everyone",
      assignedRoleIds: ["r-admin"],
      userId: "u-admin",
      isGroupMember: false,
      isGroupSupervisor: false,
      overrides: [
        { targetType: "role", targetId: "r-everyone", allow: [], deny: ["view_group", "manage_group"] },
        { targetType: "member", targetId: "u-admin", allow: [], deny: ["view_group", "manage_group"] },
      ],
    });
    assert.equal(adminGroupPerms.has("view_group"), true);
    assert.equal(adminGroupPerms.has("manage_group"), true);

    // 5. Role hierarchy & anti-escalation guards
    assert.equal(perms.canManageRolePosition({ isAdmin: false, highestPosition: 50, targetPosition: 49 }), true);
    assert.equal(perms.canManageRolePosition({ isAdmin: false, highestPosition: 50, targetPosition: 50 }), false);
    assert.equal(perms.canManageRolePosition({ isAdmin: false, highestPosition: 50, targetPosition: 100 }), false);
    assert.equal(perms.canManageRolePosition({ isAdmin: true, highestPosition: 100, targetPosition: 100 }), true);
    assert.equal(
      perms.canManageTargetMember({ isAdmin: false, highestPosition: 60, targetHighestPosition: 50, targetIsAdmin: false }),
      true,
    );
    assert.equal(
      perms.canManageTargetMember({ isAdmin: false, highestPosition: 60, targetHighestPosition: 50, targetIsAdmin: true }),
      false,
    );
    assert.equal(perms.canGrantPermissions(new Set(["manage_roles", "manage_venues"]), ["manage_venues"]), true);
    assert.equal(perms.canGrantPermissions(new Set(["manage_roles", "manage_venues"]), ["administrator"]), false);
    assert.equal(perms.canGrantPermissions(new Set(["manage_roles", "manage_venues"]), ["manage_groups"]), false);
  });

  it("enforces tenant-scoped custom roles, group overrides in DAL queries, and migration 0018 idempotent backfill", async () => {
    await clearAllTables();
    await db.insert(s.tenants).values([
      { id: "rb-t1", slug: "rb-one", name: "RB One", status: "active" },
      { id: "rb-t2", slug: "rb-two", name: "RB Two", status: "active" },
    ]);
    await db.insert(s.users).values([
      { id: "rb-admin", name: "Admin", email: "a@rb.test", passwordHash: "h" },
      { id: "rb-sup", name: "Sup", email: "s@rb.test", passwordHash: "h" },
      { id: "rb-res", name: "Res", email: "r@rb.test", passwordHash: "h" },
      { id: "rb-t2admin", name: "T2 Admin", email: "a2@rb.test", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "rb-t1", userId: "rb-admin", role: "admin" },
      { tenantId: "rb-t1", userId: "rb-sup", role: "supervisor" },
      { tenantId: "rb-t1", userId: "rb-res", role: "researcher" },
      { tenantId: "rb-t2", userId: "rb-t2admin", role: "admin" },
    ]);
    await rbac.ensureTenantStarterRoles("rb-t1");
    await rbac.ensureTenantStarterRoles("rb-t2");
    await rbac.assignLegacyTierRoles("rb-t1", "rb-admin", "admin");
    await rbac.assignLegacyTierRoles("rb-t1", "rb-sup", "supervisor");
    await rbac.assignLegacyTierRoles("rb-t2", "rb-t2admin", "admin");

    await db.insert(s.researchGroups).values([
      { id: "rb-g1", tenantId: "rb-t1", name: "Group A", supervisorId: "rb-sup" },
      { id: "rb-g2", tenantId: "rb-t1", name: "Group B", supervisorId: "rb-sup" },
      { id: "rb-g3", tenantId: "rb-t2", name: "Foreign Group", supervisorId: "rb-t2admin" },
    ]);
    // rb-res is a member of Group B only
    await db.insert(s.groupMembers).values([
      { groupId: "rb-g1", userId: "rb-sup", role: "lead" },
      { groupId: "rb-g2", userId: "rb-sup", role: "lead" },
      { groupId: "rb-g2", userId: "rb-res", role: "member" },
    ]);

    // Custom role "Observer" in rb-t1 assigned to rb-res
    await db.insert(s.tenantRoles).values({
      id: "rb-role-obs",
      tenantId: "rb-t1",
      name: "Observer",
      color: "#0891b2",
      position: 20,
      permissions: ["manage_venues"],
      isDefault: false,
    });
    await db.insert(s.tenantMemberRoles).values({
      tenantId: "rb-t1",
      userId: "rb-res",
      roleId: "rb-role-obs",
    });

    // Role override grants view_group on Group A; Member override denies view_group on Group B
    await db.insert(s.groupPermissionOverrides).values([
      {
        tenantId: "rb-t1",
        groupId: "rb-g1",
        targetType: "role",
        targetId: "rb-role-obs",
        allow: ["view_group", "manage_projects"],
        deny: [],
      },
      {
        tenantId: "rb-t1",
        groupId: "rb-g2",
        targetType: "member",
        targetId: "rb-res",
        allow: [],
        deny: ["view_group"],
      },
    ]);

    const resRbac = await rbac.getMemberRbac("rb-t1", "rb-res", "researcher");
    assert.equal(resRbac.permissions.has("manage_venues"), true);
    assert.equal(resRbac.permissions.has("administrator"), false);

    const resScope = {
      tenantId: "rb-t1",
      tenantSlug: "rb-one",
      userId: "rb-res",
      role: "researcher" as const,
      permissions: resRbac.permissions,
      roleIds: resRbac.assignedRoleIds,
      defaultRoleId: resRbac.defaultRole?.id ?? null,
    };

    const viewable = await rbac.getTenantGroupsWithPermission(resScope, "view_group");
    assert.deepEqual(viewable.map((g) => g.id), ["rb-g1"]); // gained Group A, revoked Group B!

    const manageableProjects = await rbac.getTenantGroupsWithPermission(resScope, "manage_projects");
    assert.deepEqual(manageableProjects.map((g) => g.id), ["rb-g1"]);

    // Cross-tenant admin cannot view rb-t1 groups even with administrator
    const t2Scope = { tenantId: "rb-t2", tenantSlug: "rb-two", userId: "rb-t2admin", role: "admin" as const };
    const t2Viewable = await rbac.getTenantGroupsWithPermission(t2Scope, "view_group");
    assert.deepEqual(t2Viewable.map((g) => g.id), ["rb-g3"]);

    // Active admin count reflects Discord administrator permission
    assert.equal(await rbac.countActiveAdminMembers("rb-t1"), 1);

    // Verify 0018_discord_rbac.sql backfill on a pre-0018 DB snapshot
    const migFile = "test-mig-0018.db";
    for (const suf of ["", "-wal", "-shm", "-journal"]) rmSync(`${migFile}${suf}`, { force: true });
    const migClient = createClient({ url: `file:${migFile}`, timeout: 5000 });
    try {
      await migClient.execute("PRAGMA foreign_keys = ON;");
      const sqlFiles = readdirSync("drizzle")
        .filter((f) => f.endsWith(".sql"))
        .sort();
      const pre0018 = sqlFiles.filter((f) => f < "0018_");
      const mig0018 = sqlFiles.find((f) => f.startsWith("0018_"));
      assert.ok(mig0018, "Expected 0018_discord_rbac.sql migration");

      const splitSql = (raw: string) =>
        raw
          .split("--> statement-breakpoint")
          .map((chunk) => chunk.trim())
          .filter(Boolean);

      for (const f of pre0018) {
        for (const stmt of splitSql(readFileSync(path.join("drizzle", f), "utf8"))) {
          await migClient.execute(stmt);
        }
      }
      // Insert legacy tenant + 3 memberships before 0018 runs
      await migClient.execute(
        "INSERT INTO tenants (id, slug, name, created_at, updated_at) VALUES ('leg-t1', 'legacy-lab', 'Legacy Lab', cast(unixepoch() as integer), cast(unixepoch() as integer))",
      );
      await migClient.execute(
        "INSERT INTO users (id, name, email, password_hash, created_at) VALUES ('lu-a', 'A', 'a@leg.test', 'h', cast(unixepoch() as integer)), ('lu-s', 'S', 's@leg.test', 'h', cast(unixepoch() as integer)), ('lu-r', 'R', 'r@leg.test', 'h', cast(unixepoch() as integer))",
      );
      await migClient.execute(
        "INSERT INTO tenant_memberships (tenant_id, user_id, role, joined_at) VALUES ('leg-t1', 'lu-a', 'admin', cast(unixepoch() as integer)), ('leg-t1', 'lu-s', 'supervisor', cast(unixepoch() as integer)), ('leg-t1', 'lu-r', 'researcher', cast(unixepoch() as integer))",
      );

      for (const stmt of splitSql(readFileSync(path.join("drizzle", mig0018), "utf8"))) {
        await migClient.execute(stmt);
      }

      const rolesRes = await migClient.execute("SELECT id, system_key, is_default FROM tenant_roles WHERE tenant_id = 'leg-t1' ORDER BY position DESC");
      assert.equal(rolesRes.rows.length, 3);
      assert.deepEqual(
        rolesRes.rows.map((r) => r.system_key),
        ["admin", "supervisor", "researcher"],
      );
      const linksRes = await migClient.execute("SELECT user_id, role_id FROM tenant_member_roles WHERE tenant_id = 'leg-t1' ORDER BY user_id");
      assert.equal(linksRes.rows.length, 2); // admin + supervisor mapped; researcher uses implicit @everyone
      const fk = await migClient.execute("PRAGMA foreign_key_check;");
      assert.equal(fk.rows.length, 0);
    } finally {
      migClient.close();
      for (const suf of ["", "-wal", "-shm", "-journal"]) rmSync(`${migFile}${suf}`, { force: true });
    }
  });
});

describe("14. SLR Phase 1 P0 integrity (RBAC, PRISMA/IRR math, parsers, quality, exports)", () => {
  it("enforces Discord-style review access flags (canView vs canContribute vs canManage vs canCreateSubmissions)", async () => {
    await clearAllTables();
    await db.insert(s.tenants).values({ id: "slr-t1", slug: "slr-lab", name: "SLR Lab", status: "active" });
    await db.insert(s.users).values([
      { id: "slr-sup", name: "Sup", email: "sup@slr.test", passwordHash: "h" },
      { id: "slr-viewer", name: "Viewer", email: "viewer@slr.test", passwordHash: "h" },
      { id: "slr-contrib", name: "Contrib", email: "contrib@slr.test", passwordHash: "h" },
    ]);
    await db.insert(s.tenantMemberships).values([
      { tenantId: "slr-t1", userId: "slr-sup", role: "supervisor" },
      { tenantId: "slr-t1", userId: "slr-viewer", role: "researcher" },
      { tenantId: "slr-t1", userId: "slr-contrib", role: "researcher" },
    ]);
    await rbac.ensureTenantStarterRoles("slr-t1");
    await rbac.assignLegacyTierRoles("slr-t1", "slr-sup", "supervisor");

    await db.insert(s.researchGroups).values({
      id: "slr-g1",
      tenantId: "slr-t1",
      name: "Systematic Review Group",
      supervisorId: "slr-sup",
    });
    await db.insert(s.groupMembers).values([
      { groupId: "slr-g1", userId: "slr-sup", role: "lead" },
      { groupId: "slr-g1", userId: "slr-viewer", role: "member" },
      { groupId: "slr-g1", userId: "slr-contrib", role: "member" },
    ]);
    // Override viewer to read-only (deny contribute_reviews and create_submissions)
    await db.insert(s.groupPermissionOverrides).values({
      tenantId: "slr-t1",
      groupId: "slr-g1",
      targetType: "member",
      targetId: "slr-viewer",
      allow: ["view_group"],
      deny: ["contribute_reviews", "manage_reviews", "create_submissions"],
    });
    await db.insert(s.literatureReviews).values({
      id: "slr-r1",
      tenantId: "slr-t1",
      groupId: "slr-g1",
      title: "SLR RBAC Test",
      topic: "Testing review permissions",
      createdById: "slr-sup",
    });

    const viewerRbac = await rbac.getMemberRbac("slr-t1", "slr-viewer", "researcher");
    const viewerAccess = await reviews.getTenantReviewAccess(
      {
        tenantId: "slr-t1",
        tenantSlug: "slr-lab",
        userId: "slr-viewer",
        role: "researcher",
        permissions: viewerRbac.permissions,
        roleIds: viewerRbac.assignedRoleIds,
        defaultRoleId: viewerRbac.defaultRole?.id ?? null,
      },
      "slr-r1",
    );
    assert.ok(viewerAccess);
    assert.equal(viewerAccess.canView, true);
    assert.equal(viewerAccess.canContribute, false);
    assert.equal(viewerAccess.canManage, false);
    assert.equal(viewerAccess.canCreateSubmissions, false);

    const contribRbac = await rbac.getMemberRbac("slr-t1", "slr-contrib", "researcher");
    const contribAccess = await reviews.getTenantReviewAccess(
      {
        tenantId: "slr-t1",
        tenantSlug: "slr-lab",
        userId: "slr-contrib",
        role: "researcher",
        permissions: contribRbac.permissions,
        roleIds: contribRbac.assignedRoleIds,
        defaultRoleId: contribRbac.defaultRole?.id ?? null,
      },
      "slr-r1",
    );
    assert.ok(contribAccess);
    assert.equal(contribAccess.canView, true);
    assert.equal(contribAccess.canContribute, true);
    assert.equal(contribAccess.canManage, false);

    const supRbac = await rbac.getMemberRbac("slr-t1", "slr-sup", "supervisor");
    const supAccess = await reviews.getTenantReviewAccess(
      {
        tenantId: "slr-t1",
        tenantSlug: "slr-lab",
        userId: "slr-sup",
        role: "supervisor",
        permissions: supRbac.permissions,
        roleIds: supRbac.assignedRoleIds,
        defaultRoleId: supRbac.defaultRole?.id ?? null,
      },
      "slr-r1",
    );
    assert.ok(supAccess);
    assert.equal(supAccess.canManage, true);
    assert.equal(supAccess.canCreateSubmissions, true);
  });

  it("computes PRISMA 2020 flow counts accurately, rolls up >4 exclusion reasons, and computes Cohen/Fleiss kappa", async () => {
    const prisma = await import("../../src/lib/prisma");
    const criteriaById = new Map([
      ["ec1", { code: "EC1", description: "Wrong domain" }],
      ["ec2", { code: "EC2", description: "No evaluation" }],
      ["ec3", { code: "EC3", description: "Short abstract" }],
      ["ec4", { code: "EC4", description: "Not English" }],
      ["ec5", { code: "EC5", description: "Duplicate dataset" }],
    ]);

    const counts = prisma.computePrismaCounts(
      [{ phase: "formal", recordsRetrieved: 20, duplicatesRemoved: 4 }],
      [
        // Excluded at T/A even if fullTextStatus was mistakenly set to "sought": MUST NOT count as report sought
        {
          pool: "formal",
          discoveryMethod: "database",
          screeningStage: "title_abstract",
          finalDecision: "excluded_ta",
          fullTextStatus: "sought",
          exclusionCriterionId: "ec1",
          exclusionReason: null,
        },
        // Background-only with retrieved fullTextStatus: MUST NOT count as report sought
        {
          pool: "formal",
          discoveryMethod: "database",
          screeningStage: "full_text",
          finalDecision: "background_only",
          fullTextStatus: "retrieved",
          exclusionCriterionId: null,
          exclusionReason: null,
        },
        // Not retrieved pending FT: counts in reportsNotRetrieved, NOT in pendingFTCount or reportsAssessed
        {
          pool: "formal",
          discoveryMethod: "database",
          screeningStage: "full_text",
          finalDecision: "pending",
          fullTextStatus: "not_retrieved",
          exclusionCriterionId: null,
          exclusionReason: null,
        },
        // 5 distinct FT exclusion reasons to test >4 rollup
        ...(["ec1", "ec2", "ec3", "ec4", "ec5"] as const).map((ec) => ({
          pool: "formal" as const,
          discoveryMethod: "database" as const,
          screeningStage: "full_text" as const,
          finalDecision: "excluded_ft" as const,
          fullTextStatus: "retrieved" as const,
          exclusionCriterionId: ec,
          exclusionReason: null,
        })),
        // Included database study
        {
          pool: "formal",
          discoveryMethod: "database",
          screeningStage: "full_text",
          finalDecision: "included",
          fullTextStatus: "retrieved",
          exclusionCriterionId: null,
          exclusionReason: null,
        },
        // Other methods T/A excluded
        {
          pool: "formal",
          discoveryMethod: "backward_citation",
          screeningStage: "title_abstract",
          finalDecision: "excluded_ta",
          fullTextStatus: "unknown",
          exclusionCriterionId: "ec1",
          exclusionReason: null,
        },
      ],
      criteriaById,
    );

    assert.equal(counts.dbRecordsScreened, 9);
    assert.equal(counts.dbExcludedTA, 1);
    assert.equal(counts.backgroundOnlyCount, 1);
    assert.equal(counts.dbReportsSought, 7); // 1 not_retrieved + 5 excluded_ft + 1 included
    assert.equal(counts.dbReportsNotRetrieved, 1);
    assert.equal(counts.dbReportsAssessed, 6);
    assert.equal(counts.pendingFTCount, 0); // not_retrieved is not pending FT
    assert.equal(counts.otherExcludedTA, 1);
    assert.equal(counts.otherReportsSought, 0);

    const lines = prisma.formatPrismaExclusionLines(counts.dbExclusionReasons, 4, 22);
    assert.equal(lines.length, 4);
    assert.equal(lines[3], "• Other reasons (n = 2)");
    const svg = prisma.renderPrismaSvg(counts);
    assert.ok(svg.includes("Other reasons (n = 2)"));
    assert.ok(svg.includes("other T/A excluded (n = 1)"));

    // Zero-variance Cohen's kappa must return null instead of 1
    const zeroVar = prisma.computeCohensKappa([
      { a: "include", b: "include" },
      { a: "include", b: "include" },
    ]);
    assert.equal(zeroVar.observedAgreement, 1);
    assert.equal(zeroVar.kappa, null);
    assert.equal(zeroVar.label, "Undefined (zero variance)");

    // Canonical 2-rater IRR must be invariant to vote insertion order
    const irrA = prisma.computeReviewerStageIrr([
      { studyId: "s1", reviewerId: "r1", vote: "include" },
      { studyId: "s1", reviewerId: "r2", vote: "include" },
      { studyId: "s2", reviewerId: "r2", vote: "exclude" },
      { studyId: "s2", reviewerId: "r1", vote: "exclude" },
      { studyId: "s3", reviewerId: "r1", vote: "include" },
      { studyId: "s3", reviewerId: "r2", vote: "exclude" },
    ]);
    const irrB = prisma.computeReviewerStageIrr([
      { studyId: "s1", reviewerId: "r2", vote: "include" },
      { studyId: "s1", reviewerId: "r1", vote: "include" },
      { studyId: "s2", reviewerId: "r1", vote: "exclude" },
      { studyId: "s2", reviewerId: "r2", vote: "exclude" },
      { studyId: "s3", reviewerId: "r2", vote: "exclude" },
      { studyId: "s3", reviewerId: "r1", vote: "include" },
    ]);
    assert.equal(irrA.method, "cohen");
    assert.equal(irrA.kappa, irrB.kappa);
    assert.ok(irrA.kappa !== null && Math.abs(irrA.kappa - 2 / 5) < 1e-9);

    // 3+ raters switches to generalized Fleiss' kappa
    const fleiss = prisma.computeReviewerStageIrr([
      { studyId: "s1", reviewerId: "r1", vote: "include" },
      { studyId: "s1", reviewerId: "r2", vote: "include" },
      { studyId: "s1", reviewerId: "r3", vote: "include" },
      { studyId: "s2", reviewerId: "r1", vote: "exclude" },
      { studyId: "s2", reviewerId: "r2", vote: "exclude" },
      { studyId: "s2", reviewerId: "r3", vote: "exclude" },
    ]);
    assert.equal(fleiss.method, "fleiss");
    assert.equal(fleiss.kappa, 1);
    assert.equal(fleiss.label, "Almost perfect");
  });

  it("parses nested-brace BibTeX abstracts, deduplicates citation keys, fixes RIS authors/abstracts, and parses RFC 4180 CSV quotes", async () => {
    const bib = await import("../../src/lib/bibtex");
    const ris = await import("../../src/lib/ris");

    const bibText = `@article{smith2024,
      title = {Vision for {UAV} Navigation},
      author = {Smith, Alice},
      year = {2024},
      doi = {10.1109/TRO\\_2024.1234},
      abstract = {We evaluate {ROS 2} and {RGB-D} sensing under {GPS}-denied flight.}
    }`;
    const parsedBib = bib.parseBibtex(bibText);
    assert.equal(parsedBib.ok, true);
    if (parsedBib.ok) {
      assert.equal(parsedBib.entries[0].doi, "10.1109/TRO_2024.1234");
      assert.equal(parsedBib.entries[0].abstract, "We evaluate ROS 2 and RGB-D sensing under GPS-denied flight.");
    }

    // Colliding citation keys must be deduplicated in exported .bib
    const exportedBib = bib.toBibtexFile([
      {
        citationKey: "smith2024",
        entryType: "article",
        title: "Paper A",
        authors: null,
        year: 2024,
        venue: null,
        volume: null,
        pages: null,
        doi: "10.1/a\ninjected",
        url: null,
      },
      {
        citationKey: "smith2024",
        entryType: "article",
        title: "Paper B",
        authors: null,
        year: 2024,
        venue: null,
        volume: null,
        pages: null,
        doi: "10.1/b",
        url: null,
      },
    ]);
    assert.ok(exportedBib.includes("@article{smith2024,"));
    assert.ok(exportedBib.includes("@article{smith2024_2,"));
    assert.equal(exportedBib.includes("\ninjected"), false);

    // RIS prefers AU over A1 (no duplication), ignores A2 editors, prefers AB over N2
    const risText = [
      "TY  - CONF",
      "TI  - Tactile Grasping",
      "AU  - Doe, Jane",
      "A1  - Doe, Jane",
      "A2  - Editor, Bob",
      "AB  - Primary abstract text.",
      "N2  - Duplicate abstract note.",
      "PY  - 2025",
      "ER  -",
    ].join("\n");
    const parsedRis = ris.parseRis(risText);
    assert.equal(parsedRis.ok, true);
    if (parsedRis.ok) {
      assert.equal(parsedRis.entries[0].authors, "Doe, Jane");
      assert.equal(parsedRis.entries[0].abstract, "Primary abstract text.");
    }

    // RFC 4180 CSV handles unquoted mid-cell inch marks without swallowing rows
    const csvText = [
      "Title,Authors,Year",
      '12" UAV Rotor Study,Alice Smith,2024',
      "Second Paper,Bob Jones,2025",
    ].join("\n");
    const parsedCsv = ris.parseBibliographicCsv(csvText);
    assert.equal(parsedCsv.ok, true);
    if (parsedCsv.ok) {
      assert.equal(parsedCsv.entries.length, 2);
      assert.equal(parsedCsv.entries[0].title, '12" UAV Rotor Study');
      assert.equal(parsedCsv.entries[1].title, "Second Paper");
    }
  });

  it("separates unassessed quality rows, guards comparability, and safely escapes LaTeX, Markdown, and CSV exports", async () => {
    const syn = await import("../../src/lib/review-synthesis");
    const csv = await import("../../src/lib/csv");

    // Missing quality judgments must be counted as unassessed, not unclear
    const qaSummary = syn.summarizeQualityAssessments(
      [{ id: "q1", code: "QA1", question: "Clear objective?" }],
      ["s1", "s2", "s3"],
      [
        { studyId: "s1", criterionId: "q1", judgment: "yes" },
        { studyId: "s2", criterionId: "q1", judgment: "na" },
      ],
    );
    assert.equal(qaSummary[0].yes, 1);
    assert.equal(qaSummary[0].na, 1);
    assert.equal(qaSummary[0].unclear, 0);
    assert.equal(qaSummary[0].unassessed, 1);
    const qaSvg = syn.renderQualitySvg(qaSummary);
    assert.ok(qaSvg.includes("100% Yes (1/3)"));
    assert.ok(qaSvg.includes("Unassessed"));

    // Comparability guardrail ignores `na` as missing and never leaks non-extracted values
    const cmp = syn.checkComparisonComparability(
      ["s1", "s2", "s3"],
      [{ id: "f1", label: "Dataset" }],
      new Map([
        ["s1:f1", { status: "extracted", value: "KITTI" }],
        ["s2:f1", { status: "extracted", value: "KITTI" }],
        ["s3:f1", { status: "na", value: "ignored-note" }],
      ]),
    );
    assert.equal(cmp.comparable, true);

    // LaTeX backslash escaping and \cite{} preservation
    assert.equal(syn.escapeLatex("a\\b{c}_d%"), "a\\textbackslash{}b\\{c\\}\\_d\\%");
    assert.equal(
      syn.escapeLatexProse("Prior work \\cite{smith2024, doe_2025} improved 50% of runs."),
      "Prior work \\cite{smith2024,doe_2025} improved 50\\% of runs.",
    );

    // Markdown keeps live structured tables even when custom draft prose exists and escapes pipes
    const md = syn.renderReviewMarkdown({
      title: "Drone SLR",
      topic: "Autonomous UAVs",
      objective: "Evaluate SLAM",
      phase: "manuscript",
      frameworkType: "pico",
      frameworkData: {},
      synthesisApproach: "narrative",
      synthesisRationale: null,
      draft: {
        introduction: "Custom intro prose.",
        methodology: "Custom methods prose.",
        results: "Custom results prose \\cite{smith2024}.",
      },
      rqs: [{ code: "RQ1", question: "How accurate?" }],
      criteria: [{ kind: "inclusion", code: "IC1", description: "Peer reviewed" }],
      searches: [{ databaseName: "IEEE | Scopus", queryString: "UAV\nAND SLAM", recordsRetrieved: 10, duplicatesRemoved: 2 }],
      prisma: {
        dbRecordsIdentified: 10,
        dbDuplicatesRemoved: 2,
        dbRecordsScreened: 8,
        dbExcludedTA: 5,
        dbReportsNotRetrieved: 1,
        dbExcludedFT: 1,
        otherRecordsIdentified: 2,
        otherIncluded: 1,
        totalIncluded: 2,
      },
      qualitySummary: qaSummary,
      taxonomy: [{ name: "Visual SLAM", count: 2 }],
      gaps: [{ title: "Edge latency", status: "verified", cautiousFormulation: "Few hardware benchmarks", supportsCount: 2, challengesCount: 0 }],
      studies: [{ paperCode: "S1", citationKey: "bad key!", title: "Fast | SLAM\nv2", authors: "Smith", year: 2024, venue: "TRO" }],
    });
    assert.ok(md.includes("Custom intro prose."));
    assert.ok(md.includes("### Research Questions"));
    assert.ok(md.includes("Custom methods prose."));
    assert.ok(md.includes("### Search Log (Formal)"));
    assert.ok(md.includes("IEEE \\| Scopus"));
    assert.ok(md.includes("Fast \\| SLAM v2"));
    assert.ok(md.includes("1 reports not retrieved"));
    assert.ok(md.includes("2 identified via other methods"));

    const tex = syn.renderReviewLatex({
      title: "Drone SLR",
      topic: "Autonomous UAVs",
      objective: "Evaluate SLAM",
      phase: "manuscript",
      frameworkType: "pico",
      frameworkData: {},
      synthesisApproach: "narrative",
      synthesisRationale: null,
      draft: { results: "As shown in \\cite{smith2024}, error dropped 10%." },
      rqs: [],
      criteria: [],
      searches: [],
      prisma: { dbRecordsIdentified: 1, dbDuplicatesRemoved: 0, dbRecordsScreened: 1, dbExcludedTA: 0, dbExcludedFT: 0, totalIncluded: 1 },
      qualitySummary: [],
      taxonomy: [],
      gaps: [],
      studies: [{ paperCode: "S1", citationKey: "bad key!", title: "Fast SLAM", authors: "Smith", year: 2024, venue: "TRO" }],
    });
    assert.ok(tex.includes("As shown in \\cite{smith2024}, error dropped 10\\%."));
    assert.ok(tex.includes("\\cite{badkey}"));

    // CSV formula injection with leading whitespace
    assert.equal(csv.csvCell("  =SUM(1,2)"), `"'  =SUM(1,2)"`);
    assert.equal(csv.csvCell("\t+cmd"), `"'\t+cmd"`);
  });
});

describe("15. SLR Phase 2 UX helpers (natural paperCode sort, keyword highlighting, prose detection)", () => {
  it("sorts paper codes naturally, highlights include/exclude keywords safely, and detects prose extraction fields", async () => {
    const ux = await import("../../src/lib/slr-ux");

    assert.deepEqual(
      ["P100", "P2", "P10", "P1", "P20"].sort(ux.comparePaperCodes),
      ["P1", "P2", "P10", "P20", "P100"],
    );
    assert.deepEqual(
      ["S12", "S2", "S1"].sort(ux.comparePaperCodes),
      ["S1", "S2", "S12"],
    );

    const inc = ux.parseHighlightTerms("UAV, visual-inertial, a, UAV, real-time");
    assert.deepEqual(inc, ["UAV", "visual-inertial", "real-time"]);

    // Longest match wins; exclude wins ties
    const segs = ux.segmentHighlightedText(
      "Real-time UAV odometry in simulation only.",
      ["UAV", "simulation"],
      ["simulation only"],
    );
    assert.deepEqual(segs, [
      { text: "Real-time ", kind: "plain" },
      { text: "UAV", kind: "include" },
      { text: " odometry in ", kind: "plain" },
      { text: "simulation only", kind: "exclude" },
      { text: ".", kind: "plain" },
    ]);

    // Tie: same keyword in include and exclude → exclude wins
    const tie = ux.segmentHighlightedText("A survey paper", ["survey"], ["survey"]);
    assert.deepEqual(tie, [
      { text: "A ", kind: "plain" },
      { text: "survey", kind: "exclude" },
      { text: " paper", kind: "plain" },
    ]);

    assert.equal(ux.isProseExtractionField({ key: "main_findings", label: "Main Findings", fieldType: "text" }), true);
    assert.equal(ux.isProseExtractionField({ key: "research_objective", label: "Research Objective", fieldType: "text" }), true);
    assert.equal(ux.isProseExtractionField({ key: "localization_accuracy", label: "Localization Accuracy", fieldType: "number_unit" }), false);
    assert.equal(ux.isProseExtractionField({ key: "vio_category", label: "VIO Category", fieldType: "select" }), false);
  });
});
