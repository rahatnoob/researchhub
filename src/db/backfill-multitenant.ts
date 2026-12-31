// =============================================================
// IDEMPOTENT MULTI-TENANT BACKFILL
// Supports BOTH pre-0010 (expand) databases containing app_settings,
// users.role, and users.calendar_token_hash AND post-0010 (contracted)
// databases via runtime schema introspection.
// Safe to re-run: preserves existing rows and creates no duplicates.
// =============================================================

import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { db as AppDb } from "./index";
import * as s from "./schema";

export const DEFAULT_TENANT_ID = "tenant-default";
export const DEFAULT_TENANT_SLUG = "default";

const TENANT_SCOPED_SECURITY_EVENTS = [
  "role_changed",
  "settings_changed",
  "permission_denied",
  "member_invited",
  "member_removed",
  "member_disabled",
  "member_enabled",
] as const satisfies readonly (typeof s.SECURITY_EVENT_TYPES)[number][];

function isGlobalPath(link: string) {
  return (
    link === "/account" ||
    link.startsWith("/account/") ||
    link.startsWith("/verify-email") ||
    link.startsWith("/platform") ||
    link.startsWith("/workspaces")
  );
}

function shouldRewriteLink(link: string) {
  return (
    link.startsWith("/") &&
    !link.startsWith("/t/") &&
    !link.startsWith("/join/") &&
    !isGlobalPath(link)
  );
}

function parseJsonStringArray(raw: unknown, fallback: string[]): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export type BackfillOptions = {
  defaultTenantId?: string;
  defaultSlug?: string;
  rewriteNotificationLinks?: boolean;
  forceCreateDefault?: boolean;
};

export type BackfillResult = {
  createdDefaultTenant: boolean;
  skippedEmptyDb: boolean;
  tenantId: string | null;
  tenantSlug: string | null;
  membershipsCreated: number;
  superAdminsPromoted: number;
  rowsUpdated: {
    researchGroups: number;
    groupInvites: number;
    projects: number;
    venues: number;
    submissions: number;
    libraryReferences: number;
    activityLogs: number;
    notifications: number;
    securityEvents: number;
    notificationLinksRewritten: number;
  };
};

type LegacySettingsRow = {
  lab_name: string | null;
  lab_description: string | null;
  logo_key: string | null;
  logo_type: string | null;
  accent_color: string | null;
  registration_mode: string | null;
  allowed_domains: string | null;
  venue_types: string | null;
  research_areas: string | null;
  deadline_warning_days: number | null;
  week_starts_on: number | null;
  updated_at: number | null;
};

type LegacyUserRow = {
  id: string;
  role: string;
  is_super_admin: number;
  designation: string | null;
  department: string | null;
  disabled: number;
  calendar_token_hash: string | null;
  created_at: number;
};

const VALID_ACCENTS = new Set<string>(s.ACCENT_COLORS);
const VALID_REG_MODES = new Set<string>(s.REGISTRATION_MODES);
const VALID_ROLES = new Set<string>(s.USER_ROLES);

