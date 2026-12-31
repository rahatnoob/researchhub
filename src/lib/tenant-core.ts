// =============================================================
// TENANT CORE — pure server/DB multi-tenant helpers (no next/* or
// react imports, so scripts and Node unit tests can import it
// directly with --conditions=react-server).
// =============================================================

import "server-only";
import { and, asc, eq, gt, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "@/db";
import {
  activityLogs,
  groupInvites,
  groupMembers,
  researchGroups,
  tenantAliases,
  tenantInvites,
  tenantMemberships,
  tenants,
  users,
  type Tenant,
  type USER_ROLES,
} from "@/db/schema";
import {
  hasAnyPermission,
  legacyRoleToPermissions,
  type PermissionKey,
  type RoleSummary,
} from "./permissions";
import { getPlatformSettings, isTenantEnabledByPlatform, resolvePrimaryTenant } from "./platform-settings";
import {
  assignInvitedRole,
  assignLegacyTierRoles,
  countActiveAdminMembers,
  ensureTenantStarterRoles,
} from "./rbac";

type Role = (typeof USER_ROLES)[number];

export const DEFAULT_TENANT_ID = "tenant-default";

export const RESERVED_TENANT_SLUGS = new Set([
  "api",
  "admin",
  "platform",
  "login",
  "register",
  "logout",
  "forgot-password",
  "reset-password",
  "verify-email",
  "unsubscribe",
  "account",
  "workspaces",
  "workspace",
  "new",
  "join",
  "invite",
  "invites",
  "t",
  "auth",
  "static",
  "public",
  "assets",
  "_next",
  "forbidden",
  "dashboard",
  "groups",
  "projects",
  "reviews",
  "tasks",
  "calendar",
  "submissions",
  "library",
  "venues",
  "notifications",
  "settings",
  "security",
  "health",
  "status",
  "www",
  "app",
  "root",
  "system",
  "support",
  "help",
]);

export const TENANT_SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$/;

export function isValidTenantSlug(slug: string): boolean {
  if (!TENANT_SLUG_REGEX.test(slug)) return false;
  if (slug.includes("--")) return false;
  if (RESERVED_TENANT_SLUGS.has(slug)) return false;
  return true;
}

export const TenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((s) => TENANT_SLUG_REGEX.test(s) && !s.includes("--"), "Use 3–50 lowercase letters, numbers, or single hyphens")
  .refine((s) => !RESERVED_TENANT_SLUGS.has(s), "That workspace URL is reserved");

export function extractTenantSlugFromPathname(pathname: string): string | null {
  const match = pathname.match(/^\/(?:api\/)?(?:t|join)\/([a-z0-9-]+)(?:\/|$)/i);
  if (!match) return null;
  const slug = match[1].toLowerCase();
  return isValidTenantSlug(slug) ? slug : null;
}

export function tenantPath(slug: string, path = ""): string {
  const suffix = path ? (path.startsWith("/") ? path : `/${path}`) : "";
  return `/t/${slug}${suffix}`;
}

export function tenantApiPath(slug: string, path: string): string {
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `/api/t/${slug}${suffix}`;
}

// ---------- Scope types passed to tenant-scoped DAL functions ----------

export type TenantScope = {
  tenantId: string;
  userId: string;
  role: Role;
  tenantSlug?: string;
  email?: string;
  permissions?: ReadonlySet<PermissionKey>;
  roleIds?: readonly string[];
  defaultRoleId?: string | null;
  highestPosition?: number;
};

export type TenantContextUser = {
  id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  emailVerified: boolean;
};

export type TenantContext<U extends TenantContextUser = TenantContextUser> = {
  tenant: Tenant;
  user: U;
  membership: {
    role: Role;
    designation: string | null;
    department: string | null;
    joinedAt: Date;
    roles: RoleSummary[];
    assignedRoleIds: string[];
    defaultRoleId: string | null;
    permissions: Set<PermissionKey>;
    highestPosition: number;
  };
  basePath: `/t/${string}`;
};

export function toTenantScope(ctx: TenantContext | TenantScope): TenantScope {
  if ("tenant" in ctx) {
    return {
      tenantId: ctx.tenant.id,
      tenantSlug: ctx.tenant.slug,
      userId: ctx.user.id,
      role: ctx.membership.role,
      email: ctx.user.email,
      permissions: ctx.membership.permissions,
      roleIds: ctx.membership.assignedRoleIds,
      defaultRoleId: ctx.membership.defaultRoleId,
      highestPosition: ctx.membership.highestPosition,
    };
  }
  return ctx;
}

export function getScopePermissions(ctx: TenantContext | TenantScope): ReadonlySet<PermissionKey> {
  if ("tenant" in ctx) return ctx.membership.permissions;
  return ctx.permissions ?? legacyRoleToPermissions(ctx.role);
}

export function hasTenantPermission(
  ctx: TenantContext | TenantScope,
  ...anyOf: PermissionKey[]
): boolean {
  return hasAnyPermission(getScopePermissions(ctx), anyOf);
}

// ---------- Tenant & membership lookups ----------

export async function getTenantBySlug(slug: string, database: DbOrTx = db): Promise<Tenant | undefined> {
  const normalized = slug.trim().toLowerCase();
  if (!normalized || normalized.length > 64) return undefined;
  const [row] = await database.select().from(tenants).where(eq(tenants.slug, normalized));
  if (row) return row;
  const [alias] = await database.select().from(tenantAliases).where(eq(tenantAliases.slug, normalized));
  return alias ? getTenantById(alias.tenantId, database) : undefined;
}

export async function getTenantById(tenantId: string, database: DbOrTx = db): Promise<Tenant | undefined> {
  const [row] = await database.select().from(tenants).where(eq(tenants.id, tenantId));
  return row;
}

export async function getTenantMembership(tenantId: string, userId: string, database: DbOrTx = db) {
  const [row] = await database
    .select()
    .from(tenantMemberships)
    .where(and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.userId, userId)));
  return row;
}

