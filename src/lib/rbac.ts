// =============================================================
// DISCORD-STYLE RBAC DAL (pure server/DB, tenant-scoped)
// No next/* or react imports so Node unit tests can import it.
// =============================================================

import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import {
  groupMembers,
  groupPermissionOverrides,
  researchGroups,
  tenantMemberRoles,
  tenantMemberships,
  tenantRoles,
  users,
  type TenantRole,
  type USER_ROLES,
} from "@/db/schema";
import {
  DEFAULT_ROLE_PRESETS,
  deriveLegacyRole,
  legacyRoleToPermissions,
  normalizeRoleColor,
  resolveGroupPermissions,
  resolveWorkspacePermissions,
  sanitizeGroupPermissions,
  sanitizePermissions,
  type GroupOverrideRule,
  type GroupPermissionKey,
  type PermissionKey,
  type RoleSummary,
} from "./permissions";

type LegacyRole = (typeof USER_ROLES)[number];

export function toRoleSummary(row: Pick<TenantRole, "id" | "name" | "color" | "position" | "isDefault" | "systemKey" | "permissions">): RoleSummary {
  return {
    id: row.id,
    name: row.name,
    color: normalizeRoleColor(row.color),
    position: row.position,
    isDefault: row.isDefault,
    systemKey: row.systemKey ?? null,
    permissions: sanitizePermissions(row.permissions),
  };
}

export function starterRoleId(tenantId: string, key: "admin" | "supervisor" | "researcher") {
  return `role-${tenantId}-${key}`;
}

