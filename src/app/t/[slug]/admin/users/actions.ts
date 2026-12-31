// TENANT ADMIN → MEMBERS actions.
// STRICT BOUNDARY: workspace members managers only manage membership, roles, and
// per-tenant disabling inside THEIR workspace. They cannot reset global
// passwords, strip global 2FA, force-verify emails, or ban users globally.
"use server";

import { revalidatePath } from "next/cache";
import { and, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "@/db";
import {
  groupMembers,
  groupPermissionOverrides,
  projects,
  researchGroups,
  tenantInvites,
  tenantMemberRoles,
  tenantMemberships,
  users,
  USER_ROLES,
} from "@/db/schema";
import { sendTenantInviteEmail } from "@/lib/account-emails";
import { emailMode } from "@/lib/config";
import type { FormState } from "@/lib/form-state";
import {
  canGrantPermissions,
  canManageRolePosition,
  canManageTargetMember,
  deriveLegacyRole,
  resolveWorkspacePermissions,
  sanitizePermissions,
  type PermissionKey,
} from "@/lib/permissions";
import { removeFromProjects } from "@/lib/projects";
import { rateLimit } from "@/lib/rate-limit";
import {
  countActiveAdminMembers,
  findRoleForLegacyTier,
  getMemberRbac,
  listTenantRoles,
  syncMemberDerivedRole,
  toRoleSummary,
} from "@/lib/rbac";
import { logSecurityEvent } from "@/lib/security-log";
import {
  assignMembership,
  clearPendingOffer,
  countActiveTenantAdmins,
  requireTenantPermission,
  type TenantContext,
} from "@/lib/tenant";

const UserIdSchema = z.string().min(1).max(100);
const EmailSchema = z.email("Enter a valid email address").max(254).trim().toLowerCase();

type LegacyRole = (typeof USER_ROLES)[number];

async function resolveInviteRoleChoice(
  ctx: TenantContext,
  rawRole: string,
): Promise<{ ok: true; roleId: string | null; legacyRole: LegacyRole; roleName: string } | { ok: false; error: string }> {
  const allRoles = await listTenantRoles(ctx.tenant.id);
  const actorPerms = ctx.membership.permissions ?? new Set<PermissionKey>();
  const actorIsAdmin = actorPerms.has("administrator");
  const actorHighest = ctx.membership.highestPosition ?? 0;

  if (rawRole.startsWith("role:")) {
    const roleId = rawRole.slice(5);
    const match = allRoles.find((r) => r.id === roleId);
    if (!match) return { ok: false, error: "Choose a valid role" };
    const perms = sanitizePermissions(match.permissions);
    if (!match.isDefault) {
      if (
        !canManageRolePosition({
          isAdmin: actorIsAdmin,
          highestPosition: actorHighest,
          targetPosition: match.position,
        }) ||
        !canGrantPermissions(actorPerms, perms)
      ) {
        return { ok: false, error: "You can only invite people into roles below your highest role." };
      }
    }
    return {
      ok: true,
      roleId: match.id,
      legacyRole: deriveLegacyRole(new Set(perms)),
      roleName: match.name,
    };
  }

  const parsedLegacy = z.enum(USER_ROLES).safeParse(rawRole);
  if (!parsedLegacy.success) return { ok: false, error: "Choose a role" };
  const legacyRole = parsedLegacy.data;
  const match = await findRoleForLegacyTier(ctx.tenant.id, legacyRole);

  if (legacyRole !== "researcher") {
    if (match && !match.isDefault) {
      const perms = sanitizePermissions(match.permissions);
      if (
        !canManageRolePosition({
          isAdmin: actorIsAdmin,
          highestPosition: actorHighest,
          targetPosition: match.position,
        }) ||
        !canGrantPermissions(actorPerms, perms)
      ) {
        return { ok: false, error: "You can only invite people into roles below your highest role." };
      }
    } else if (!actorIsAdmin) {
      return { ok: false, error: "You can only invite people into roles below your highest role." };
    }
  }

  return {
    ok: true,
    roleId: match?.id ?? null,
    legacyRole,
    roleName: match?.name ?? legacyRole,
  };
}

async function loadTenantMemberTarget(
  formData: FormData,
  requiredPermission: PermissionKey = "manage_members",
  opts: { allowSelf?: boolean } = {},
) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, requiredPermission);
  const userId = UserIdSchema.safeParse(formData.get("userId"));
  if (!userId.success) return null;
  const isSelf = userId.data === ctx.user.id;
  if (isSelf && !opts.allowSelf) return null;

  const [target] = await db
    .select({
      userId: tenantMemberships.userId,
      role: tenantMemberships.role,
      disabled: tenantMemberships.disabled,
      accountDisabled: users.disabled,
      email: users.email,
      name: users.name,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, userId.data)));
  if (!target) return null;

  const targetRbac = await getMemberRbac(ctx.tenant.id, target.userId, target.role);
  if (!isSelf) {
    const actorPerms = ctx.membership.permissions ?? new Set<PermissionKey>();
    const allowed = canManageTargetMember({
      isAdmin: actorPerms.has("administrator"),
      highestPosition: ctx.membership.highestPosition ?? 0,
      targetHighestPosition: targetRbac.highestPosition,
      targetIsAdmin: targetRbac.permissions.has("administrator"),
    });
    if (!allowed) return null;
  }

  return { ctx, target, targetRbac, isSelf };
}