export async function backfillMultiTenant(
  database: typeof AppDb,
  options: BackfillOptions = {},
): Promise<BackfillResult> {
  const defaultTenantId = options.defaultTenantId ?? DEFAULT_TENANT_ID;
  const defaultSlug = options.defaultSlug ?? DEFAULT_TENANT_SLUG;
  const rewriteLinks = options.rewriteNotificationLinks ?? false;
  const forceCreateDefault = options.forceCreateDefault ?? false;

  const emptyRows = {
    researchGroups: 0,
    groupInvites: 0,
    projects: 0,
    venues: 0,
    submissions: 0,
    libraryReferences: 0,
    activityLogs: 0,
    notifications: 0,
    securityEvents: 0,
    notificationLinksRewritten: 0,
  };

  // Introspect schema before opening the transaction (read-only metadata queries)
  const client = database.$client;
  const appSettingsTable = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_settings'",
  );
  const hasAppSettings = appSettingsTable.rows.length > 0;

  const userColsResult = await client.execute("PRAGMA table_info(users)");
  const userCols = new Set(userColsResult.rows.map((r) => String(r.name)));
  const hasLegacyRole = userCols.has("role");
  const hasLegacyCalendarToken = userCols.has("calendar_token_hash");

  const legacySettings: LegacySettingsRow | null = hasAppSettings
    ? ((
        await client.execute(
          "SELECT lab_name, lab_description, logo_key, logo_type, accent_color, registration_mode, allowed_domains, venue_types, research_areas, deadline_warning_days, week_starts_on, updated_at FROM app_settings WHERE id = 1",
        )
      ).rows[0] as unknown as LegacySettingsRow | undefined) ?? null
    : null;

  return database.transaction(async (tx) => {
    // 1. Find or create the default tenant
    let [tenant] = await tx
      .select({ id: s.tenants.id, slug: s.tenants.slug })
      .from(s.tenants)
      .where(sql`${s.tenants.id} = ${defaultTenantId} or ${s.tenants.slug} = ${defaultSlug}`);

    let createdDefaultTenant = false;

    if (!tenant) {
      const [[userCount], [groupCount], [venueCount]] = await Promise.all([
        tx.select({ n: count() }).from(s.users),
        tx.select({ n: count() }).from(s.researchGroups),
        tx.select({ n: count() }).from(s.venues),
      ]);

      const hasExistingData = !!legacySettings || userCount.n > 0 || groupCount.n > 0 || venueCount.n > 0;
      if (!hasExistingData && !forceCreateDefault) {
        return {
          createdDefaultTenant: false,
          skippedEmptyDb: true,
          tenantId: null,
          tenantSlug: null,
          membershipsCreated: 0,
          superAdminsPromoted: 0,
          rowsUpdated: emptyRows,
        };
      }

      const accent =
        legacySettings?.accent_color && VALID_ACCENTS.has(legacySettings.accent_color)
          ? (legacySettings.accent_color as (typeof s.ACCENT_COLORS)[number])
          : "indigo";
      const regMode =
        legacySettings?.registration_mode && VALID_REG_MODES.has(legacySettings.registration_mode)
          ? (legacySettings.registration_mode as (typeof s.REGISTRATION_MODES)[number])
          : "open";

      const [inserted] = await tx
        .insert(s.tenants)
        .values({
          id: defaultTenantId,
          slug: defaultSlug,
          name: legacySettings?.lab_name ?? "ResearchHub",
          description: legacySettings?.lab_description ?? null,
          status: "active",
          logoKey: legacySettings?.logo_key ?? null,
          logoType: legacySettings?.logo_type ?? null,
          accentColor: accent,
          registrationMode: regMode,
          allowedDomains: parseJsonStringArray(legacySettings?.allowed_domains, []),
          venueTypes: parseJsonStringArray(legacySettings?.venue_types, ["journal", "conference"]),
          researchAreas: parseJsonStringArray(legacySettings?.research_areas, []),
          deadlineWarningDays: legacySettings?.deadline_warning_days != null ? Number(legacySettings.deadline_warning_days) : 30,
          weekStartsOn: legacySettings?.week_starts_on != null ? Number(legacySettings.week_starts_on) : 6,
          timezone: "Asia/Dhaka",
          updatedAt:
            legacySettings?.updated_at != null ? new Date(Number(legacySettings.updated_at) * 1000) : new Date(),
        })
        .onConflictDoNothing()
        .returning({ id: s.tenants.id, slug: s.tenants.slug });

      tenant = inserted;
      createdDefaultTenant = !!inserted;

      if (!tenant) {
        [tenant] = await tx
          .select({ id: s.tenants.id, slug: s.tenants.slug })
          .from(s.tenants)
          .where(sql`${s.tenants.id} = ${defaultTenantId} or ${s.tenants.slug} = ${defaultSlug}`);
      }
    }

    if (!tenant) {
      throw new Error("Could not find or create the default tenant.");
    }

    // 2. Ensure memberships exist for users (using legacy columns when present)
    let membershipsCreated = 0;
    let superAdminsPromoted = 0;

    // Keep this insert compatible with 0009 onward. Drizzle's current table
    // insert also names optional columns that older databases do not have.
    const insertMembership = (m: typeof s.tenantMemberships.$inferInsert) =>
      tx.all<{ user_id: string }>(sql`
        INSERT INTO tenant_memberships
          (tenant_id, user_id, role, designation, department, disabled, calendar_token_hash, joined_at)
        VALUES (${m.tenantId}, ${m.userId}, ${m.role ?? "researcher"}, ${m.designation ?? null},
          ${m.department ?? null}, ${Number(!!m.disabled)}, ${m.calendarTokenHash ?? null},
          ${Math.floor((m.joinedAt ?? new Date()).getTime() / 1000)})
        ON CONFLICT (tenant_id, user_id) DO NOTHING RETURNING user_id
      `);

    if (hasLegacyRole) {
      const legacyUsers = await tx.all<LegacyUserRow>(
        sql.raw(
          `SELECT id, role, is_super_admin, designation, department, disabled, ${
            hasLegacyCalendarToken ? "calendar_token_hash" : "NULL AS calendar_token_hash"
          }, created_at FROM users`,
        ),
      );
      for (const u of legacyUsers) {
        const role = VALID_ROLES.has(u.role) ? (u.role as (typeof s.USER_ROLES)[number]) : "researcher";
        const inserted = await insertMembership({
          tenantId: tenant.id,
          userId: u.id,
          role,
          designation: u.designation ?? null,
          department: u.department ?? null,
          disabled: Boolean(u.disabled),
          calendarTokenHash: u.calendar_token_hash ?? null,
          joinedAt: new Date(Number(u.created_at) * 1000),
        });
        membershipsCreated += inserted.length;
      }

      const promoted = await tx.all<{ id: string }>(
        sql.raw(`UPDATE users SET is_super_admin = 1 WHERE role = 'admin' AND is_super_admin = 0 RETURNING id`),
      );
      superAdminsPromoted = promoted.length;
    } else {
      // Contracted schema: only add orphan users (users with zero memberships in any tenant)
      const allUsers = await tx
        .select({
          id: s.users.id,
          isSuperAdmin: s.users.isSuperAdmin,
          designation: s.users.designation,
          department: s.users.department,
          disabled: s.users.disabled,
          createdAt: s.users.createdAt,
        })
        .from(s.users);

      const existingMemberships = await tx
        .select({ userId: s.tenantMemberships.userId })
        .from(s.tenantMemberships);
      const usersWithMembership = new Set(existingMemberships.map((m) => m.userId));

      for (const u of allUsers) {
        if (usersWithMembership.has(u.id)) continue;
        const inserted = await insertMembership({
          tenantId: tenant.id,
          userId: u.id,
          role: u.isSuperAdmin ? "admin" : "researcher",
          designation: u.designation,
          department: u.department,
          disabled: u.disabled,
          joinedAt: u.createdAt,
        });
        membershipsCreated += inserted.length;
      }
    }

    // 3. Backfill tenant_id where NULL on domain tables (for pre-0010 DBs; no-op on NOT NULL DBs)
    const researchGroupsUpdated = await tx
      .update(s.researchGroups)
      .set({ tenantId: tenant.id })
      .where(isNull(s.researchGroups.tenantId))
      .returning({ id: s.researchGroups.id });

    const groupInvitesUpdated = await tx
      .update(s.groupInvites)
      .set({
        tenantId: sql`coalesce((select ${s.researchGroups.tenantId} from ${s.researchGroups} where ${s.researchGroups.id} = ${s.groupInvites.groupId}), ${tenant.id})`,
      })
      .where(isNull(s.groupInvites.tenantId))
      .returning({ id: s.groupInvites.id });

    const projectsUpdated = await tx
      .update(s.projects)
      .set({
        tenantId: sql`coalesce((select ${s.researchGroups.tenantId} from ${s.researchGroups} where ${s.researchGroups.id} = ${s.projects.groupId}), ${tenant.id})`,
      })
      .where(isNull(s.projects.tenantId))
      .returning({ id: s.projects.id });

    const venuesUpdated = await tx
      .update(s.venues)
      .set({ tenantId: tenant.id })
      .where(isNull(s.venues.tenantId))
      .returning({ id: s.venues.id });

    const submissionsUpdated = await tx
      .update(s.submissions)
      .set({
        tenantId: sql`coalesce((select ${s.researchGroups.tenantId} from ${s.researchGroups} where ${s.researchGroups.id} = ${s.submissions.groupId}), ${tenant.id})`,
      })
      .where(isNull(s.submissions.tenantId))
      .returning({ id: s.submissions.id });

    const libraryRefsUpdated = await tx
      .update(s.libraryReferences)
      .set({
        tenantId: sql`coalesce((select ${s.researchGroups.tenantId} from ${s.researchGroups} where ${s.researchGroups.id} = ${s.libraryReferences.groupId}), ${tenant.id})`,
      })
      .where(isNull(s.libraryReferences.tenantId))
      .returning({ id: s.libraryReferences.id });

    const activityUpdated = await tx
      .update(s.activityLogs)
      .set({ tenantId: tenant.id })
      .where(isNull(s.activityLogs.tenantId))
      .returning({ id: s.activityLogs.id });

    // Notifications: backfill only workspace-scoped notices (leave global account notices null)
    const nullTenantNotifications = await tx
      .select({ id: s.notifications.id, link: s.notifications.link })
      .from(s.notifications)
      .where(isNull(s.notifications.tenantId));

    const workspaceNotificationIds = nullTenantNotifications
      .filter((n) => n.link !== null && !isGlobalPath(n.link))
      .map((n) => n.id);

    let notificationsCount = 0;
    if (workspaceNotificationIds.length > 0) {
      const updated = await tx
        .update(s.notifications)
        .set({ tenantId: tenant.id })
        .where(and(isNull(s.notifications.tenantId), inArray(s.notifications.id, workspaceNotificationIds)))
        .returning({ id: s.notifications.id });
      notificationsCount = updated.length;
    }

    // Security events: backfill only tenant-scoped event types (leave global auth/platform events null)
    const securityUpdated = await tx
      .update(s.securityEvents)
      .set({ tenantId: tenant.id })
      .where(and(isNull(s.securityEvents.tenantId), inArray(s.securityEvents.type, [...TENANT_SCOPED_SECURITY_EVENTS])))
      .returning({ id: s.securityEvents.id });

    // Optional: rewrite legacy workspace notification links to /t/<slug>/...
    let notificationLinksRewritten = 0;
    if (rewriteLinks) {
      const tenantNotifications = await tx
        .select({ id: s.notifications.id, link: s.notifications.link })
        .from(s.notifications)
        .where(eq(s.notifications.tenantId, tenant.id));

      for (const n of tenantNotifications) {
        if (!n.link || !shouldRewriteLink(n.link)) continue;
        const newLink = `/t/${tenant.slug}${n.link}`;
        await tx
          .update(s.notifications)
          .set({ link: newLink })
          .where(eq(s.notifications.id, n.id));
        notificationLinksRewritten++;
      }
    }

    return {
      createdDefaultTenant,
      skippedEmptyDb: false,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      membershipsCreated,
      superAdminsPromoted,
      rowsUpdated: {
        researchGroups: researchGroupsUpdated.length,
        groupInvites: groupInvitesUpdated.length,
        projects: projectsUpdated.length,
        venues: venuesUpdated.length,
        submissions: submissionsUpdated.length,
        libraryReferences: libraryRefsUpdated.length,
        activityLogs: activityUpdated.length,
        notifications: notificationsCount,
        securityEvents: securityUpdated.length,
        notificationLinksRewritten,
      },
    };
  });
}