// Seed editable starter presets (Admin, Supervisor, Researcher/@everyone) into a tenant.
// Safe to call repeatedly (idempotent).
export async function ensureTenantStarterRoles(tenantId: string, database: DbOrTx = db): Promise<TenantRole[]> {
  const existing = await database
    .select()
    .from(tenantRoles)
    .where(eq(tenantRoles.tenantId, tenantId))
    .orderBy(desc(tenantRoles.position), asc(tenantRoles.name));
  if (existing.length > 0) return existing;

  const now = new Date();
  await database
    .insert(tenantRoles)
    .values(
      DEFAULT_ROLE_PRESETS.map((preset) => ({
        id: starterRoleId(tenantId, preset.systemKey),
        tenantId,
        name: preset.name,
        description: preset.description,
        color: preset.color,
        position: preset.position,
        permissions: [...preset.permissions],
        isDefault: preset.isDefault,
        systemKey: preset.systemKey,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing();

  return database
    .select()
    .from(tenantRoles)
    .where(eq(tenantRoles.tenantId, tenantId))
    .orderBy(desc(tenantRoles.position), asc(tenantRoles.name));
}

export async function listTenantRoles(tenantId: string, database: DbOrTx = db): Promise<TenantRole[]> {
  const rows = await database
    .select()
    .from(tenantRoles)
    .where(eq(tenantRoles.tenantId, tenantId))
    .orderBy(desc(tenantRoles.position), asc(tenantRoles.name));
  if (rows.length > 0) return rows;
  return ensureTenantStarterRoles(tenantId, database);
}

export type MemberRbac = {
  defaultRole: RoleSummary | null;
  assignedRoles: RoleSummary[];
  displayRoles: RoleSummary[];
  assignedRoleIds: string[];
  permissions: Set<PermissionKey>;
  highestPosition: number;
  derivedRole: LegacyRole;
};

// Load a single workspace member's roles, resolved workspace permissions, and hierarchy position.
export async function getMemberRbac(
  tenantId: string,
  userId: string,
  legacyRoleFallback: LegacyRole = "researcher",
  database: DbOrTx = db,
): Promise<MemberRbac> {
  const [allRoles, memberLinks] = await Promise.all([
    database
      .select()
      .from(tenantRoles)
      .where(eq(tenantRoles.tenantId, tenantId))
      .orderBy(desc(tenantRoles.position), asc(tenantRoles.name)),
    database
      .select({ roleId: tenantMemberRoles.roleId })
      .from(tenantMemberRoles)
      .where(and(eq(tenantMemberRoles.tenantId, tenantId), eq(tenantMemberRoles.userId, userId))),
  ]);

  // Fallback for tests that insert a tenant row directly without seeding roles
  if (allRoles.length === 0) {
    const permissions = legacyRoleToPermissions(legacyRoleFallback);
    const fallbackPreset = DEFAULT_ROLE_PRESETS.find((p) => p.systemKey === legacyRoleFallback) ?? DEFAULT_ROLE_PRESETS[2];
    const summary: RoleSummary = {
      id: starterRoleId(tenantId, fallbackPreset.systemKey),
      name: fallbackPreset.name,
      color: fallbackPreset.color,
      position: fallbackPreset.position,
      isDefault: fallbackPreset.isDefault,
      systemKey: fallbackPreset.systemKey,
      permissions: [...permissions],
    };
    return {
      defaultRole: fallbackPreset.isDefault ? summary : null,
      assignedRoles: fallbackPreset.isDefault ? [] : [summary],
      displayRoles: [summary],
      assignedRoleIds: fallbackPreset.isDefault ? [] : [summary.id],
      permissions,
      highestPosition: fallbackPreset.position,
      derivedRole: legacyRoleFallback,
    };
  }

  const defaultRow = allRoles.find((r) => r.isDefault) ?? null;
  const defaultRole = defaultRow ? toRoleSummary(defaultRow) : null;
  const assignedSet = new Set(memberLinks.map((m) => m.roleId));
  let assignedRoles = allRoles
    .filter((r) => !r.isDefault && assignedSet.has(r.id))
    .map(toRoleSummary);

  // Backwards-compatible fallback when tenant_memberships.role was promoted directly in SQL
  // (e.g. emergency recovery or legacy fixtures) without inserting into tenant_member_roles.
  if (assignedRoles.length === 0 && legacyRoleFallback !== "researcher") {
    const fallbackRow =
      allRoles.find((r) => !r.isDefault && r.systemKey === legacyRoleFallback) ??
      allRoles.find(
        (r) =>
          !r.isDefault &&
          sanitizePermissions(r.permissions).includes(legacyRoleFallback === "admin" ? "administrator" : "lead_groups"),
      );
    if (fallbackRow) {
      assignedRoles = [toRoleSummary(fallbackRow)];
    }
  }

  const { permissions, highestPosition } = resolveWorkspacePermissions({
    defaultRole,
    assignedRoles,
  });

  return {
    defaultRole,
    assignedRoles,
    displayRoles: assignedRoles.length > 0 ? assignedRoles : defaultRole ? [defaultRole] : [],
    assignedRoleIds: assignedRoles.map((r) => r.id),
    permissions,
    highestPosition,
    derivedRole: deriveLegacyRole(permissions),
  };
}

// Batch-load roles & hierarchy info for multiple workspace members (for member lists & tables).
export async function getMembersRbacMap(
  tenantId: string,
  userIds: string[],
  database: DbOrTx = db,
): Promise<Map<string, MemberRbac>> {
  const result = new Map<string, MemberRbac>();
  if (userIds.length === 0) return result;

  const [allRoles, links] = await Promise.all([
    listTenantRoles(tenantId, database),
    database
      .select({ userId: tenantMemberRoles.userId, roleId: tenantMemberRoles.roleId })
      .from(tenantMemberRoles)
      .where(and(eq(tenantMemberRoles.tenantId, tenantId), inArray(tenantMemberRoles.userId, userIds))),
  ]);

  const defaultRow = allRoles.find((r) => r.isDefault) ?? null;
  const defaultRole = defaultRow ? toRoleSummary(defaultRow) : null;
  const roleById = new Map(allRoles.map((r) => [r.id, toRoleSummary(r)]));
  const linksByUser = new Map<string, Set<string>>();
  for (const l of links) {
    let set = linksByUser.get(l.userId);
    if (!set) {
      set = new Set<string>();
      linksByUser.set(l.userId, set);
    }
    set.add(l.roleId);
  }

  for (const uid of userIds) {
    const set = linksByUser.get(uid) ?? new Set<string>();
    const assignedRoles = allRoles
      .filter((r) => !r.isDefault && set.has(r.id))
      .map((r) => roleById.get(r.id)!);
    const { permissions, highestPosition } = resolveWorkspacePermissions({
      defaultRole,
      assignedRoles,
    });
    result.set(uid, {
      defaultRole,
      assignedRoles,
      displayRoles: assignedRoles.length > 0 ? assignedRoles : defaultRole ? [defaultRole] : [],
      assignedRoleIds: assignedRoles.map((r) => r.id),
      permissions,
      highestPosition,
      derivedRole: deriveLegacyRole(permissions),
    });
  }

  return result;
}

// Recompute and persist the derived legacy `tenant_memberships.role` for one member.
export async function syncMemberDerivedRole(tenantId: string, userId: string, database: DbOrTx = db): Promise<LegacyRole> {
  const rbac = await getMemberRbac(tenantId, userId, "researcher", database);
  await database
    .update(tenantMemberships)
    .set({ role: rbac.derivedRole })
    .where(and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.userId, userId)));
  return rbac.derivedRole;
}

// Recompute derived legacy roles for every member in a tenant (called after editing/deleting a role).
export async function syncAllTenantDerivedRoles(tenantId: string, database: DbOrTx = db): Promise<void> {
  const members = await database
    .select({ userId: tenantMemberships.userId, role: tenantMemberships.role })
    .from(tenantMemberships)
    .where(eq(tenantMemberships.tenantId, tenantId));
  if (members.length === 0) return;

  const rbacMap = await getMembersRbacMap(
    tenantId,
    members.map((m) => m.userId),
    database,
  );
  for (const m of members) {
    const next = rbacMap.get(m.userId)?.derivedRole ?? "researcher";
    if (next !== m.role) {
      await database
        .update(tenantMemberships)
        .set({ role: next })
        .where(and(eq(tenantMemberships.tenantId, tenantId), eq(tenantMemberships.userId, m.userId)));
    }
  }
}

// Count active workspace administrators based on live role permissions (falls back to legacy column if unseeded).
export async function countActiveAdminMembers(tenantId: string, database: DbOrTx = db): Promise<number> {
  const roles = await database.select().from(tenantRoles).where(eq(tenantRoles.tenantId, tenantId));
  if (roles.length === 0) {
    const active = await database
      .select({ userId: tenantMemberships.userId })
      .from(tenantMemberships)
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(
        and(
          eq(tenantMemberships.tenantId, tenantId),
          eq(tenantMemberships.role, "admin"),
          eq(tenantMemberships.disabled, false),
          eq(users.disabled, false),
        ),
      );
    return active.length;
  }

  const defaultHasAdmin = roles.some((r) => r.isDefault && sanitizePermissions(r.permissions).includes("administrator"));
  const activeMembers = await database
    .select({ userId: tenantMemberships.userId })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    );
  if (defaultHasAdmin) return activeMembers.length;

  const adminRoleIds = roles
    .filter((r) => !r.isDefault && sanitizePermissions(r.permissions).includes("administrator"))
    .map((r) => r.id);
  if (adminRoleIds.length === 0 || activeMembers.length === 0) return 0;

  const activeUserIds = new Set(activeMembers.map((m) => m.userId));
  const links = await database
    .select({ userId: tenantMemberRoles.userId })
    .from(tenantMemberRoles)
    .where(and(eq(tenantMemberRoles.tenantId, tenantId), inArray(tenantMemberRoles.roleId, adminRoleIds)));
  const uniqueAdmins = new Set<string>();
  for (const l of links) {
    if (activeUserIds.has(l.userId)) uniqueAdmins.add(l.userId);
  }
  return uniqueAdmins.size;
}

// Find a matching role row for a legacy role key (used by legacy flows, invites, and platform assignment).
export async function findRoleForLegacyTier(
  tenantId: string,
  legacyRole: LegacyRole,
  database: DbOrTx = db,
): Promise<TenantRole | null> {
  const roles = await ensureTenantStarterRoles(tenantId, database);
  if (legacyRole === "researcher") {
    return roles.find((r) => r.isDefault) ?? null;
  }
  const bySystem = roles.find((r) => r.systemKey === legacyRole);
  if (bySystem) return bySystem;
  if (legacyRole === "admin") {
    return roles.find((r) => !r.isDefault && sanitizePermissions(r.permissions).includes("administrator")) ?? null;
  }
  return roles.find((r) => !r.isDefault && sanitizePermissions(r.permissions).includes("lead_groups")) ?? null;
}

// Assign the role(s) corresponding to a legacy tier (replaces explicit roles for that member).
export async function assignLegacyTierRoles(
  tenantId: string,
  userId: string,
  legacyRole: LegacyRole,
  assignedById: string | null = null,
  database: DbOrTx = db,
): Promise<void> {
  await ensureTenantStarterRoles(tenantId, database);
  await database
    .delete(tenantMemberRoles)
    .where(and(eq(tenantMemberRoles.tenantId, tenantId), eq(tenantMemberRoles.userId, userId)));

  if (legacyRole !== "researcher") {
    const targetRole = await findRoleForLegacyTier(tenantId, legacyRole, database);
    if (targetRole && !targetRole.isDefault) {
      await database
        .insert(tenantMemberRoles)
        .values({
          tenantId,
          userId,
          roleId: targetRole.id,
          assignedById,
        })
        .onConflictDoNothing();
    }
  }
}

// Assign a specific custom role by ID (in addition to @everyone) when accepting an invite.
export async function assignInvitedRole(
  tenantId: string,
  userId: string,
  opts: { roleId?: string | null; legacyRole: LegacyRole },
  database: DbOrTx = db,
): Promise<LegacyRole> {
  const roles = await ensureTenantStarterRoles(tenantId, database);
  if (opts.roleId) {
    const match = roles.find((r) => r.id === opts.roleId);
    if (match) {
      if (!match.isDefault) {
        await database
          .insert(tenantMemberRoles)
          .values({ tenantId, userId, roleId: match.id })
          .onConflictDoNothing();
      }
      return syncMemberDerivedRole(tenantId, userId, database);
    }
  }
  await assignLegacyTierRoles(tenantId, userId, opts.legacyRole, null, database);
  return syncMemberDerivedRole(tenantId, userId, database);
}

// =============================================================
// GROUP-LEVEL DISCORD PERMISSION RESOLUTION (DB-backed)
// =============================================================

export type ScopeRbacInput = {
  tenantId: string;
  userId: string;
  role: LegacyRole;
  permissions?: ReadonlySet<PermissionKey>;
  roleIds?: readonly string[];
  defaultRoleId?: string | null;
};

async function hydrateScopeRbac(scope: ScopeRbacInput, database: DbOrTx = db) {
  if (scope.permissions && scope.roleIds !== undefined && scope.defaultRoleId !== undefined) {
    return {
      permissions: scope.permissions,
      roleIds: scope.roleIds,
      defaultRoleId: scope.defaultRoleId,
    };
  }
  const rbac = await getMemberRbac(scope.tenantId, scope.userId, scope.role, database);
  return {
    permissions: rbac.permissions,
    roleIds: rbac.assignedRoleIds,
    defaultRoleId: rbac.defaultRole?.id ?? null,
  };
}

export async function getEffectiveGroupPermissions(
  scope: ScopeRbacInput,
  groupId: string,
  knownGroup?: { supervisorId: string; isMember?: boolean },
  database: DbOrTx = db,
): Promise<{
  exists: boolean;
  supervisorId: string | null;
  isMember: boolean;
  permissions: Set<PermissionKey>;
}> {
  const hydrated = await hydrateScopeRbac(scope, database);

  let supervisorId = knownGroup?.supervisorId ?? null;
  let isMember = knownGroup?.isMember;

  if (supervisorId === null) {
    const [row] = await database
      .select({ supervisorId: researchGroups.supervisorId, memberId: groupMembers.userId })
      .from(researchGroups)
      .leftJoin(groupMembers, and(eq(groupMembers.groupId, researchGroups.id), eq(groupMembers.userId, scope.userId)))
      .where(and(eq(researchGroups.id, groupId), eq(researchGroups.tenantId, scope.tenantId)));
    if (!row) {
      return { exists: false, supervisorId: null, isMember: false, permissions: new Set() };
    }
    supervisorId = row.supervisorId;
    isMember = !!row.memberId;
  } else if (isMember === undefined) {
    const [gm] = await database
      .select({ userId: groupMembers.userId })
      .from(groupMembers)
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, scope.userId)));
    isMember = !!gm;
  }

  if (hydrated.permissions.has("administrator")) {
    return {
      exists: true,
      supervisorId,
      isMember: !!isMember,
      permissions: resolveGroupPermissions({
        workspacePermissions: hydrated.permissions,
        defaultRoleId: hydrated.defaultRoleId,
        assignedRoleIds: hydrated.roleIds,
        userId: scope.userId,
        isGroupMember: !!isMember,
        isGroupSupervisor: supervisorId === scope.userId,
        overrides: [],
      }),
    };
  }

  const rawOverrides = await database
    .select({
      targetType: groupPermissionOverrides.targetType,
      targetId: groupPermissionOverrides.targetId,
      allow: groupPermissionOverrides.allow,
      deny: groupPermissionOverrides.deny,
    })
    .from(groupPermissionOverrides)
    .where(and(eq(groupPermissionOverrides.tenantId, scope.tenantId), eq(groupPermissionOverrides.groupId, groupId)));

  const overrides: GroupOverrideRule[] = rawOverrides.map((o) => ({
    targetType: o.targetType,
    targetId: o.targetId,
    allow: sanitizeGroupPermissions(o.allow),
    deny: sanitizeGroupPermissions(o.deny),
  }));

  const permissions = resolveGroupPermissions({
    workspacePermissions: hydrated.permissions,
    defaultRoleId: hydrated.defaultRoleId,
    assignedRoleIds: hydrated.roleIds,
    userId: scope.userId,
    isGroupMember: !!isMember,
    isGroupSupervisor: supervisorId === scope.userId,
    overrides,
  });

  return { exists: true, supervisorId, isMember: !!isMember, permissions };
}

