// =============================================================
// AUTH SERVER ACTIONS
// "use server" = these functions run on the server, even though
// the login/register forms in the browser call them directly.
// =============================================================

"use server";

import { redirect } from "next/navigation";
import { and, count, eq, gte, isNull, lt, min, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  activityLogs,
  emailTokens,
  loginAttempts,
  recoveryCodes,
  sessions,
  tenantInvites,
  tenantMemberships,
  users,
} from "@/db/schema";
import { sendNoticeLater, sendResetEmailLater, sendVerificationEmail } from "@/lib/account-emails";
import { totpAvailable } from "@/lib/config";
import { startSession } from "@/lib/devices";
import { consumeEmailToken, findEmailToken } from "@/lib/email-tokens";
import { createPendingLogin, deletePendingLogin, deleteSession, getPendingLogin, getSession } from "@/lib/session";
import type { FormState } from "@/lib/form-state";
import { NewPasswordSchema, checkPassword, fakePasswordCheck, hashPassword } from "@/lib/passwords";
import { leakedPasswordError } from "@/lib/password-checks";
import { getPlatformSettings, resolvePrimaryTenant } from "@/lib/platform-settings";
import { rateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request-info";
import { logSecurityEvent } from "@/lib/security-log";
import { evaluateRegistrationPolicy } from "@/lib/tenant-core";
import { checkTotp, decryptTotpSecret, hashRecoveryCode, looksLikeRecoveryCode } from "@/lib/totp";
import { BOT_CHECK_MESSAGE, verifyTurnstile } from "@/lib/turnstile";
import { safeLocalPath } from "@/lib/url";

// What a form gets back when something is wrong.
// The type lives in src/lib/form-state.ts so other forms can share it.
export type { FormState };

// Only allow redirects to pages on our own site (e.g. "/projects"),
// never to another website like "//evil.com".
// Browsers treat "/\evil.com" like "//evil.com", so backslashes are refused too.
function safeNext(value: FormDataEntryValue | null) {
  return safeLocalPath(value, "/");
}

// ---------------- LOGIN ----------------

const LoginSchema = z.object({
  email: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
  password: z.string().min(1, "Enter your password").max(200, "Password is too long"),
});

// Two lockouts, both over the last 15 minutes:
//  • 5 failed logins for one email FROM ONE IP address lock that email for
//    that address only. Counting per address means a stranger guessing
//    passwords can't lock the real person out from their own computer.
//  • 30 failed logins from one IP address (any emails) lock that address,
//    so nobody can try one password against every account.
// A lock lasts until the oldest of those failures is 15 minutes old.
const MAX_FAILURES = 5;
const MAX_FAILURES_PER_IP = 30;
const LOCKOUT_MS = 15 * 60 * 1000;

// How many minutes these failures still lock for (0 = not locked)
async function lockedMinutesWhere(where: SQL | undefined, max: number) {
  const since = new Date(Date.now() - LOCKOUT_MS);
  const [row] = await db
    .select({ failures: count(), oldest: min(loginAttempts.createdAt) })
    .from(loginAttempts)
    .where(and(where, gte(loginAttempts.createdAt, since)));
  if (!row || row.failures < max || !row.oldest) return 0;
  return Math.max(1, Math.ceil((row.oldest.getTime() + LOCKOUT_MS - Date.now()) / 60_000));
}

// The longer of the two locks for this email + address
async function lockedMinutes(email: string, ip: string) {
  const [forEmail, forIp] = await Promise.all([
    lockedMinutesWhere(and(eq(loginAttempts.email, email), eq(loginAttempts.ip, ip)), MAX_FAILURES),
    lockedMinutesWhere(eq(loginAttempts.ip, ip), MAX_FAILURES_PER_IP),
  ]);
  return Math.max(forEmail, forIp);
}

// Remember a failed login, and clean up failures too old to matter
async function recordFailure(email: string, ip: string) {
  await db.insert(loginAttempts).values({ email, ip });
  await db.delete(loginAttempts).where(lt(loginAttempts.createdAt, new Date(Date.now() - LOCKOUT_MS)));
}

export async function login(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = LoginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  const typedEmail = String(formData.get("email") ?? "");

  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values: { email: typedEmail } };
  }

  const { email, password } = parsed.data;
  const ip = await getClientIp();

  // Locked? Refuse before even checking the password. The message is the same
  // for real and unknown emails, so it doesn't reveal who has an account.
  const minutes = await lockedMinutes(email, ip);
  if (minutes > 0) {
    await logSecurityEvent({ type: "login_locked", email, detail: "Login refused: too many failed attempts" });
    return {
      message: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      values: { email: typedEmail },
    };
  }

  const [user] = await db.select().from(users).where(eq(users.email, email));

  // Same message whether the email or the password was wrong, so attackers
  // can't use the login form to discover which emails have accounts.
  // (An unknown email still runs a password check, so it takes just as long.)
  const passwordOk = user ? await checkPassword(password, user.passwordHash) : (await fakePasswordCheck(), false);
  if (!user || !passwordOk) {
    await recordFailure(email, ip);
    await logSecurityEvent({ type: "login_failed", email, detail: user ? "Wrong password" : "Unknown email" });
    return { message: "Invalid email or password.", values: { email: typedEmail } };
  }

  // Only someone who knows the right password learns the account is disabled
  if (user.disabled) {
    await logSecurityEvent({ type: "login_failed", userId: user.id, email, detail: "Account is disabled" });
    return { message: "This account has been disabled. Please contact your lab admin.", values: { email: typedEmail } };
  }

  // A successful password clears this email's failures from this address
  await db.delete(loginAttempts).where(and(eq(loginAttempts.email, email), eq(loginAttempts.ip, ip)));

  // Two-step login: no session yet. A short-lived "pending" cookie remembers
  // that the password was right, and /login/two-step asks for a code.
  // (If the 2FA key is missing on the live site, 2FA is unavailable: the
  // password alone logs in, so nobody is locked out.)
  if (user.totpEnabledAt && user.totpSecret && totpAvailable()) {
    await createPendingLogin(user.id, safeNext(formData.get("next")));
    redirect("/login/two-step");
  }

  await startSession(user);
  // Must change password? requireUser() sends them to /account from anywhere.
  redirect(user.mustChangePassword ? "/account" : safeNext(formData.get("next")));
}