export async function isActiveTenantMember(tenantId: string, userId: string, database: DbOrTx = db): Promise<boolean> {
  const [row] = await database
    .select({ userId: tenantMemberships.userId })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    );
  return !!row;
}

export async function getActiveTenantMemberRole(
  tenantId: string,
  userId: string,
  database: DbOrTx = db,
): Promise<Role | null> {
  const [row] = await database
    .select({ role: tenantMemberships.role })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    );
  return row?.role ?? null;
}

export async function getUserTenants(userId: string, database: DbOrTx = db) {
  const settings = await getPlatformSettings(database);
  let primaryFilterId: string | null = null;
  if (!settings.multiTenantEnabled) {
    const primary = await resolvePrimaryTenant(settings, database);
    if (!primary) return [];
    primaryFilterId = primary.id;
  }

  return database
    .select({
      tenant: tenants,
      role: tenantMemberships.role,
      designation: tenantMemberships.designation,
      department: tenantMemberships.department,
      joinedAt: tenantMemberships.joinedAt,
    })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(
      and(
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.disabled, false),
        eq(tenants.status, "active"),
        primaryFilterId ? eq(tenants.id, primaryFilterId) : undefined,
      ),
    )
    .orderBy(asc(tenants.name));
}

export async function hasAnyActiveTenantAdminRole(userId: string, database: DbOrTx = db): Promise<boolean> {
  const [row] = await database
    .select({ tenantId: tenantMemberships.tenantId })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(
      and(
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.role, "admin"),
        eq(tenantMemberships.disabled, false),
        eq(tenants.status, "active"),
      ),
    )
    .limit(1);
  return !!row;
}

export async function countActiveTenantAdmins(tenantId: string, database: DbOrTx = db): Promise<number> {
  return countActiveAdminMembers(tenantId, database);
}

// ---------- Self-serve tenant creation ----------

export async function createTenantWithAdmin(
  input: {
    name: string;
    slug: string;
    description?: string | null;
    creatorId: string;
    designation?: string | null;
    department?: string | null;
  },
  database: typeof db = db,
): Promise<{ ok: true; tenant: Tenant } | { ok: false; reason: "invalid_slug" | "slug_taken" }> {
  const parsedSlug = TenantSlugSchema.safeParse(input.slug);
  if (!parsedSlug.success) {
    return { ok: false, reason: "invalid_slug" };
  }
  const slug = parsedSlug.data;

  return database.transaction(async (tx) => {
    const [reserved] = await tx.select().from(tenantAliases).where(eq(tenantAliases.slug, slug));
    if (reserved) return { ok: false, reason: "slug_taken" };
    const [tenant] = await tx
      .insert(tenants)
      .values({
        slug,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        status: "active",
        createdById: input.creatorId,
      })
      .onConflictDoNothing({ target: tenants.slug })
      .returning();

    if (!tenant) {
      return { ok: false, reason: "slug_taken" };
    }

    await ensureTenantStarterRoles(tenant.id, tx);

    await tx.insert(tenantMemberships).values({
      tenantId: tenant.id,
      userId: input.creatorId,
      role: "admin",
      designation: input.designation ?? null,
      department: input.department ?? null,
    });

    await assignLegacyTierRoles(tenant.id, input.creatorId, "admin", input.creatorId, tx);

    await tx.insert(activityLogs).values({
      tenantId: tenant.id,
      actorId: input.creatorId,
      action: `created workspace ${tenant.name}`,
      entityType: "tenant",
      entityId: tenant.id,
    });

    return { ok: true, tenant };
  });
}