async function invitationIssue(tx: DbOrTx, tenantId: string, email: string, replaceId?: string) {
  const [member] = await tx
    .select({ disabled: tenantMemberships.disabled, pendingRoleInviteId: tenantMemberships.pendingRoleInviteId })
    .from(tenantMemberships)
    .innerJoin(users, eq(users.id, tenantMemberships.userId))
    .where(and(eq(tenantMemberships.tenantId, tenantId), eq(users.email, email)));
  if (member && (member.disabled || !replaceId || member.pendingRoleInviteId !== replaceId))
    return member.disabled
      ? "This person is already in the workspace (currently disabled — re-enable them below)"
      : "This person is already a member of this workspace";
  const pending = await tx
    .select()
    .from(tenantInvites)
    .where(and(eq(tenantInvites.tenantId, tenantId), eq(tenantInvites.email, email), eq(tenantInvites.status, "pending")));
  if (pending.some((i) => i.id !== replaceId && (!i.expiresAt || i.expiresAt > new Date())))
    return "This email already has a pending invitation";
}

export async function replaceInvitation(data: FormData) {
  if (!data.get("replaceId")) return { message: "Choose an invitation." };
  const result = await inviteTenantMember(undefined, data);
  const error = result?.errors?.email?.[0] ?? result?.errors?.role?.[0];
  return error ? { message: error } : result;
}

export type InviteRow = { email: string; status: string; ready?: boolean; retry?: boolean };
export async function processInvites(slug: string, raw: string, role: string, send: boolean): Promise<InviteRow[]> {
  const ctx = await requireTenantPermission(slug, "manage_members");
  const emails = raw
    .slice(0, 10000)
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter(Boolean);
  const roleChoice = await resolveInviteRoleChoice(ctx, role);
  if (raw.length > 10000 || !emails.length || emails.length > 30 || !roleChoice.ok)
    return [{ email: "List", status: !roleChoice.ok ? roleChoice.error : "Choose a role and enter 1–30 addresses." }];

  const seen = new Set<string>();
  const rows: InviteRow[] = [];
  for (const email of emails) {
    if (seen.has(email)) {
      rows.push({ email, status: "Duplicate" });
      continue;
    }
    seen.add(email);
    const issue = !EmailSchema.safeParse(email).success
      ? "Invalid email"
      : await invitationIssue(db, ctx.tenant.id, email);
    if (issue) rows.push({ email, status: issue });
    else if (!send) rows.push({ email, status: "Ready", ready: true });
    else {
      const data = new FormData();
      data.set("tenantSlug", slug);
      data.set("email", email);
      data.set("role", role);
      try {
        const result = await inviteTenantMember(undefined, data);
        rows.push({
          email,
          status: result?.success ?? result?.message ?? result?.errors?.email?.[0] ?? result?.errors?.role?.[0] ?? "Failed",
          retry: !result?.success,
        });
      } catch {
        rows.push({ email, status: "Check pending invitations before retrying", retry: true });
      }
    }
  }
  return rows;
}

