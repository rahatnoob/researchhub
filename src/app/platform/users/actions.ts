"use server";

import { userImpact, describeImpact } from "@/lib/admin-counts";
import { revalidatePath } from "next/cache";
import { and, count, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { recoveryCodes, sessions, tenantMemberships, tenants, users, USER_ROLES } from "@/db/schema";
import { sendNoticeLater } from "@/lib/account-emails";
import { requireSuperAdmin } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import { notify } from "@/lib/notify";
import { generateTempPassword, hashPassword } from "@/lib/passwords";
import { logSecurityEvent } from "@/lib/security-log";
import { clearPendingOffer, assignMembership, countActiveTenantAdmins } from "@/lib/tenant-core";

const UserIdSchema = z.string().min(1).max(100);

async function loadTarget(formData: FormData) {
  const admin = await requireSuperAdmin();
  const userId = UserIdSchema.safeParse(formData.get("userId"));
  if (!userId.success || userId.data === admin.id) return null;
  const [target] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      disabled: users.disabled,
      isSuperAdmin: users.isSuperAdmin,
    })
    .from(users)
    .where(eq(users.id, userId.data));
  return target ? { admin, target } : null;
}

async function soleAdminWorkspacesFor(userId: string): Promise<string[]> {
  const adminRows = await db
    .select({ tenantId: tenants.id, name: tenants.name })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(
      and(
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.role, "admin"),
        eq(tenantMemberships.disabled, false),
        eq(tenants.status, "active"),
      ),
    );
  const sole: string[] = [];
  for (const row of adminRows) {
    if ((await countActiveTenantAdmins(row.tenantId)) <= 1) {
      sole.push(row.name);
    }
  }
  return sole;
}

export async function setGlobalUserDisabled(formData: FormData): Promise<FormState> {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const disable = formData.get("disabled") === "true";
  if (target.disabled === disable) return { success: disable ? "Already disabled" : "Already enabled" };

  if (disable) {
    if (target.isSuperAdmin) {
      const [active] = await db
        .select({ n: count() })
        .from(users)
        .where(and(eq(users.isSuperAdmin, true), eq(users.disabled, false)));
      if (active.n <= 1) return { message: "Cannot disable the last active super-admin." };
    }
    const sole = await soleAdminWorkspacesFor(target.id);
    if (sole.length > 0) {
      return {
        message: `Cannot disable ${target.name}: they are the sole active admin of ${sole.join(", ")}. Assign another admin on Workspaces first.`,
      };
    }
  }

  await db.batch([
    db
      .update(users)
      .set({ disabled: disable, ...(disable && { sessionVersion: sql`${users.sessionVersion} + 1` }) })
      .where(eq(users.id, target.id)),
    ...(disable
      ? [
          db
            .update(sessions)
            .set({ revokedAt: new Date() })
            .where(and(eq(sessions.userId, target.id), isNull(sessions.revokedAt))),
        ]
      : []),
  ]);
  await logSecurityEvent({
    type: disable ? "user_disabled" : "user_enabled",
    userId: admin.id,
    email: target.email,
    detail: disable ? "Global account disabled by super-admin" : "Global account enabled by super-admin",
  });
  revalidatePath("/platform/users");
  revalidatePath("/platform/tenants");
  return { success: disable ? `${target.name} disabled globally` : `${target.name} re-enabled` };
}

export type ResetState = { tempPassword?: string; email?: string; error?: string } | undefined;

export async function resetGlobalUserPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const loaded = await loadTarget(formData);
  if (!loaded) return { error: "That user can't be reset." };
  const { admin, target } = loaded;

  const tempPassword = generateTempPassword();
  await db.batch([
    db
      .update(users)
      .set({
        passwordHash: await hashPassword(tempPassword),
        mustChangePassword: true,
        sessionVersion: sql`${users.sessionVersion} + 1`,
      })
      .where(eq(users.id, target.id)),
    db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, target.id), isNull(sessions.revokedAt))),
  ]);
  await logSecurityEvent({
    type: "password_reset",
    userId: admin.id,
    email: target.email,
    detail: "Super-admin reset the global password",
  });
  revalidatePath("/platform/users");
  return { tempPassword, email: target.email };
}

export async function markGlobalEmailVerified(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const done = await db
    .update(users)
    .set({ emailVerifiedAt: new Date() })
    .where(and(eq(users.id, target.id), isNull(users.emailVerifiedAt)))
    .returning({ id: users.id });
  if (!done.length) return { success: "Already verified" };
  await logSecurityEvent({
    type: "email_verified",
    userId: admin.id,
    email: target.email,
    detail: "Marked verified by super-admin",
  });
  revalidatePath("/platform/users");
  return { success: `${target.email} is now verified` };
}

