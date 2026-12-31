"use server";

import { revalidatePath } from "next/cache";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  groupPermissionOverrides,
  researchGroups,
  tenantMemberRoles,
  tenantMemberships,
  tenantRoles,
  users,
} from "@/db/schema";
import type { FormState } from "@/lib/form-state";
import {
  HEX_COLOR_REGEX,
  canGrantPermissions,
  canManageRolePosition,
  canManageTargetMember,
  normalizeRoleColor,
  sanitizePermissions,
  type PermissionKey,
} from "@/lib/permissions";
import {
  getMemberRbac,
  listTenantRoles,
  syncAllTenantDerivedRoles,
  syncMemberDerivedRole,
} from "@/lib/rbac";
import { logSecurityEvent } from "@/lib/security-log";
import { requireTenantPermission } from "@/lib/tenant";

const RoleNameSchema = z
  .string()
  .trim()
  .min(2, "Role name must be at least 2 characters")
  .max(50, "Keep role name under 50 characters");

const RoleDescriptionSchema = z.string().trim().max(200, "Keep description under 200 characters");

const RoleColorSchema = z
  .string()
  .trim()
  .refine((v) => HEX_COLOR_REGEX.test(v), "Choose a valid hex colour (e.g. #6366f1)");

function readPermissions(formData: FormData): PermissionKey[] {
  return sanitizePermissions(formData.getAll("permissions").map(String));
}

function refreshRoles(basePath: string) {
  revalidatePath(`${basePath}/admin/roles`);
  revalidatePath(`${basePath}/admin/users`);
  revalidatePath(basePath, "layout");
}

// Count how many active workspace members would still have `administrator`
// if a specific role were removed or stripped of `administrator`.
async function countActiveAdminsWithoutRole(tenantId: string, excludedRoleId: string): Promise<number> {
  const [roles, activeMembers] = await Promise.all([
    db.select().from(tenantRoles).where(eq(tenantRoles.tenantId, tenantId)),
    db
      .select({ userId: tenantMemberships.userId })
      .from(tenantMemberships)
      .innerJoin(users, eq(tenantMemberships.userId, users.id))
      .where(
        and(
          eq(tenantMemberships.tenantId, tenantId),
          eq(tenantMemberships.disabled, false),
          eq(users.disabled, false),
        ),
      ),
  ]);
  const otherAdminRoleIds = roles
    .filter(
      (r) =>
        r.id !== excludedRoleId &&
        !r.isDefault &&
        sanitizePermissions(r.permissions).includes("administrator"),
    )
    .map((r) => r.id);
  if (otherAdminRoleIds.length === 0 || activeMembers.length === 0) return 0;

  const activeSet = new Set(activeMembers.map((m) => m.userId));
  const links = await db
    .select({ userId: tenantMemberRoles.userId })
    .from(tenantMemberRoles)
    .where(and(eq(tenantMemberRoles.tenantId, tenantId), inArray(tenantMemberRoles.roleId, otherAdminRoleIds)));
  const remaining = new Set<string>();
  for (const l of links) {
    if (activeSet.has(l.userId)) remaining.add(l.userId);
  }
  return remaining.size;
}

export async function createRole(_prev: FormState, formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_roles");
  const isAdmin = ctx.membership.permissions.has("administrator");

  const values = {
    name: String(formData.get("name") ?? ""),
    description: String(formData.get("description") ?? ""),
    color: String(formData.get("color") ?? "#6366f1"),
  };

  const parsed = z
    .object({
      name: RoleNameSchema,
      description: RoleDescriptionSchema,
      color: RoleColorSchema,
    })
    .safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }

  const permissions = readPermissions(formData);
  if (!canGrantPermissions(ctx.membership.permissions, permissions)) {
    return { message: "You can only grant permissions that your own roles already have.", values };
  }

  const existing = await listTenantRoles(ctx.tenant.id);
  if (existing.some((r) => r.name.toLowerCase() === parsed.data.name.toLowerCase())) {
    return { errors: { name: ["A role with that name already exists in this workspace"] }, values };
  }

  // Place new custom role below the actor's highest role (and above @everyone at 0)
  const ceiling = isAdmin ? Math.max(ctx.membership.highestPosition, 100) : ctx.membership.highestPosition;
  if (!isAdmin && ceiling <= 1) {
    return { message: "Your highest role position is too low to create a new role below it.", values };
  }

  const nonDefaultBelow = existing.filter((r) => !r.isDefault && r.position < ceiling);
  const highestBelow = nonDefaultBelow.reduce((m, r) => Math.max(m, r.position), 0);
  const nextPosition =
    highestBelow + 1 < ceiling
      ? Math.min(ceiling - 1, highestBelow + 5)
      : Math.max(1, ceiling - 1);

  const [created] = await db
    .insert(tenantRoles)
    .values({
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      description: parsed.data.description || null,
      color: normalizeRoleColor(parsed.data.color),
      position: nextPosition,
      permissions,
      isDefault: false,
      systemKey: null,
    })
    .returning();

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "role_created",
    userId: ctx.user.id,
    email: ctx.user.email,
    detail: `Created role "${created.name}" (${permissions.length} permission${permissions.length === 1 ? "" : "s"})`,
  });

  refreshRoles(ctx.basePath);
  return { success: `Created role "${created.name}"`, values: { roleId: created.id } };
}