// ---------- Join policies & invites ----------

export type RegistrationPolicyResult =
  | { allowed: false; reason: "suspended" | "invite_required" | "domain_not_allowed" }
  | { allowed: true; role: Role; roleId?: string | null; tenantInviteId?: string };

export async function evaluateRegistrationPolicy(
  tenant: Tenant,
  rawEmail: string,
  database: DbOrTx = db,
): Promise<RegistrationPolicyResult> {
  if (tenant.status !== "active") {
    return { allowed: false, reason: "suspended" };
  }

  const email = rawEmail.trim().toLowerCase();
  const now = new Date();

  const [[tenantInvite], [groupInvite]] = await Promise.all([
    database
      .select({ id: tenantInvites.id, role: tenantInvites.role, roleId: tenantInvites.roleId })
      .from(tenantInvites)
      .where(
        and(
          eq(tenantInvites.tenantId, tenant.id),
          eq(tenantInvites.email, email),
          eq(tenantInvites.status, "pending"),
          or(isNull(tenantInvites.expiresAt), gt(tenantInvites.expiresAt, now)),
        ),
      )
      .limit(1),
    database
      .select({ id: groupInvites.id })
      .from(groupInvites)
      .where(and(eq(groupInvites.tenantId, tenant.id), eq(groupInvites.email, email), eq(groupInvites.status, "pending")))
      .limit(1),
  ]);

  if (tenant.registrationMode === "invite") {
    if (tenantInvite) {
      return {
        allowed: true,
        role: tenantInvite.role,
        ...(tenantInvite.roleId ? { roleId: tenantInvite.roleId } : {}),
        tenantInviteId: tenantInvite.id,
      };
    }
    if (groupInvite) {
      return { allowed: true, role: "researcher" };
    }
    return { allowed: false, reason: "invite_required" };
  }

  if (tenant.registrationMode === "domains") {
    const domain = email.split("@")[1] ?? "";
    const allowed = tenant.allowedDomains.map((d) => d.trim().toLowerCase());
    if (!allowed.includes(domain)) {
      // Explicit direct tenant invite or pending group invite still grants access
      if (tenantInvite) {
        return {
          allowed: true,
          role: tenantInvite.role,
          ...(tenantInvite.roleId ? { roleId: tenantInvite.roleId } : {}),
          tenantInviteId: tenantInvite.id,
        };
      }
      if (groupInvite) {
        return { allowed: true, role: "researcher" };
      }
      return { allowed: false, reason: "domain_not_allowed" };
    }
  }

  return {
    allowed: true,
    role: tenantInvite?.role ?? "researcher",
    ...(tenantInvite?.roleId ? { roleId: tenantInvite.roleId } : {}),
    tenantInviteId: tenantInvite?.id,
  };
}

export type JoinEligibility =
  | {
      allowed: false;
      reason:
        | "suspended"
        | "multi_tenant_disabled"
        | "already_member"
        | "membership_disabled"
        | "email_unverified"
        | "invite_required"
        | "domain_not_allowed";
    }
  | {
      allowed: true;
      role: Role;
      roleId?: string | null;
      tenantInviteId?: string;
    };

export async function evaluateJoinEligibility(
  tenant: Tenant,
  user: { id: string; email: string; emailVerified: boolean },
  options: { requireVerifiedEmail?: boolean; workspaceOffer?: string } = {},
  database: DbOrTx = db,
): Promise<JoinEligibility> {
  if (tenant.status !== "active") {
    return { allowed: false, reason: "suspended" };
  }

  if (!(await isTenantEnabledByPlatform(tenant.id, undefined, database))) {
    return { allowed: false, reason: "multi_tenant_disabled" };
  }

  const existing = await getTenantMembership(tenant.id, user.id, database);
  if (
    existing &&
    (existing.disabled || !options.workspaceOffer || existing.pendingRoleInviteId !== options.workspaceOffer)
  ) {
    return existing.disabled
      ? { allowed: false, reason: "membership_disabled" }
      : { allowed: false, reason: "already_member" };
  }

  if (options.requireVerifiedEmail && !user.emailVerified) {
    return { allowed: false, reason: "email_unverified" };
  }

  return evaluateRegistrationPolicy(tenant, user.email, database);
}