export async function resetGlobalUserTwoStep(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const [row] = await db.select({ enabled: users.totpEnabledAt }).from(users).where(eq(users.id, target.id));
  if (!row?.enabled) return { message: "Two-step login isn't on for this account." };
  await db.batch([
    db.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, target.id)),
    db.delete(recoveryCodes).where(eq(recoveryCodes.userId, target.id)),
  ]);
  await logSecurityEvent({
    type: "totp_reset",
    userId: admin.id,
    email: target.email,
    detail: "Super-admin reset two-step login",
  });
  await notify({
    tenantId: null,
    tenantName: "ResearchHub",
    userIds: [target.id],
    actorId: admin.id,
    message: "A platform admin turned off two-step login for your account. You can set it up again on your account page.",
    link: "/account/two-step",
  });
  sendNoticeLater(target.email, "Two-step login was reset", [
    "A platform admin turned off two-step login for your account, so logging in now needs only your password.",
    "You can set it up again from your account page. If you didn't ask for this, contact support.",
  ]);
  revalidatePath("/platform/users");
  return { success: `Two-step login reset for ${target.email}` };
}

export async function setSuperAdmin(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const promote = formData.get("isSuperAdmin") === "true";
  if (target.isSuperAdmin === promote) return { success: "Unchanged" };

  if (!promote) {
    const [active] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.isSuperAdmin, true), eq(users.disabled, false)));
    if (active.n <= 1) return { message: "Cannot remove the last active super-admin." };
  }

  await db.update(users).set({ isSuperAdmin: promote }).where(eq(users.id, target.id));
  await logSecurityEvent({
    type: "super_admin_changed",
    userId: admin.id,
    email: target.email,
    detail: promote ? "Promoted to platform super-admin" : "Removed platform super-admin role",
  });
  revalidatePath("/platform/users");
  return { success: promote ? `${target.email} is now a super-admin` : `Removed super-admin from ${target.email}` };
}

// ---------------- CREATE / UPDATE / ASSIGN / DELETE ----------------

const CreateUserSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
  designation: z.string().trim().max(80),
  department: z.string().trim().max(80),
  tenantId: z.string().trim().max(100),
  role: z.enum(USER_ROLES),
  isSuperAdmin: z.boolean(),
});

export type CreateUserState =
  | (FormState & { tempPassword?: string; createdEmail?: string; createdName?: string })
  | undefined;

export async function createPlatformUser(_prev: CreateUserState, formData: FormData): Promise<CreateUserState> {
  const admin = await requireSuperAdmin();
  const values = {
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    designation: String(formData.get("designation") ?? ""),
    department: String(formData.get("department") ?? ""),
    tenantId: String(formData.get("tenantId") ?? ""),
    role: String(formData.get("role") ?? "researcher"),
  };
  const parsed = CreateUserSchema.safeParse({
    ...values,
    isSuperAdmin: formData.get("isSuperAdmin") === "on",
  });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, d.email));
  if (existing) return { errors: { email: ["An account with this email already exists"] }, values };

  let validTenant: { id: string; slug: string } | undefined;
  if (d.tenantId) {
    const [t] = await db
      .select({ id: tenants.id, slug: tenants.slug, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, d.tenantId));
    if (!t || t.status !== "active") {
      return { errors: { tenantId: ["Choose an active workspace"] }, values };
    }
    validTenant = t;
  }

  const tempPassword = generateTempPassword();
  const passwordHash = await hashPassword(tempPassword);

  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(users)
      .values({
        name: d.name,
        email: d.email,
        designation: d.designation || null,
        department: d.department || null,
        isSuperAdmin: d.isSuperAdmin,
        mustChangePassword: true,
        emailVerifiedAt: new Date(),
        passwordHash,
      })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });
    if (!row) return null;

    if (validTenant) {
      await clearPendingOffer(tx, validTenant.id, d.email);
      await tx.insert(tenantMemberships).values({
        tenantId: validTenant.id,
        userId: row.id,
        role: d.role,
        designation: d.designation || null,
        department: d.department || null,
      });
    }
    return row;
  });

  if (!created) return { errors: { email: ["An account with this email already exists"] }, values };

  await logSecurityEvent({
    tenantId: validTenant?.id ?? null,
    type: "user_created",
    userId: admin.id,
    email: d.email,
    detail: `Created user ${d.email}${validTenant ? ` in ${validTenant.slug} as ${d.role}` : ""}${d.isSuperAdmin ? " (super-admin)" : ""}`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/users");
  revalidatePath("/platform/tenants");
  return {
    success: `Created account for ${d.name}`,
    tempPassword,
    createdEmail: d.email,
    createdName: d.name,
  };
}

const UpdateUserSchema = z.object({
  userId: z.string().min(1).max(100),
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
  designation: z.string().trim().max(80),
  department: z.string().trim().max(80),
});

export async function updateGlobalUser(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const values = {
    userId: String(formData.get("userId") ?? ""),
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    designation: String(formData.get("designation") ?? ""),
    department: String(formData.get("department") ?? ""),
  };
  const parsed = UpdateUserSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const d = parsed.data;

  const [target] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, d.userId));
  if (!target) return { message: "User not found." };

  if (d.email !== target.email) {
    const [conflict] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.email, d.email), ne(users.id, target.id)));
    if (conflict) return { errors: { email: ["Another account already uses that email"] }, values };
  }

  await db
    .update(users)
    .set({
      name: d.name,
      email: d.email,
      designation: d.designation || null,
      department: d.department || null,
    })
    .where(eq(users.id, target.id));

  await logSecurityEvent({
    tenantId: null,
    type: "user_updated",
    userId: admin.id,
    email: d.email,
    detail: `Updated profile for ${target.email}${d.email !== target.email ? ` → ${d.email}` : ""}`,
  });

  revalidatePath("/platform/users");
  revalidatePath("/", "layout");
  return { success: `Updated ${d.name}` };
}