export async function inviteTenantMember(_prev: FormState, formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_members");

  const values = {
    email: String(formData.get("email") ?? ""),
    role: String(formData.get("role") ?? "researcher"),
  };
  const emailParsed = EmailSchema.safeParse(values.email);
  const roleChoice = await resolveInviteRoleChoice(ctx, values.role);
  if (!emailParsed.success || !roleChoice.ok) {
    return {
      errors: {
        ...(!emailParsed.success ? { email: [emailParsed.error.issues[0]?.message ?? "Enter a valid email address"] } : {}),
        ...(!roleChoice.ok ? { role: [roleChoice.error] } : {}),
      },
      values,
    };
  }
  const email = emailParsed.data;
  const { roleId, legacyRole, roleName } = roleChoice;

  const limit = await rateLimit("invite", `${ctx.tenant.id}:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message, values };

  const replaceId = String(formData.get("replaceId") ?? "");
  const issue = await db.transaction(async (tx) => {
    const error = await invitationIssue(tx, ctx.tenant.id, email, replaceId);
    if (error) return error;
    if (replaceId) {
      const [old] = await tx
        .delete(tenantInvites)
        .where(
          and(
            eq(tenantInvites.id, replaceId),
            eq(tenantInvites.tenantId, ctx.tenant.id),
            eq(tenantInvites.status, "pending"),
          ),
        )
        .returning();
      if (!old) return "The original invitation is no longer pending.";
    }
    // Only expired offers can remain after validation.
    await tx
      .delete(tenantInvites)
      .where(
        and(eq(tenantInvites.tenantId, ctx.tenant.id), eq(tenantInvites.email, email), eq(tenantInvites.status, "pending")),
      );
    const [created] = await tx
      .insert(tenantInvites)
      .values({
        tenantId: ctx.tenant.id,
        email,
        role: legacyRole,
        roleId,
        invitedById: ctx.user.id,
        expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      })
      .returning();
    if (replaceId) {
      const [recipient] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
      await tx
        .update(tenantMemberships)
        .set({ pendingRoleInviteId: null })
        .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.pendingRoleInviteId, replaceId)));
      if (recipient)
        await tx
          .update(tenantMemberships)
          .set({ pendingRoleInviteId: created.id })
          .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, recipient.id)));
    }
  });
  if (issue) return { errors: { email: [issue] }, values };

  const mailOn = emailMode() !== "off";
  if (mailOn) {
    sendTenantInviteEmail({
      to: email,
      tenantName: ctx.tenant.name,
      tenantSlug: ctx.tenant.slug,
      inviterName: ctx.user.name,
      role: roleName,
    });
  }

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "member_invited",
    userId: ctx.user.id,
    email,
    detail: `${replaceId ? "Replaced invitation " + replaceId + " with" : "Invited"} ${email} as ${roleName}`,
  });

  revalidatePath(`${ctx.basePath}/admin/users`);
  return {
    success: mailOn
      ? `Invitation sent to ${email}`
      : `Invitation saved for ${email}. Email isn't configured — copy and share the workspace join link.`,
  };
}

export async function resendTenantInvite(formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_members");
  const inviteId = z.string().min(1).max(100).safeParse(formData.get("inviteId"));
  if (!inviteId.success) return { message: "Invalid invitation." };

  const [invite] = await db
    .select({ id: tenantInvites.id, email: tenantInvites.email, role: tenantInvites.role, roleId: tenantInvites.roleId })
    .from(tenantInvites)
    .where(
      and(
        eq(tenantInvites.id, inviteId.data),
        eq(tenantInvites.tenantId, ctx.tenant.id),
        eq(tenantInvites.status, "pending"),
      ),
    );
  if (!invite) return { message: "Invitation not found." };

  const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  await db.update(tenantInvites).set({ expiresAt }).where(eq(tenantInvites.id, invite.id));

  let roleLabel: string = invite.role;
  if (invite.roleId) {
    const roles = await listTenantRoles(ctx.tenant.id);
    const match = roles.find((r) => r.id === invite.roleId);
    if (match) roleLabel = match.name;
  }

  const mailOn = emailMode() !== "off";
  if (mailOn) {
    sendTenantInviteEmail({
      to: invite.email,
      tenantName: ctx.tenant.name,
      tenantSlug: ctx.tenant.slug,
      inviterName: ctx.user.name,
      role: roleLabel,
    });
  }

  revalidatePath(`${ctx.basePath}/admin/users`);
  return {
    success: mailOn
      ? `Invitation resent to ${invite.email} (valid for 14 days)`
      : `Expiry refreshed for ${invite.email} (valid for 14 days). Share the join link below.`,
  };
}