export async function updateRole(_prev: FormState, formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_roles");
  const isAdmin = ctx.membership.permissions.has("administrator");
  const roleId = String(formData.get("roleId") ?? "");

  const [role] = await db
    .select()
    .from(tenantRoles)
    .where(and(eq(tenantRoles.id, roleId), eq(tenantRoles.tenantId, ctx.tenant.id)));
  if (!role) return { message: "Role not found." };

  if (
    !canManageRolePosition({
      isAdmin,
      highestPosition: ctx.membership.highestPosition,
      targetPosition: role.position,
      isTargetDefault: role.isDefault,
    })
  ) {
    return { message: "You cannot edit a role at or above your highest role in the hierarchy." };
  }

  const values = {
    name: String(formData.get("name") ?? role.name),
    description: String(formData.get("description") ?? ""),
    color: String(formData.get("color") ?? role.color),
  };

  const parsed = z
    .object({
      name: RoleNameSchema,
      description: RoleDescriptionSchema,
      color: RoleColorSchema,
    })
    .safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }

  const permissions = readPermissions(formData);

  if (role.isDefault && permissions.includes("administrator")) {
    return { message: "Administrator cannot be granted to the default @everyone role.", values };
  }

  const previousPerms = new Set(sanitizePermissions(role.permissions));
  const addedPerms = permissions.filter((p) => !previousPerms.has(p));
  if (!canGrantPermissions(ctx.membership.permissions, addedPerms)) {
    return { message: "You can only grant permissions that your own roles already have.", values };
  }

  // Last-admin safeguard: cannot strip `administrator` if it leaves 0 active workspace admins
  if (previousPerms.has("administrator") && !permissions.includes("administrator")) {
    const remainingAdmins = await countActiveAdminsWithoutRole(ctx.tenant.id, role.id);
    if (remainingAdmins <= 0) {
      return {
        message: "Cannot remove Administrator from this role because no other active workspace administrators remain.",
        values,
      };
    }
  }

  // Check name uniqueness in this tenant
  const siblings = await db
    .select({ id: tenantRoles.id, name: tenantRoles.name })
    .from(tenantRoles)
    .where(and(eq(tenantRoles.tenantId, ctx.tenant.id), ne(tenantRoles.id, role.id)));
  if (siblings.some((r) => r.name.toLowerCase() === parsed.data.name.toLowerCase())) {
    return { errors: { name: ["Another role already uses that name"] }, values };
  }

  await db
    .update(tenantRoles)
    .set({
      name: parsed.data.name,
      description: parsed.data.description || null,
      color: normalizeRoleColor(parsed.data.color),
      permissions,
    })
    .where(and(eq(tenantRoles.id, role.id), eq(tenantRoles.tenantId, ctx.tenant.id)));

  await syncAllTenantDerivedRoles(ctx.tenant.id);

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "role_updated",
    userId: ctx.user.id,
    email: ctx.user.email,
    detail: `Updated role "${parsed.data.name}" (${permissions.length} permission${permissions.length === 1 ? "" : "s"})`,
  });

  refreshRoles(ctx.basePath);
  return { success: `Saved changes to "${parsed.data.name}"` };
}