// ---------------- LOGIN, STEP 2: the authenticator code ----------------

const CodeSchema = z.object({ code: z.string().trim().min(1, "Enter the code").max(40) });

export async function verifyTwoStepLogin(_prev: FormState, formData: FormData): Promise<FormState> {
  const pending = await getPendingLogin();
  if (!pending) redirect("/login?expired=1");
  const parsed = CodeSchema.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };

  // Attempts are limited per user (any number of pending logins)
  const limit = await rateLimit("twoStep", pending.userId, pending.userId);
  if (!limit.ok) return { message: limit.message };

  const [user] = await db.select().from(users).where(eq(users.id, pending.userId));
  if (!user || user.disabled || !user.totpSecret || !user.totpEnabledAt) {
    await deletePendingLogin();
    redirect("/login");
  }

  const code = parsed.data.code;
  let ok = false;
  let usedRecovery = false;
  if (looksLikeRecoveryCode(code)) {
    // A recovery code: use it up in the same statement that checks it
    const used = await db
      .update(recoveryCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(recoveryCodes.userId, user.id), eq(recoveryCodes.codeHash, hashRecoveryCode(code)), isNull(recoveryCodes.usedAt)))
      .returning({ id: recoveryCodes.id });
    ok = used.length === 1;
    usedRecovery = ok;
  } else {
    const step = checkTotp(decryptTotpSecret(user.totpSecret), code);
    if (step !== null) {
      // Replay protection: only a step NEWER than the last accepted one counts.
      // The condition is part of the update, so two requests racing with the
      // same code can't both succeed.
      const accepted = await db
        .update(users)
        .set({ totpLastStep: step })
        .where(and(eq(users.id, user.id), sql`coalesce(${users.totpLastStep}, -1) < ${step}`))
        .returning({ id: users.id });
      ok = accepted.length === 1;
    }
  }

  if (!ok) {
    await logSecurityEvent({ type: "totp_failed", userId: user.id, email: user.email, detail: "Wrong or reused two-step code at login" });
    // The 5th wrong code ends this pending login: start again with the password
    const wrong = await rateLimit("twoStepWrong", pending.pid, user.id);
    if (!wrong.ok) {
      await deletePendingLogin();
      redirect("/login?two-step=failed");
    }
    return { errors: { code: ["That code isn't right (or was already used). Try the newest code."] } };
  }

  if (usedRecovery) {
    await logSecurityEvent({ type: "recovery_code_used", userId: user.id, email: user.email, detail: "Recovery code used to log in" });
  }
  await deletePendingLogin();
  await startSession(user);
  redirect(user.mustChangePassword ? "/account" : safeNext(pending.next));
}

