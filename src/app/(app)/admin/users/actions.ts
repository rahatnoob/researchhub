// =============================================================
// ADMIN → USERS actions. Admins only — checked HERE on the server,
// not just by hiding the page, because anyone could call these
// actions directly from their browser.
//   updateUserRole    – change someone's role
//   setUserDisabled   – disable / enable an account
//   resetUserPassword – make a temporary password, shown to the admin once
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { recoveryCodes, researchGroups, users, USER_ROLES } from "@/db/schema";
import { sendNoticeLater } from "@/lib/account-emails";
import { cancelTokensOnPasswordChange } from "@/lib/email-tokens";
import { notify } from "@/lib/notify";
import { requireRole } from "@/lib/auth";
import { generateTempPassword, hashPassword } from "@/lib/passwords";
import { logSecurityEvent } from "@/lib/security-log";

const UserIdSchema = z.string().min(1).max(100);

// Find the target user. Admins can't act on themselves here, so they can
// never lock themselves out by accident.
async function loadTarget(formData: FormData) {
  const admin = await requireRole("admin");
  const userId = UserIdSchema.safeParse(formData.get("userId"));
  if (!userId.success || userId.data === admin.id) return null;
  const [target] = await db
    .select({ id: users.id, email: users.email, role: users.role, disabled: users.disabled })
    .from(users)
    .where(eq(users.id, userId.data));
  return target ? { admin, target } : null;
}

export async function updateUserRole(formData: FormData) {
  const loaded = await loadTarget(formData);
  const role = z.enum(USER_ROLES).safeParse(formData.get("role"));
  if (!loaded || !role.success) return { message: "That role change isn't allowed." };
  if (loaded.target.role === role.data) return { success: "Role unchanged" };
  const { admin, target } = loaded;

  // Someone who still leads groups can't become a researcher: their groups
  // would be left without a supervisor. The check is part of the update, so
  // a group given to them at this very moment counts too.
  const leads = db.select({ id: researchGroups.id }).from(researchGroups).where(eq(researchGroups.supervisorId, target.id));
  const changed = await db
    .update(users)
    .set({ role: role.data })
    .where(and(eq(users.id, target.id), role.data === "researcher" ? notExists(leads) : undefined))
    .returning({ id: users.id });
  if (!changed.length) {
    const groups = await db
      .select({ name: researchGroups.name })
      .from(researchGroups)
      .where(eq(researchGroups.supervisorId, target.id))
      .orderBy(asc(researchGroups.name));
    return { message: `They still supervise: ${groups.map((g) => g.name).join(", ")}. Give each group another supervisor first.` };
  }
  await logSecurityEvent({
    type: "role_changed",
    userId: admin.id,
    email: target.email,
    detail: `Role changed from ${target.role} to ${role.data}`,
  });
  revalidatePath("/admin/users"); // refresh the page with the new data
}

// Disabling also raises the session version, so the person is logged out
// on every device on their very next click.
export async function setUserDisabled(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const disable = formData.get("disabled") === "true";
  if (target.disabled === disable) return { success: disable ? "Already disabled" : "Already enabled" };

  await db
    .update(users)
    .set({ disabled: disable, ...(disable && { sessionVersion: sql`${users.sessionVersion} + 1` }) })
    .where(eq(users.id, target.id));
  await logSecurityEvent({
    type: disable ? "user_disabled" : "user_enabled",
    userId: admin.id,
    email: target.email,
    detail: disable ? "Account disabled" : "Account enabled",
  });
  revalidatePath("/admin/users");
}

export type ResetState = { tempPassword?: string; email?: string; error?: string } | undefined;

// The temporary password is returned to the admin's browser ONCE (it's never
// stored in plain text). The user must change it at their next login.
// Their pending "change email" and "reset" links are cancelled with it.
export async function resetUserPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const loaded = await loadTarget(formData);
  if (!loaded) return { error: "That user can't be reset." };
  const { admin, target } = loaded;

  const tempPassword = generateTempPassword();
  // Hash first: it's slow on purpose, and a transaction makes other writes wait
  const passwordHash = await hashPassword(tempPassword);
  await db.transaction(async (tx) => {
    await cancelTokensOnPasswordChange(target.id, tx);
    await tx
      .update(users)
      .set({
        passwordHash,
        calendarTokenHash: null, // the secret calendar link stops working too
        mustChangePassword: true,
        sessionVersion: sql`${users.sessionVersion} + 1`, // logs them out everywhere
      })
      .where(eq(users.id, target.id));
  });
  await logSecurityEvent({ type: "password_reset", userId: admin.id, email: target.email, detail: "Admin reset the password" });
  // Never put the temporary password in the email: the admin hands it over in person
  sendNoticeLater(target.email, "An admin reset your password", [
    "A lab admin reset the password for your account, and every device was logged out. Ask them for your temporary password.",
    "You'll choose a new password when you log in. If you used a calendar link, make a new one on your account page.",
    "If you didn't ask for this, contact your lab admin.",
  ]);
  revalidatePath("/admin/users");
  return { tempPassword, email: target.email };
}

// When email is down, an admin can confirm someone's address by hand
export async function markEmailVerified(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const done = await db
    .update(users)
    .set({ emailVerifiedAt: new Date() })
    .where(and(eq(users.id, target.id), isNull(users.emailVerifiedAt)))
    .returning({ id: users.id });
  if (!done.length) return { success: "Already verified" };
  await logSecurityEvent({ type: "email_verified", userId: admin.id, email: target.email, detail: "Marked verified by an admin" });
  revalidatePath("/admin/users");
  return { success: `${target.email} is now verified` };
}

// Turn off someone's two-step login (lost phone AND lost recovery
// codes). Their recovery codes are deleted too. Admins must set it up again
// at their next login (the gate in requireUser).
export async function resetUserTwoStep(formData: FormData) {
  const loaded = await loadTarget(formData);
  if (!loaded) return { message: "That account can't be changed." };
  const { admin, target } = loaded;
  const [row] = await db.select({ enabled: users.totpEnabledAt }).from(users).where(eq(users.id, target.id));
  if (!row?.enabled) return { message: "Two-step login isn't on for this account." };
  await db.batch([
    db.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, target.id)),
    db.delete(recoveryCodes).where(eq(recoveryCodes.userId, target.id)),
  ]);
  await logSecurityEvent({ type: "totp_reset", userId: admin.id, email: target.email, detail: "Admin reset two-step login" });
  await notify({
    userIds: [target.id],
    actorId: admin.id,
    groupId: null,
    message: "An admin turned off two-step login for your account. You can set it up again on your account page.",
    link: "/account/two-step",
  });
  sendNoticeLater(target.email, "Two-step login was reset", [
    "An admin turned off two-step login for your account, so logging in now needs only your password.",
    "You can set it up again from your account page. If you didn't ask for this, contact your lab admin.",
  ]);
  revalidatePath("/admin/users");
  return { success: `Two-step login reset for ${target.email}` };
}