export async function moveRolePosition(formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_roles");
  const isAdmin = ctx.membership.permissions.has("administrator");
  const roleId = String(formData.get("roleId") ?? "");
  const direction = String(formData.get("direction") ?? "");
  if (direction !== "up" && direction !== "down") return { message: "Invalid direction." };

  const allRoles = await db
    .select()
    .from(tenantRoles)
    .where(eq(tenantRoles.tenantId, ctx.tenant.id))
    .orderBy(desc(tenantRoles.position), asc(tenantRoles.name));

  const nonDefault = allRoles.filter((r) => !r.isDefault);
  const idx = nonDefault.findIndex((r) => r.id === roleId);
  if (idx === -1) return { message: "Role not found or cannot be reordered." };

  const neighborIdx = direction === "up" ? idx - 1 : idx + 1;
  if (neighborIdx < 0 || neighborIdx >= nonDefault.length) {
    return { success: "Role is already at that edge of the hierarchy." };
  }

  const target = nonDefault[idx];
  const neighbor = nonDefault[neighborIdx];

  if (
    !canManageRolePosition({
      isAdmin,
      highestPosition: ctx.membership.highestPosition,
      targetPosition: target.position,
    }) ||
    !canManageRolePosition({
      isAdmin,
      highestPosition: ctx.membership.highestPosition,
      targetPosition: neighbor.position,
    })
  ) {
    return { message: "You can only reorder roles positioned below your highest role." };
  }

  // Reassign clean strictly-ordered positions across nonDefault roles after swapping idx and neighborIdx
  const reordered = [...nonDefault];
  reordered[idx] = neighbor;
  reordered[neighborIdx] = target;

  // Preserve monotonic positions from top (highest) to bottom (at least 1, above @everyone at 0)
  const sortedPositions = nonDefault
    .map((r) => r.position)
    .sort((a, b) => b - a);
  // Ensure strictly descending unique positive integers if any duplicates existed
  const normalizedPositions: number[] = [];
  for (let i = 0; i < sortedPositions.length; i++) {
    const base = Math.max(sortedPositions.length - i, sortedPositions[i]);
    if (i === 0) {
      normalizedPositions.push(base);
    } else {
      normalizedPositions.push(Math.min(base, normalizedPositions[i - 1] - 1));
    }
  }
  // If minimum dropped <= 0, shift all up so lowest non-default is >= 1
  const minPos = normalizedPositions[normalizedPositions.length - 1] ?? 1;
  const shift = minPos < 1 ? 1 - minPos : 0;

  await db.transaction(async (tx) => {
    for (let i = 0; i < reordered.length; i++) {
      const nextPos = normalizedPositions[i] + shift;
      if (reordered[i].position !== nextPos) {
        await tx
          .update(tenantRoles)
          .set({ position: nextPos })
          .where(and(eq(tenantRoles.id, reordered[i].id), eq(tenantRoles.tenantId, ctx.tenant.id)));
      }
    }
  });

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "role_updated",
    userId: ctx.user.id,
    email: ctx.user.email,
    detail: `Moved role "${target.name}" ${direction} in hierarchy`,
  });

  refreshRoles(ctx.basePath);
  return { success: `Moved "${target.name}" ${direction}` };
}

export async function deleteRole(formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_roles");
  const isAdmin = ctx.membership.permissions.has("administrator");
  const roleId = String(formData.get("roleId") ?? "");

  const [role] = await db
    .select()
    .from(tenantRoles)
    .where(and(eq(tenantRoles.id, roleId), eq(tenantRoles.tenantId, ctx.tenant.id)));
  if (!role) return { message: "Role not found." };
  if (role.isDefault) return { message: "The default @everyone role cannot be deleted." };

  if (
    !canManageRolePosition({
      isAdmin,
      highestPosition: ctx.membership.highestPosition,
      targetPosition: role.position,
    })
  ) {
    return { message: "You cannot delete a role at or above your highest role." };
  }

  if (sanitizePermissions(role.permissions).includes("administrator")) {
    const remainingAdmins = await countActiveAdminsWithoutRole(ctx.tenant.id, role.id);
    if (remainingAdmins <= 0) {
      return { message: "Cannot delete this role because it holds the last active workspace administrator." };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(groupPermissionOverrides)
      .where(
        and(
          eq(groupPermissionOverrides.tenantId, ctx.tenant.id),
          eq(groupPermissionOverrides.targetType, "role"),
          eq(groupPermissionOverrides.targetId, role.id),
        ),
      );
    await tx
      .delete(tenantRoles)
      .where(and(eq(tenantRoles.id, role.id), eq(tenantRoles.tenantId, ctx.tenant.id)));
    await syncAllTenantDerivedRoles(ctx.tenant.id, tx);
  });

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "role_deleted",
    userId: ctx.user.id,
    email: ctx.user.email,
    detail: `Deleted role "${role.name}"`,
  });

  refreshRoles(ctx.basePath);
  return { success: `Deleted role "${role.name}"` };
}