export async function joinTenant(
  tenant: Tenant,
  user: { id: string; email: string; emailVerified: boolean; name?: string },
  opts: { requireVerifiedEmail?: boolean; workspaceOffer?: string } = {},
  database: typeof db = db,
): Promise<
  | { ok: true; role: Role; tenantInviteId?: string }
  | { ok: false; reason: Extract<JoinEligibility, { allowed: false }>["reason"] }
> {
  return database.transaction(async (tx) => {
    const eligibility = await evaluateJoinEligibility(tenant, user, opts, tx);
    if (!eligibility.allowed) {
      return { ok: false, reason: eligibility.reason };
    }

    if (opts.workspaceOffer && eligibility.tenantInviteId !== opts.workspaceOffer) {
      return { ok: false, reason: "invite_required" };
    }
    const [profile] = await tx
      .select({ designation: users.designation, department: users.department })
      .from(users)
      .where(eq(users.id, user.id));

    await tx
      .insert(tenantMemberships)
      .values({
        tenantId: tenant.id,
        userId: user.id,
        role: eligibility.role,
        designation: profile?.designation ?? null,
        department: profile?.department ?? null,
      })
      .onConflictDoUpdate({
        target: [tenantMemberships.tenantId, tenantMemberships.userId],
        set: { role: eligibility.role, pendingRoleInviteId: null },
        setWhere: and(
          eq(tenantMemberships.disabled, false),
          eq(tenantMemberships.pendingRoleInviteId, opts.workspaceOffer ?? ""),
        ),
      });

    const finalRole = await assignInvitedRole(
      tenant.id,
      user.id,
      { roleId: eligibility.roleId, legacyRole: eligibility.role },
      tx,
    );

    if (eligibility.tenantInviteId) {
      await tx.update(tenantInvites).set({ status: "accepted" }).where(eq(tenantInvites.id, eligibility.tenantInviteId));
    }

    await tx.insert(activityLogs).values({
      tenantId: tenant.id,
      actorId: user.id,
      action: `joined workspace ${tenant.name}`,
      entityType: "tenant",
      entityId: tenant.id,
    });

    return { ok: true, role: finalRole, tenantInviteId: eligibility.tenantInviteId };
  });
}

// Accepting a group invite auto-adds the user as a researcher in that tenant
// ONLY if they do not already have a disabled membership in the tenant.
export async function acceptGroupInviteWithTenant(
  user: { id: string; email: string; emailVerified: boolean; name: string },
  inviteId: string,
  opts: { requireVerifiedEmail?: boolean; workspaceOffer?: string } = {},
  database: typeof db = db,
): Promise<
  | { ok: true; group: typeof researchGroups.$inferSelect; tenant: Tenant; addedToTenant: boolean }
  | {
      ok: false;
      reason: "not_found" | "email_unverified" | "tenant_suspended" | "multi_tenant_disabled" | "membership_disabled";
    }