export async function cancelTenantInvite(formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_members");
  const inviteId = z.string().min(1).max(100).safeParse(formData.get("inviteId"));
  if (!inviteId.success) return { message: "Invalid invitation." };

  const [deleted] = await db
    .delete(tenantInvites)
    .where(
      and(
        eq(tenantInvites.id, inviteId.data),
        eq(tenantInvites.tenantId, ctx.tenant.id),
        eq(tenantInvites.status, "pending"),
      ),
    )
    .returning({ email: tenantInvites.email });

  if (deleted) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "invite_cancelled",
      userId: ctx.user.id,
      email: deleted.email,
      detail: `Cancelled invite for ${deleted.email}`,
    });
  }
  revalidatePath(`${ctx.basePath}/admin/users`);
  return { success: deleted ? `Cancelled invite for ${deleted.email}` : "Invitation already removed" };
}

const MemberDetailsSchema = z.object({
  designation: z.string().trim().max(80, "Keep designation under 80 characters"),
  department: z.string().trim().max(80, "Keep department under 80 characters"),
});

export async function updateMemberDetails(_prev: FormState, formData: FormData): Promise<FormState> {
  const loaded = await loadTenantMemberTarget(formData, "manage_members", { allowSelf: true });
  if (!loaded) return { message: "That member's details can't be edited." };
  const { ctx, target } = loaded;

  const values = {
    designation: String(formData.get("designation") ?? ""),
    department: String(formData.get("department") ?? ""),
  };
  const parsed = MemberDetailsSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  await db
    .update(tenantMemberships)
    .set({
      designation: parsed.data.designation || null,
      department: parsed.data.department || null,
    })
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, target.userId)));

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "member_updated",
    userId: ctx.user.id,
    email: target.email,
    detail: `Updated details for ${target.name} in ${ctx.tenant.slug}`,
  });

  revalidatePath(`${ctx.basePath}/admin/users`);
  return { success: `Updated details for ${target.name}` };
}

export async function updateMemberRole(formData: FormData): Promise<FormState> {
  const loaded = await loadTenantMemberTarget(formData, "manage_roles");
  const role = z.enum(USER_ROLES).safeParse(formData.get("role"));
  if (!loaded || !role.success) return { message: "That role change isn't allowed." };
  const { ctx, target } = loaded;

  // Verify the actor is permitted to assign the requested preset tier
  const targetRole = await findRoleForLegacyTier(ctx.tenant.id, role.data);
  if (role.data !== "researcher") {
    const actorPerms = ctx.membership.permissions ?? new Set<PermissionKey>();
    const actorIsAdmin = actorPerms.has("administrator");
    const actorHighest = ctx.membership.highestPosition ?? 0;
    if (targetRole && !targetRole.isDefault) {
      const perms = sanitizePermissions(targetRole.permissions);
      if (
        !canManageRolePosition({
          isAdmin: actorIsAdmin,
          highestPosition: actorHighest,
          targetPosition: targetRole.position,
        }) ||
        !canGrantPermissions(actorPerms, perms)
      ) {
        return { message: "You can only assign roles positioned below your highest role." };
      }
    } else if (!actorIsAdmin) {
      return { message: "You can only assign roles positioned below your highest role." };
    }
  }

  if (target.role === role.data) return { success: "Role unchanged" };

  const message = await assignMembership(ctx.tenant.id, target.userId, role.data);
  if (message) return { message };

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "role_changed",
    userId: ctx.user.id,
    email: target.email,
    detail: `Role in ${ctx.tenant.slug} changed from ${target.role} to ${role.data}`,
  });
  revalidatePath(`${ctx.basePath}/admin/users`);
  revalidatePath(`${ctx.basePath}/admin/roles`);
  return { success: `${target.name} is now ${role.data}` };
}