export async function toggleRoleMember(formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_roles");
  const isAdmin = ctx.membership.permissions.has("administrator");
  const roleId = String(formData.get("roleId") ?? "");
  const userId = String(formData.get("userId") ?? "");
  const assign = formData.get("assign") === "true";

  const [role] = await db
    .select()
    .from(tenantRoles)
    .where(and(eq(tenantRoles.id, roleId), eq(tenantRoles.tenantId, ctx.tenant.id)));
  if (!role || role.isDefault) return { message: "That role cannot be manually assigned." };

  if (
    !canManageRolePosition({
      isAdmin,
      highestPosition: ctx.membership.highestPosition,
      targetPosition: role.position,
    })
  ) {
    return { message: "You cannot assign or remove a role at or above your highest role." };
  }

  const [member] = await db
    .select({
      userId: tenantMemberships.userId,
      role: tenantMemberships.role,
      disabled: tenantMemberships.disabled,
      name: users.name,
      email: users.email,
      accountDisabled: users.disabled,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, userId)));
  if (!member) return { message: "Member not found in this workspace." };

  const targetRbac = await getMemberRbac(ctx.tenant.id, member.userId, member.role);
  if (
    member.userId !== ctx.user.id &&
    !canManageTargetMember({
      isAdmin,
      highestPosition: ctx.membership.highestPosition,
      targetHighestPosition: targetRbac.highestPosition,
      targetIsAdmin: targetRbac.permissions.has("administrator"),
    })
  ) {
    return { message: "You cannot modify roles for a member at or above your highest role." };
  }

  if (!assign) {
    // Check if removing this role removes admin from the last active workspace admin
    const rolePerms = sanitizePermissions(role.permissions);
    if (rolePerms.includes("administrator") && !member.disabled && !member.accountDisabled) {
      const remainingOtherRoles = targetRbac.assignedRoles.filter((r) => r.id !== role.id);
      const stillAdmin = remainingOtherRoles.some((r) => r.permissions.includes("administrator"));
      if (!stillAdmin) {
        const allRoles = await listTenantRoles(ctx.tenant.id);
        const adminRoleIds = allRoles
          .filter((r) => !r.isDefault && sanitizePermissions(r.permissions).includes("administrator"))
          .map((r) => r.id);
        const activeMembers = await db
          .select({ userId: tenantMemberships.userId })
          .from(tenantMemberships)
          .innerJoin(users, eq(tenantMemberships.userId, users.id))
          .where(
            and(
              eq(tenantMemberships.tenantId, ctx.tenant.id),
              eq(tenantMemberships.disabled, false),
              eq(users.disabled, false),
            ),
          );
        const activeSet = new Set(activeMembers.map((m) => m.userId));
        const otherLinks = adminRoleIds.length
          ? await db
              .select({ userId: tenantMemberRoles.userId })
              .from(tenantMemberRoles)
              .where(
                and(
                  eq(tenantMemberRoles.tenantId, ctx.tenant.id),
                  inArray(tenantMemberRoles.roleId, adminRoleIds),
                  ne(tenantMemberRoles.userId, member.userId),
                ),
              )
          : [];
        const otherActiveAdmins = new Set(otherLinks.map((l) => l.userId).filter((id) => activeSet.has(id)));
        if (otherActiveAdmins.size === 0) {
          return { message: "Cannot remove the last active administrator of this workspace." };
        }
      }
    }

    // Check supervised groups if losing lead_groups / administrator
    const remainingPerms = new Set<PermissionKey>();
    for (const p of targetRbac.defaultRole?.permissions ?? []) remainingPerms.add(p);
    for (const r of targetRbac.assignedRoles) {
      if (r.id === role.id) continue;
      for (const p of r.permissions) remainingPerms.add(p);
    }
    if (!remainingPerms.has("administrator") && !remainingPerms.has("lead_groups")) {
      const [supervised] = await db
        .select({ id: researchGroups.id })
        .from(researchGroups)
        .where(and(eq(researchGroups.tenantId, ctx.tenant.id), eq(researchGroups.supervisorId, member.userId)))
        .limit(1);
      if (supervised) {
        return { message: "Reassign the research groups this member supervises before removing their leadership role." };
      }
    }
  }

  await db.transaction(async (tx) => {
    if (assign) {
      await tx
        .insert(tenantMemberRoles)
        .values({
          tenantId: ctx.tenant.id,
          userId: member.userId,
          roleId: role.id,
          assignedById: ctx.user.id,
        })
        .onConflictDoNothing();
    } else {
      await tx
        .delete(tenantMemberRoles)
        .where(
          and(
            eq(tenantMemberRoles.tenantId, ctx.tenant.id),
            eq(tenantMemberRoles.userId, member.userId),
            eq(tenantMemberRoles.roleId, role.id),
          ),
        );
    }
    await syncMemberDerivedRole(ctx.tenant.id, member.userId, tx);
  });

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "member_roles_updated",
    userId: ctx.user.id,
    email: member.email,
    detail: assign ? `Assigned role "${role.name}" to ${member.name}` : `Removed role "${role.name}" from ${member.name}`,
  });

  refreshRoles(ctx.basePath);
  return {
    success: assign ? `Added ${member.name} to ${role.name}` : `Removed ${member.name} from ${role.name}`,
  };
}