export async function addUserToWorkspace(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireSuperAdmin();
  const userId = UserIdSchema.safeParse(formData.get("userId"));
  const tenantId = z.string().min(1).max(100).safeParse(formData.get("tenantId"));
  const role = z.enum(USER_ROLES).safeParse(formData.get("role"));
  if (!userId.success || !tenantId.success || !role.success) {
    return { message: "Choose a valid workspace and role." };
  }

  const [[target], [tenant]] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        designation: users.designation,
        department: users.department,
      })
      .from(users)
      .where(eq(users.id, userId.data)),
    db
      .select({ id: tenants.id, slug: tenants.slug, name: tenants.name, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, tenantId.data)),
  ]);
  if (!target) return { message: "User not found." };
  if (!tenant || tenant.status !== "active") return { message: "Choose an active workspace." };

  const message = await assignMembership(tenant.id, target.id, role.data, {
    provision: true,
    restore: formData.get("restore") === "on",
  });
  if (message) return { message };

  await logSecurityEvent({
    tenantId: tenant.id,
    type: "role_changed",
    userId: admin.id,
    email: target.email,
    detail: `Platform assigned ${target.email} as ${role.data} in ${tenant.slug}`,
  });

  revalidatePath("/platform/users");
  revalidatePath("/platform/tenants");
  revalidatePath(`/t/${tenant.slug}/admin/users`);
  return { success: `${target.name} added to ${tenant.name} as ${role.data}` };
}

export async function deleteGlobalUser(formData: FormData): Promise<FormState> {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be deleted." };
  const { admin, target } = loaded;

  if (target.isSuperAdmin) {
    const [active] = await db
      .select({ n: count() })
      .from(users)
      .where(and(eq(users.isSuperAdmin, true), eq(users.disabled, false)));
    if (active.n <= 1) return { message: "Cannot delete the last active super-admin." };
  }

  const sole = await soleAdminWorkspacesFor(target.id);
  if (sole.length > 0) {
    return {
      message: `Cannot delete ${target.name}: they are the sole active admin of ${sole.join(", ")}. Assign another admin first.`,
    };
  }

  const [impact] = await db.select(userImpact).from(users).where(eq(users.id, target.id));
  const blockers = impact && describeImpact(impact);
  if (blockers)
    return {
      message: `Cannot delete ${target.name} because they own ${blockers}. Disable their account instead to preserve research history.`,
    };

  try {
    await db.delete(users).where(eq(users.id, target.id));
  } catch {
    return {
      message: `Could not delete ${target.name} because other records still reference this account. Disable them instead.`,
    };
  }

  await logSecurityEvent({
    tenantId: null,
    type: "user_deleted",
    userId: admin.id,
    email: target.email,
    detail: `Deleted user account ${target.name} (${target.email})`,
  });

  revalidatePath("/platform");
  revalidatePath("/platform/users");
  revalidatePath("/platform/tenants");
  return { success: `Deleted ${target.email}` };
}