// ---------------- REGISTER ----------------
// New sign-ups are always "researcher". Only an admin can make
// someone a supervisor or admin (Admin → Users page).

const RegisterSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(80, "Keep the name under 80 characters"),
    email: z.email("Enter a valid email address").max(254).trim().toLowerCase(),
    designation: z.string().trim().max(80, "Keep it under 80 characters").optional(),
    password: NewPasswordSchema,
    confirmPassword: z.string().max(200),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

export async function register(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = {
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    designation: String(formData.get("designation") ?? ""),
    password: String(formData.get("password") ?? ""),
    confirmPassword: String(formData.get("confirmPassword") ?? ""),
  };
  const values = { name: raw.name, email: raw.email, designation: raw.designation };

  const parsed = RegisterSchema.safeParse(raw);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }

  // The bot check comes before any other work
  if (!(await verifyTurnstile(formData))) return { message: BOT_CHECK_MESSAGE, values };

  const { name, email, designation, password } = parsed.data;

  // At most 5 sign-ups per hour from one IP address (stops bulk fake accounts)
  const limit = await rateLimit("register", await getClientIp());
  if (!limit.ok) return { message: limit.message, values };

  // Refuse passwords known from data breaches
  const leaked = await leakedPasswordError(password, email);
  if (leaked) return { errors: { password: [leaked] }, values };

  // In single-tenant mode, enforce the primary workspace's registration policy
  // right at /register and auto-join newly created users in the same transaction.
  // In multi-tenant mode, global registration creates a platform account and
  // workspace join rules (open / domains / invite) are enforced at /join/<slug>.
  const settings = await getPlatformSettings();
  const primary = !settings.multiTenantEnabled ? await resolvePrimaryTenant(settings) : null;
  const policy = primary ? await evaluateRegistrationPolicy(primary, email) : null;

  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (existing) {
    return { errors: { email: ["An account with this email already exists"] }, values };
  }

  if (primary && policy && !policy.allowed) {
    const reason =
      policy.reason === "domain_not_allowed"
        ? `Registration is limited to ${primary.allowedDomains.map((d) => `@${d}`).join(", ")} emails`
        : policy.reason === "invite_required"
          ? "Registration is by invitation only"
          : "Registration is currently unavailable";
    return { errors: { email: [reason] }, values };
  }

  const passwordHash = await hashPassword(password);
  const created = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(users)
      .values({
        name,
        email,
        passwordHash,
        designation: designation || null,
      })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id, sessionVersion: users.sessionVersion });
    if (!row) return null;

    if (primary && policy?.allowed) {
      await tx
        .insert(tenantMemberships)
        .values({
          tenantId: primary.id,
          userId: row.id,
          role: policy.role,
          designation: designation || null,
        })
        .onConflictDoNothing({ target: [tenantMemberships.tenantId, tenantMemberships.userId] });

      if (policy.tenantInviteId) {
        await tx
          .update(tenantInvites)
          .set({ status: "accepted" })
          .where(eq(tenantInvites.id, policy.tenantInviteId));
      }

      await tx.insert(activityLogs).values({
        tenantId: primary.id,
        actorId: row.id,
        action: `joined workspace ${primary.name}`,
        entityType: "tenant",
        entityId: primary.id,
      });
    }

    return row;
  });
  if (!created) return { errors: { email: ["An account with this email already exists"] }, values };

  await startSession({ id: created.id, email, sessionVersion: created.sessionVersion });
  await sendVerificationEmail({ id: created.id, email, name });
  redirect(safeNext(formData.get("next")));
}