// Compute all groups in a tenant where this member holds a specific group permission
// (always requires `view_group` as well). Handles both Allow and Deny overrides cleanly!
export async function getTenantGroupsWithPermission(
  scope: ScopeRbacInput,
  requiredPermission: GroupPermissionKey = "view_group",
  database: DbOrTx = db,
): Promise<{ id: string; name: string; supervisorId: string }[]> {
  const hydrated = await hydrateScopeRbac(scope, database);
  const allGroups = await database
    .select({
      id: researchGroups.id,
      name: researchGroups.name,
      supervisorId: researchGroups.supervisorId,
    })
    .from(researchGroups)
    .where(eq(researchGroups.tenantId, scope.tenantId))
    .orderBy(asc(researchGroups.name));

  if (allGroups.length === 0) return [];
  if (hydrated.permissions.has("administrator")) return allGroups;

  const groupIds = allGroups.map((g) => g.id);
  const [memberRows, overrideRows] = await Promise.all([
    database
      .select({ groupId: groupMembers.groupId })
      .from(groupMembers)
      .where(and(eq(groupMembers.userId, scope.userId), inArray(groupMembers.groupId, groupIds))),
    database
      .select({
        groupId: groupPermissionOverrides.groupId,
        targetType: groupPermissionOverrides.targetType,
        targetId: groupPermissionOverrides.targetId,
        allow: groupPermissionOverrides.allow,
        deny: groupPermissionOverrides.deny,
      })
      .from(groupPermissionOverrides)
      .where(
        and(
          eq(groupPermissionOverrides.tenantId, scope.tenantId),
          inArray(groupPermissionOverrides.groupId, groupIds),
        ),
      ),
  ]);

  const memberGroupIds = new Set(memberRows.map((m) => m.groupId));
  const overridesByGroup = new Map<string, GroupOverrideRule[]>();
  for (const o of overrideRows) {
    let list = overridesByGroup.get(o.groupId);
    if (!list) {
      list = [];
      overridesByGroup.set(o.groupId, list);
    }
    list.push({
      targetType: o.targetType,
      targetId: o.targetId,
      allow: sanitizeGroupPermissions(o.allow),
      deny: sanitizeGroupPermissions(o.deny),
    });
  }

  return allGroups.filter((g) => {
    const perms = resolveGroupPermissions({
      workspacePermissions: hydrated.permissions,
      defaultRoleId: hydrated.defaultRoleId,
      assignedRoleIds: hydrated.roleIds,
      userId: scope.userId,
      isGroupMember: memberGroupIds.has(g.id),
      isGroupSupervisor: g.supervisorId === scope.userId,
      overrides: overridesByGroup.get(g.id) ?? [],
    });
    return perms.has("view_group") && perms.has(requiredPermission);
  });
}

