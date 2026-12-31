// =============================================================
// ACCOUNT ACTIONS — a user changes THEIR OWN details. Every query
// uses the logged-in user's id, never an id from the form.
//   updateProfile   – name and designation
//   changePassword  – needs the current password
//   logoutEverywhere – ends every session, on every device (version bump)
//   logoutDevice / logoutOtherDevices – the "Your devices" list
//   requestEmailChange – link to the new address, notice to the old
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { DIGEST_FREQUENCIES, NOTIFY_KINDS, pushSubscriptions, sessions, users, type NotifyPrefs } from "@/db/schema";
import { sendChangeEmailLinks, sendNoticeLater } from "@/lib/account-emails";
import { requireUser } from "@/lib/auth";
import { appUrl, emailEnabled } from "@/lib/config";
import { randomToken, sha256 } from "@/lib/crypto";
import { revokeSession } from "@/lib/devices";
import { cancelTokensOnPasswordChange } from "@/lib/email-tokens";
import type { FormState } from "@/lib/form-state";
import { PersonNameSchema } from "@/lib/names";
import { leakedPasswordError } from "@/lib/password-checks";
import { NewPasswordSchema, checkPassword, hashPassword } from "@/lib/passwords";
import { rateLimit } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { createSession } from "@/lib/session";
import { getSettings } from "@/lib/settings";

const ProfileSchema = z.object({
  name: PersonNameSchema,
  designation: z.string().trim().max(80, "Keep it under 80 characters"),
});

export async function updateProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  const values = { name: String(formData.get("name") ?? ""), designation: String(formData.get("designation") ?? "") };
  const parsed = ProfileSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  await db
    .update(users)
    .set({ name: parsed.data.name, designation: parsed.data.designation || null })
    .where(eq(users.id, user.id));
  revalidatePath("/", "layout"); // the name shows in the sidebar on every page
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

// Changing the password raises the session version: every OTHER device is
// logged out, and this browser gets a fresh cookie so it stays logged in.
// Pending "change email" and "reset" links and the secret calendar link stop
// working too. Limited per user, so a stolen session can't be used to guess the
// password; wrong tries and changes are logged, and the user gets an email.
export async function changePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  const parsed = PasswordSchema.safeParse({
    currentPassword: String(formData.get("currentPassword") ?? ""),
    newPassword: String(formData.get("newPassword") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
  });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };

  const limit = await rateLimit("changePassword", user.id, user.id);
  if (!limit.ok) return { message: limit.message };

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (!row || !(await checkPassword(parsed.data.currentPassword, row.passwordHash))) {
    await logSecurityEvent({ type: "password_change_failed", userId: user.id, email: user.email, detail: "Wrong current password when changing the password" });
    return { errors: { currentPassword: ["That isn't your current password"] } };
  }
  const leaked = await leakedPasswordError(parsed.data.newPassword, user.email);
  if (leaked) return { errors: { newPassword: [leaked] } };

  // Hash first: it's slow on purpose, and a transaction makes other writes wait
  const passwordHash = await hashPassword(parsed.data.newPassword);
  const updated = await db.transaction(async (tx) => {
    await cancelTokensOnPasswordChange(user.id, tx);
    const [changed] = await tx
      .update(users)
      .set({ passwordHash, calendarTokenHash: null, mustChangePassword: false, sessionVersion: sql`${users.sessionVersion} + 1` })
      .where(eq(users.id, user.id))
      .returning({ sessionVersion: users.sessionVersion });
    return changed;
  });
  await revokeOthers(user.id, user.sessionId);
  await createSession(user.id, updated.sessionVersion, user.sessionId); // stay logged in here
  await logSecurityEvent({ type: "password_changed", userId: user.id, email: user.email, detail: "Password changed on the account page" });
  sendNoticeLater(user.email, "Your password was changed", [
    "The password for your account was just changed, and your other devices were logged out.",
    "If you used a calendar link, it stopped working. You can make a new one on your account page.",
    "If this wasn't you, use \"Forgot password?\" on the login page right away and tell your lab admin.",
  ]);
  revalidatePath("/", "layout");
  return { success: "Password changed. Other devices have been logged out." };
}

