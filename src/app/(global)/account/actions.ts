// GLOBAL ACCOUNT ACTIONS — profile, password, sessions, email change,
// notification preferences, and push notification devices.
// Per-tenant calendar feed actions live in src/app/t/[slug]/calendar/actions.ts.
"use server";

import { revalidatePath } from "next/cache";
import { and, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  DIGEST_FREQUENCIES,
  NOTIFY_KINDS,
  groupMembers,
  groupPermissionOverrides,
  projects,
  pushSubscriptions,
  researchGroups,
  sessions,
  tenantMemberRoles,
  tenantMemberships,
  tenants,
  users,
  type NotifyPrefs,
} from "@/db/schema";
import { sendChangeEmailLinks } from "@/lib/account-emails";
import { requireUser } from "@/lib/auth";
import { emailEnabled } from "@/lib/config";
import { revokeSession } from "@/lib/devices";
import type { FormState } from "@/lib/form-state";
import { leakedPasswordError } from "@/lib/password-checks";
import { NewPasswordSchema, checkPassword, hashPassword } from "@/lib/passwords";
import { removeFromProjects } from "@/lib/projects";
import { rateLimit } from "@/lib/rate-limit";
import { getMemberRbac } from "@/lib/rbac";
import { logSecurityEvent } from "@/lib/security-log";
import { createSession } from "@/lib/session";
import { countActiveTenantAdmins } from "@/lib/tenant-core";

const ProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80, "Keep the name under 80 characters"),
  designation: z.string().trim().max(80, "Keep it under 80 characters"),
  department: z.string().trim().max(80, "Keep it under 80 characters"),
});

export async function updateProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  const values = {
    name: String(formData.get("name") ?? ""),
    designation: String(formData.get("designation") ?? ""),
    department: String(formData.get("department") ?? ""),
  };
  const parsed = ProfileSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  await db
    .update(users)
    .set({
      name: parsed.data.name,
      designation: parsed.data.designation || null,
      department: parsed.data.department || null,
    })
    .where(eq(users.id, user.id));
  revalidatePath("/", "layout");
  return { success: "Profile saved", values };
}

const PasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password").max(200),
    newPassword: NewPasswordSchema,
    confirmPassword: z.string().max(200),
  })
  .refine((d) => d.newPassword === d.confirmPassword, { message: "Passwords don't match", path: ["confirmPassword"] })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: "Choose a password different from the current one",
    path: ["newPassword"],
  });

export async function changePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  const parsed = PasswordSchema.safeParse({
    currentPassword: String(formData.get("currentPassword") ?? ""),
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
  });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (!row || !(await checkPassword(parsed.data.currentPassword, row.passwordHash))) {
    return { errors: { currentPassword: ["That isn't your current password"] } };
  }
  const leaked = await leakedPasswordError(parsed.data.newPassword, user.email);
  if (leaked) return { errors: { newPassword: [leaked] } };

  const [updated] = await db
    .update(users)
    .set({
      passwordHash: await hashPassword(parsed.data.newPassword),
      mustChangePassword: false,
      sessionVersion: sql`${users.sessionVersion} + 1`,
    })
    .where(eq(users.id, user.id))
    .returning({ sessionVersion: users.sessionVersion });
  await revokeOthers(user.id, user.sessionId);
  await createSession(user.id, updated.sessionVersion, user.sessionId);
  revalidatePath("/", "layout");
  return { success: "Password changed. Other devices have been logged out." };
}

async function revokeOthers(userId: string, keepId: string) {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId), isNull(sessions.revokedAt)));
}

export async function logoutEverywhere(): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  const [updated] = await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, user.id))
    .returning({ sessionVersion: users.sessionVersion });
  await revokeOthers(user.id, user.sessionId);
  await createSession(user.id, updated.sessionVersion, user.sessionId);
  revalidatePath("/account");
  return { success: "All other devices have been logged out." };
}

export async function logoutDevice(formData: FormData): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  const id = z.string().min(1).max(100).safeParse(formData.get("sessionId"));
  if (!id.success || id.data === user.sessionId) return { message: "Use the Log out button to end this device's session." };
  if (!(await revokeSession(user.id, id.data))) return { message: "That device wasn't found." };
  await logSecurityEvent({ type: "device_logged_out", userId: user.id, email: user.email, detail: "Logged out one device" });
  revalidatePath("/account");
  return { success: "That device has been logged out." };
}

export async function logoutOtherDevices(): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  await revokeOthers(user.id, user.sessionId);
  await logSecurityEvent({ type: "device_logged_out", userId: user.id, email: user.email, detail: "Logged out all other devices" });
  revalidatePath("/account");
  return { success: "All other devices have been logged out." };
}

const ChangeEmailSchema = z.object({
  newEmail: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
  currentPassword: z.string().min(1, "Enter your current password").max(200),
});