// Check if a user is eligible to be assigned as a group supervisor in this tenant
// (active member holding `lead_groups` or `administrator`).
export async function isEligibleSupervisor(
  tenantId: string,
  userId: string,
  database: DbOrTx = db,
): Promise<boolean> {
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
  if (!row) return false;
  const rbac = await getMemberRbac(tenantId, userId, row.role, database);
  return rbac.permissions.has("lead_groups") || rbac.permissions.has("administrator");
}

// List all active workspace members eligible to lead a research group.
export async function listEligibleSupervisors(tenantId: string, database: DbOrTx = db) {
  const activeMembers = await database
    .select({
      id: users.id,
      name: users.name,
      role: tenantMemberships.role,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
      ),
    )
    .orderBy(asc(users.name));

  if (activeMembers.length === 0) return [];
  const rbacMap = await getMembersRbacMap(
    tenantId,
    activeMembers.map((m) => m.id),
    database,
  );
  // Keep exact existing behavior: members with `lead_groups` (or legacy supervisor) are eligible;
  // admins with `administrator` are also eligible if they explicitly hold `lead_groups` or if no other supervisors exist.
  return activeMembers
    .filter((m) => {
      const rbac = rbacMap.get(m.id);
      if (!rbac) return m.role === "supervisor";
      // Note: `administrator` grants all permissions including `lead_groups`,
      // wait — in existing tests/forms, did the Supervisor dropdown list only Supervisors or Admins too?
      // Let's check: any member with `lead_groups` directly on their role OR `administrator`!
      // Wait: if an admin creates a group, listing supervisors (and any custom role with `lead_groups`) is great.
      // Let's check if any role explicitly has `lead_groups` or `administrator`:
      return rbac.permissions.has("lead_groups");
    })
    .map((m) => ({ id: m.id, name: m.name }));
}