// Discord-style multi-role assignment for a workspace member.
export async function updateMemberRoles(_prev: FormState, formData: FormData): Promise<FormState> {
  const loaded = await loadTenantMemberTarget(formData, "manage_roles", { allowSelf: true });
  if (!loaded) return { message: "You don't have permission to manage roles for this member." };
  const { ctx, target, targetRbac } = loaded;
  if (target.accountDisabled) return { message: "Account unavailable. Contact a platform admin." };

  const allRoles = await listTenantRoles(ctx.tenant.id);
  const roleById = new Map(allRoles.map((r) => [r.id, r]));
  const rawRoleIds = [...new Set(formData.getAll("roleIds").map(String).filter(Boolean))];

  const nextRoleIds: string[] = [];
  for (const rid of rawRoleIds) {
    const role = roleById.get(rid);
    if (!role) return { message: "One of the selected roles no longer exists." };
    if (!role.isDefault) nextRoleIds.push(role.id);
  }

  const currentSet = new Set(targetRbac.assignedRoleIds);
  const nextSet = new Set(nextRoleIds);
  const actorPerms = ctx.membership.permissions ?? new Set<PermissionKey>();
  const actorIsAdmin = actorPerms.has("administrator");
  const actorHighest = ctx.membership.highestPosition ?? 0;

  // Validate hierarchy & anti-escalation for every added or removed role
  for (const rid of nextSet) {
    if (!currentSet.has(rid)) {
      const r = roleById.get(rid)!;
      const perms = sanitizePermissions(r.permissions);
      if (
        !canManageRolePosition({
          isAdmin: actorIsAdmin,
          highestPosition: actorHighest,
          targetPosition: r.position,
        }) ||
        !canGrantPermissions(actorPerms, perms)
      ) {
        return { message: `You can't assign the "${r.name}" role.` };
      }
    }
  }
  for (const rid of currentSet) {
    if (!nextSet.has(rid)) {
      const r = roleById.get(rid);
      if (
        r &&
        !canManageRolePosition({
          isAdmin: actorIsAdmin,
          highestPosition: actorHighest,
          targetPosition: r.position,
        })
      ) {
        return { message: `You can't remove the "${r.name}" role.` };
      }
    }
  }

  // Compute resulting permissions for safety checks
  const nextAssignedSummaries = nextRoleIds.map((id) => toRoleSummary(roleById.get(id)!));
  const { permissions: nextPerms } = resolveWorkspacePermissions({
    defaultRole: targetRbac.defaultRole,
    assignedRoles: nextAssignedSummaries,
  });

  if (
    targetRbac.permissions.has("administrator") &&
    !nextPerms.has("administrator") &&
    !target.disabled &&
    !target.accountDisabled
  ) {
    if ((await countActiveAdminMembers(ctx.tenant.id)) <= 1) {
      return { message: "Cannot remove the last active administrator of this workspace." };
    }
  }

  if (targetRbac.permissions.has("lead_groups") && !nextPerms.has("lead_groups")) {
    const [supervised] = await db
      .select({ n: count() })
      .from(researchGroups)
      .where(and(eq(researchGroups.tenantId, ctx.tenant.id), eq(researchGroups.supervisorId, target.userId)));
    if (supervised.n > 0) {
      return { message: "Reassign the research groups this member supervises before removing their supervisor permissions." };
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(tenantMemberRoles)
      .where(and(eq(tenantMemberRoles.tenantId, ctx.tenant.id), eq(tenantMemberRoles.userId, target.userId)));
    if (nextRoleIds.length > 0) {
      await tx
        .insert(tenantMemberRoles)
        .values(
          nextRoleIds.map((roleId) => ({
            tenantId: ctx.tenant.id,
            userId: target.userId,
            roleId,
            assignedById: ctx.user.id,
          })),
        )
        .onConflictDoNothing();
    }
    await syncMemberDerivedRole(ctx.tenant.id, target.userId, tx);
  });

  const assignedNames = nextAssignedSummaries.map((r) => r.name);
  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "member_roles_updated",
    userId: ctx.user.id,
    email: target.email,
    detail: `Updated roles for ${target.name} to [${assignedNames.length ? assignedNames.join(", ") : targetRbac.defaultRole?.name ?? "@everyone"}]`,
  });

  revalidatePath(`${ctx.basePath}/admin/users`);
  revalidatePath(`${ctx.basePath}/admin/roles`);
  return { success: `Updated roles for ${target.name}` };
}