export async function requestEmailChange(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const values = { newEmail: String(formData.get("newEmail") ?? "") };
  const parsed = ChangeEmailSchema.safeParse({ ...values, currentPassword: formData.get("currentPassword") });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const { newEmail, currentPassword } = parsed.data;
  if (!emailEnabled()) return { message: "Email isn't set up on this site yet, so the address can't be changed.", values };
  if (newEmail === user.email) return { errors: { newEmail: ["That's already your email address"] }, values };

  const limit = await rateLimit("changeEmail", user.id, user.id);
  if (!limit.ok) return { message: limit.message, values };

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (!row || !(await checkPassword(currentPassword, row.passwordHash))) {
    return { errors: { currentPassword: ["That isn't your current password"] }, values };
  }

  // allowedDomains is checked when joining a tenant (/join/[slug]), not on global email change
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, newEmail));
  if (taken) return { errors: { newEmail: ["Another account already uses that email"] }, values };

  const sent = await sendChangeEmailLinks(user, newEmail);
  if (!sent.ok) return { message: "We couldn't send the email just now. Please try again later.", values };
  return { success: `We've sent a link to ${newEmail}. Your email changes when you click it.` };
}

export async function saveNotificationPrefs(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const digest = z.enum(DIGEST_FREQUENCIES).safeParse(formData.get("digest"));
  if (!digest.success) return { message: "Choose how often to get the digest." };
  const on = (name: string) => formData.get(name) === "on";
  const prefs: NotifyPrefs = Object.fromEntries(NOTIFY_KINDS.map((k) => [k, { email: on(`email_${k}`), push: on(`push_${k}`) }]));
  prefs.other = { push: on("push_other") };
  await db.update(users).set({ notifyPrefs: prefs, digestFrequency: digest.data }).where(eq(users.id, user.id));
  revalidatePath("/account");
  return { success: "Notification settings saved" };
}

export async function removePushDevice(formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = z.string().min(1).max(100).safeParse(formData.get("subscriptionId"));
  if (!id.success) return { message: "That device wasn't found." };
  const removed = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.id, id.data), eq(pushSubscriptions.userId, user.id)))
    .returning({ id: pushSubscriptions.id });
  if (!removed.length) return { message: "That device wasn't found." };
  revalidatePath("/account");
  return { success: "Notifications turned off for that device" };
}

export async function leaveWorkspaceAction(formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const tenantId = z.string().min(1).max(100).safeParse(formData.get("tenantId"));
  if (!tenantId.success) return { message: "Invalid workspace." };

  const [membership] = await db
    .select({
      role: tenantMemberships.role,
      disabled: tenantMemberships.disabled,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
    })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(and(eq(tenantMemberships.tenantId, tenantId.data), eq(tenantMemberships.userId, user.id)));
  if (!membership) return { message: "You aren't a member of that workspace." };

  const rbac = await getMemberRbac(tenantId.data, user.id, membership.role);
  if (rbac.permissions.has("administrator") && !membership.disabled && (await countActiveTenantAdmins(tenantId.data)) <= 1) {
    return { message: "You're the last active admin of this workspace. Promote another admin before leaving." };
  }

  const [supervised] = await db
    .select({ n: count() })
    .from(researchGroups)
    .where(and(eq(researchGroups.tenantId, tenantId.data), eq(researchGroups.supervisorId, user.id)));
  if (supervised.n > 0) {
    return { message: "Reassign the research groups you supervise in this workspace before leaving." };
  }

  await db.transaction(async (tx) => {
    const tenantGroups = await tx
      .select({ id: researchGroups.id })
      .from(researchGroups)
      .where(eq(researchGroups.tenantId, tenantId.data));
    const groupIds = tenantGroups.map((g) => g.id);
    if (groupIds.length > 0) {
      await tx.delete(groupMembers).where(and(eq(groupMembers.userId, user.id), inArray(groupMembers.groupId, groupIds)));
      const tenantProjects = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.tenantId, tenantId.data));
      await removeFromProjects(
        tx,
        user.id,
        tenantProjects.map((p) => p.id),
      );
    }
    await tx
      .delete(tenantMemberRoles)
      .where(and(eq(tenantMemberRoles.tenantId, tenantId.data), eq(tenantMemberRoles.userId, user.id)));
    await tx
      .delete(groupPermissionOverrides)
      .where(
        and(
          eq(groupPermissionOverrides.tenantId, tenantId.data),
          eq(groupPermissionOverrides.targetType, "member"),
          eq(groupPermissionOverrides.targetId, user.id),
        ),
      );
    await tx
      .delete(tenantMemberships)
      .where(and(eq(tenantMemberships.tenantId, tenantId.data), eq(tenantMemberships.userId, user.id)));
  });

  await logSecurityEvent({
    tenantId: tenantId.data,
    type: "member_left",
    userId: user.id,
    email: user.email,
    detail: `${user.name} left workspace ${membership.tenantSlug}`,
  });

  revalidatePath("/", "layout");
  revalidatePath("/account");
  revalidatePath("/workspaces");
  return { success: `You left ${membership.tenantName}` };
}