> {
  if (opts.requireVerifiedEmail && !user.emailVerified) {
    return { ok: false, reason: "email_unverified" };
  }

  return database.transaction(async (tx) => {
    const [invite] = await tx.select().from(groupInvites).where(eq(groupInvites.id, inviteId));

    if (!invite || invite.status !== "pending" || invite.email.trim().toLowerCase() !== user.email.trim().toLowerCase()) {
      return { ok: false, reason: "not_found" };
    }

    const [group] = await tx.select().from(researchGroups).where(eq(researchGroups.id, invite.groupId));
    if (!group || !group.tenantId) {
      return { ok: false, reason: "not_found" };
    }

    if (invite.tenantId && invite.tenantId !== group.tenantId) {
      return { ok: false, reason: "not_found" };
    }

    const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, group.tenantId));
    if (!tenant) {
      return { ok: false, reason: "not_found" };
    }
    if (tenant.status !== "active") {
      return { ok: false, reason: "tenant_suspended" };
    }
    if (!(await isTenantEnabledByPlatform(tenant.id, undefined, tx))) {
      return { ok: false, reason: "multi_tenant_disabled" };
    }

    // Check existing tenant membership — NEVER re-enable a disabled membership!
    const existingMembership = await getTenantMembership(tenant.id, user.id, tx);
    if (existingMembership?.disabled) {
      return { ok: false, reason: "membership_disabled" };
    }

    const [offer] = await tx
      .select()
      .from(tenantInvites)
      .where(
        and(
          eq(tenantInvites.tenantId, tenant.id),
          eq(tenantInvites.email, user.email.toLowerCase()),
          eq(tenantInvites.status, "pending"),
          or(isNull(tenantInvites.expiresAt), gt(tenantInvites.expiresAt, new Date())),
        ),
      );
    if (opts.workspaceOffer && (existingMembership || offer?.id !== opts.workspaceOffer)) {
      return { ok: false, reason: "not_found" };
    }
    let addedToTenant = false;
    if (!existingMembership) {
      const [profile] = await tx
        .select({ designation: users.designation, department: users.department })
        .from(users)
        .where(eq(users.id, user.id));
      await tx
        .insert(tenantMemberships)
        .values({
          tenantId: tenant.id,
          userId: user.id,
          role: opts.workspaceOffer ? offer.role : "researcher",
          pendingRoleInviteId: opts.workspaceOffer ? null : offer?.id,
          designation: profile?.designation ?? null,
          department: profile?.department ?? null,
        })
        .onConflictDoNothing({ target: [tenantMemberships.tenantId, tenantMemberships.userId] });
      if (opts.workspaceOffer && offer) {
        await assignInvitedRole(tenant.id, user.id, { roleId: offer.roleId, legacyRole: offer.role }, tx);
        await tx.update(tenantInvites).set({ status: "accepted" }).where(eq(tenantInvites.id, opts.workspaceOffer));
      } else {
        await ensureTenantStarterRoles(tenant.id, tx);
      }
      addedToTenant = true;
    }

    await tx.insert(groupMembers).values({ groupId: group.id, userId: user.id, role: "member" }).onConflictDoNothing();

    await tx.update(groupInvites).set({ status: "accepted" }).where(eq(groupInvites.id, invite.id));

    await tx.insert(activityLogs).values({
      tenantId: tenant.id,
      actorId: user.id,
      action: `joined group ${group.name}`,
      entityType: "group",
      entityId: group.id,
      groupId: group.id,
    });

    return { ok: true, group, tenant, addedToTenant };
  });
}

// A direct assignment supersedes any outstanding offer for that identity.
export async function clearPendingOffer(tx: DbOrTx, tenantId: string, email: string) {
  await tx
    .delete(tenantInvites)
    .where(and(eq(tenantInvites.tenantId, tenantId), eq(tenantInvites.email, email), eq(tenantInvites.status, "pending")));
}

// Every role editor uses the same checks and write in one transaction.
export async function assignMembership(
  tenantId: string,
  userId: string,
  role: Role,
  options: { provision?: boolean; restore?: boolean; allowSuspended?: boolean } = {},
) {
  return db.transaction(async (tx) => {
    const tenant = await getTenantById(tenantId, tx);
    if (!tenant || (!options.allowSuspended && tenant.status !== "active")) return "Choose an active workspace.";
    const [user] = await tx
      .select({ email: users.email, disabled: users.disabled, designation: users.designation, department: users.department })
      .from(users)
      .where(eq(users.id, userId));
    if (!user || user.disabled) return "Account unavailable. Contact a platform admin.";
    const current = await getTenantMembership(tenantId, userId, tx);
    if (!current && !options.provision) return "Member not found.";
    if (current?.disabled && options.provision && !options.restore)
      return "Membership disabled. Confirm restoration to assign this role.";
    if (
      current?.role === "admin" &&
      role !== "admin" &&
      !current.disabled &&
      (await countActiveTenantAdmins(tenantId, tx)) <= 1
    )
      return "Cannot demote the last active admin of this workspace. Promote another member first.";
    if (role === "researcher" && current?.role !== "researcher") {
      const [group] = await tx
        .select({ id: researchGroups.id })
        .from(researchGroups)
        .where(and(eq(researchGroups.tenantId, tenantId), eq(researchGroups.supervisorId, userId)))
        .limit(1);
      if (group) return "Reassign the research groups this member supervises before demoting them to researcher.";
    }
    await clearPendingOffer(tx, tenantId, user.email);
    if (current) {
      await tx
        .update(tenantMemberships)
        .set({ role, pendingRoleInviteId: null, ...(options.restore && { disabled: false }) })
        .where(and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.userId, userId)));
    } else {
      await tx
        .insert(tenantMemberships)
        .values({ tenantId, userId, role, designation: user.designation, department: user.department });
    }
    await assignLegacyTierRoles(tenantId, userId, role, null, tx);
    return null;
  });
}