export async function setMemberDisabled(formData: FormData): Promise<FormState> {
  const loaded = await loadTenantMemberTarget(formData, "manage_members");
  if (!loaded) return { message: "That member can't be changed." };
  const { ctx, target, targetRbac } = loaded;
  const disable = formData.get("disabled") === "true";
  if (!disable && target.accountDisabled) return { message: "Account unavailable. Contact a platform admin." };
  if (target.disabled === disable) return { success: disable ? "Already disabled" : "Already enabled" };

  if (disable && targetRbac.permissions.has("administrator") && (await countActiveTenantAdmins(ctx.tenant.id)) <= 1) {
    return { message: "Cannot disable the last active admin of this workspace." };
  }

  await db.transaction(async (tx) => {
    if (disable) await clearPendingOffer(tx, ctx.tenant.id, target.email);
    await tx
      .update(tenantMemberships)
      .set({
        disabled: disable,
        pendingRoleInviteId: null,
        // Disabling revokes this tenant's private .ics calendar feed immediately
        ...(disable && { calendarTokenHash: null }),
      })
      .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, target.userId)));
  });
  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: disable ? "member_disabled" : "member_enabled",
    userId: ctx.user.id,
    email: target.email,
    detail: disable ? `Disabled in ${ctx.tenant.slug}` : `Re-enabled in ${ctx.tenant.slug}`,
  });
  revalidatePath(`${ctx.basePath}/admin/users`);
  return {
    success: disable ? `${target.name} disabled in this workspace` : `${target.name} re-enabled in this workspace`,
  };
}

export async function removeTenantMember(formData: FormData): Promise<FormState> {
  const loaded = await loadTenantMemberTarget(formData, "manage_members");
  if (!loaded) return { message: "That member can't be removed." };
  const { ctx, target, targetRbac } = loaded;

  if (targetRbac.permissions.has("administrator") && !target.disabled && (await countActiveTenantAdmins(ctx.tenant.id)) <= 1) {
    return { message: "Cannot remove the last active admin of this workspace." };
  }

  const [supervised] = await db
    .select({ n: count() })
    .from(researchGroups)
    .where(and(eq(researchGroups.tenantId, ctx.tenant.id), eq(researchGroups.supervisorId, target.userId)));
  if (supervised.n > 0) {
    return { message: "Reassign the research groups this member supervises before removing them." };
  }

  await db.transaction(async (tx) => {
    await clearPendingOffer(tx, ctx.tenant.id, target.email);
    const tenantGroups = await tx
      .select({ id: researchGroups.id })
      .from(researchGroups)
      .where(eq(researchGroups.tenantId, ctx.tenant.id));
    const groupIds = tenantGroups.map((g) => g.id);

    if (groupIds.length > 0) {
      await tx
        .delete(groupMembers)
        .where(and(eq(groupMembers.userId, target.userId), inArray(groupMembers.groupId, groupIds)));
      const tenantProjects = await tx.select({ id: projects.id }).from(projects).where(eq(projects.tenantId, ctx.tenant.id));
      await removeFromProjects(
        tx,
        target.userId,
        tenantProjects.map((p) => p.id),
      );
    }

    await tx
      .delete(tenantMemberRoles)
      .where(and(eq(tenantMemberRoles.tenantId, ctx.tenant.id), eq(tenantMemberRoles.userId, target.userId)));
    await tx
      .delete(groupPermissionOverrides)
      .where(
        and(
          eq(groupPermissionOverrides.tenantId, ctx.tenant.id),
          eq(groupPermissionOverrides.targetType, "member"),
          eq(groupPermissionOverrides.targetId, target.userId),
        ),
      );
    await tx
      .delete(tenantMemberships)
      .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, target.userId)));
  });

  await logSecurityEvent({
    tenantId: ctx.tenant.id,
    type: "member_removed",
    userId: ctx.user.id,
    email: target.email,
    detail: `Removed from ${ctx.tenant.slug}`,
  });
  revalidatePath(`${ctx.basePath}/admin/users`);
  revalidatePath(`${ctx.basePath}/admin/roles`);
  return { success: `${target.name} removed from this workspace` };
}