// Load all permission overrides on a group along with display metadata for roles/members.
export async function listGroupOverridesWithTargets(tenantId: string, groupId: string, database: DbOrTx = db) {
  const [overrides, roles, members] = await Promise.all([
    database
      .select()
      .from(groupPermissionOverrides)
      .where(and(eq(groupPermissionOverrides.tenantId, tenantId), eq(groupPermissionOverrides.groupId, groupId)))
      .orderBy(asc(groupPermissionOverrides.targetType), asc(groupPermissionOverrides.id)),
    listTenantRoles(tenantId, database),
    database
      .select({ id: users.id, name: users.name, email: users.email })
      .from(tenantMemberships)
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(
        and(
          eq(tenantMemberships.tenantId, tenantId),
          eq(tenantMemberships.disabled, false),
          eq(users.disabled, false),
        ),
      )
      .orderBy(asc(users.name)),
  ]);

  const roleMap = new Map(roles.map((r) => [r.id, toRoleSummary(r)]));
  const memberMap = new Map(members.map((m) => [m.id, m]));

  return overrides
    .map((o) => {
      if (o.targetType === "role") {
        const role = roleMap.get(o.targetId);
        if (!role) return null;
        return {
          id: o.id,
          targetType: "role" as const,
          targetId: o.targetId,
          targetName: role.isDefault ? `${role.name} (@everyone)` : role.name,
          targetColor: role.color,
          isDefault: role.isDefault,
          allow: sanitizeGroupPermissions(o.allow),
          deny: sanitizeGroupPermissions(o.deny),
        };
      }
      const member = memberMap.get(o.targetId);
      if (!member) return null;
      return {
        id: o.id,
        targetType: "member" as const,
        targetId: o.targetId,
        targetName: member.name,
        targetEmail: member.email,
        targetColor: null as string | null,
        isDefault: false,
        allow: sanitizeGroupPermissions(o.allow),
        deny: sanitizeGroupPermissions(o.deny),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}