// ---------------- FORGOT PASSWORD ----------------
// Always the same answer, whether or not the account exists, and the email
// is sent after the response, so the timing doesn't tell either.

const ForgotSchema = z.object({ email: z.email("Enter a valid email address").max(254).trim().toLowerCase() });
const FORGOT_DONE = "If an account exists for that email, we've sent a link. Check your inbox (and spam folder).";

export async function forgotPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const values = { email: String(formData.get("email") ?? "") };
  if (!(await verifyTurnstile(formData))) return { message: BOT_CHECK_MESSAGE, values };
  const parsed = ForgotSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };
  const { email } = parsed.data;

  // Per address and per email (so nobody can flood someone's inbox)
  const byIp = await rateLimit("forgotPasswordIp", await getClientIp());
  if (!byIp.ok) return { message: byIp.message, values };
  const byEmail = await rateLimit("forgotPasswordEmail", email);
  if (!byEmail.ok) return { success: FORGOT_DONE }; // same answer: don't reveal anything

  const [user] = await db.select({ id: users.id, email: users.email, disabled: users.disabled }).from(users).where(eq(users.email, email));
  // Disabled accounts can't reset their password
  if (user && !user.disabled) {
    await logSecurityEvent({ type: "reset_requested", userId: user.id, email, detail: "Password reset link requested" });
    sendResetEmailLater(user);
  } else {
    // Similar work for an unknown email (one write), so it takes about as long
    await logSecurityEvent({ type: "reset_requested", email, detail: user ? "Refused: account disabled" : "No such account" });
  }
  return { success: FORGOT_DONE };
}

// ---------------- RESET PASSWORD (from the emailed link) ----------------

const ResetSchema = z
  .object({ token: z.string().max(200), password: NewPasswordSchema, confirmPassword: z.string().max(200) })
  .refine((d) => d.password === d.confirmPassword, { message: "Passwords don't match", path: ["confirmPassword"] });

export async function resetPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = ResetSchema.safeParse({
    token: formData.get("token"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };

  const limit = await rateLimit("resetPassword", await getClientIp());
  if (!limit.ok) return { message: limit.message };

  const found = await findEmailToken(parsed.data.token, ["reset"]);
  if (!found.ok) return { message: "This reset link has expired or was already used. Ask for a new one." };
  const [user] = await db.select().from(users).where(eq(users.id, found.userId));
  if (!user || user.disabled) return { message: "This account can't reset its password. Please contact your lab admin." };

  const leaked = await leakedPasswordError(parsed.data.password, user.email);
  if (leaked) return { errors: { password: [leaked] } };

  const passwordHash = await hashPassword(parsed.data.password);
  // One transaction: use up the token (refused if another request used it
  // first), use up EVERY reset token of this user, change the password,
  // and raise the session version (logs out every device).
  const changed = await db.transaction(async (tx) => {
    if (!(await consumeEmailToken(found.id, tx))) return false;
    await tx
      .update(emailTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(emailTokens.userId, user.id), eq(emailTokens.purpose, "reset"), isNull(emailTokens.usedAt)));
    await tx
      .update(users)
      .set({
        passwordHash,
        mustChangePassword: false,
        sessionVersion: sql`${users.sessionVersion} + 1`,
        // Clicking a link sent to the address proves the address works
        emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
      })
      .where(eq(users.id, user.id));
    await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
    return true;
  });
  if (!changed) return { message: "This reset link has expired or was already used. Ask for a new one." };

  await logSecurityEvent({ type: "reset_completed", userId: user.id, email: user.email, detail: "Password reset with an emailed link" });
  sendNoticeLater(user.email, "Your password was changed", [
    "The password for your account was just reset, and every device was logged out.",
    "If this wasn't you, reset your password again right away and tell your lab admin.",
  ]);
  redirect("/login?reset=1");
}

// ---------------- LOGOUT ----------------

export async function logout() {
  // Mark this device's session as ended, so the devices list is accurate
  const session = await getSession();
  if (session) {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, session.sid), eq(sessions.userId, session.userId)));
  }
  await deleteSession();
  redirect("/login");
}