// Mark every OTHER session row as ended, so "Your devices" shows the truth
async function revokeOthers(userId: string, keepId: string) {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId), isNull(sessions.revokedAt)));
}

// Raising the version makes every cookie, on every device, stop working at
// once (even ones the devices list doesn't know about). This browser then
// gets a fresh cookie, so it stays logged in.
export async function logoutEverywhere(): Promise<FormState> {
  const user = await requireUser({ allowPasswordChange: true });
  const [updated] = await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, user.id))
    .returning({ sessionVersion: users.sessionVersion });
  await revokeOthers(user.id, user.sessionId);
  await createSession(user.id, updated.sessionVersion, user.sessionId); // stay logged in on THIS device
  revalidatePath("/account");
  return { success: "All other devices have been logged out." };
}

// ---------- Your devices ----------
// Only ever touches the logged-in user's OWN sessions (the update matches
// both the session id and the user id).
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

// ---------- Change email ----------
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
  if (!emailEnabled()) return { message: "Email isn't set up on this site yet, so the address can't be changed. Ask your lab admin.", values };
  if (newEmail === user.email) return { errors: { newEmail: ["That's already your email address"] }, values };

  const limit = await rateLimit("changeEmail", user.id, user.id);
  if (!limit.ok) return { message: limit.message, values };

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (!row || !(await checkPassword(currentPassword, row.passwordHash))) {
    return { errors: { currentPassword: ["That isn't your current password"] }, values };
  }

  // The registration rules apply to the new address too
  const settings = await getSettings();
  if (settings.registrationMode === "domains" && !settings.allowedDomains.includes(newEmail.split("@")[1] ?? "")) {
    return { errors: { newEmail: [`Only ${settings.allowedDomains.map((d) => "@" + d).join(", ")} addresses are allowed`] }, values };
  }
  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, newEmail));
  if (taken) return { errors: { newEmail: ["Another account already uses that email"] }, values };

  const sent = await sendChangeEmailLinks(user, newEmail);
  if (!sent.ok) return { message: "We couldn't send the email just now. Please try again later.", values };
  return { success: `We've sent a link to ${newEmail}. Open it while logged in to this account to finish.` };
}


// ---------- notification preferences ----------
export async function saveNotificationPrefs(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const digest = z.enum(DIGEST_FREQUENCIES).safeParse(formData.get("digest"));
  if (!digest.success) return { message: "Choose how often to get the digest." };
  // Each checkbox is present only when ticked
  const on = (name: string) => formData.get(name) === "on";
  const prefs: NotifyPrefs = Object.fromEntries(NOTIFY_KINDS.map((k) => [k, { email: on(`email_${k}`), push: on(`push_${k}`) }]));
  prefs.other = { push: on("push_other") };
  await db.update(users).set({ notifyPrefs: prefs, digestFrequency: digest.data }).where(eq(users.id, user.id));
  revalidatePath("/account");
  return { success: "Notification settings saved" };
}

// ---------- push notification devices ----------
// Removes one of YOUR devices (the update matches your user id too)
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

// ---------- the secret calendar feed ----------
// Only the hash is stored, so the address is shown ONCE, right after it's made.
export type FeedState = (FormState & { url?: string }) | undefined;

export async function createCalendarFeed(): Promise<FeedState> {
  const user = await requireUser();
  const base = appUrl();
  if (!base) return { message: "The site address (APP_URL) isn't set up yet, so a calendar link can't be made." };
  const token = randomToken();
  await db.update(users).set({ calendarTokenHash: sha256(token) }).where(eq(users.id, user.id));
  return { success: "New calendar link made. Any older link stopped working.", url: `${base}/api/calendar/${token}.ics` };
}

export async function revokeCalendarFeed(): Promise<FeedState> {
  const user = await requireUser();
  await db.update(users).set({ calendarTokenHash: null }).where(eq(users.id, user.id));
  revalidatePath("/account");
  return { success: "Calendar link turned off" };
}
