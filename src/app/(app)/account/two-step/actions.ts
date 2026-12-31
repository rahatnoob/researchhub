// =============================================================
// TWO-STEP SETUP actions (/account/two-step). Always the logged-in
// user's OWN account; ids never come from the form.
//   startTwoStepSetup – needs the password; makes a new secret (stored
//                       encrypted, not active yet) and shows it ONCE
//   confirmTwoStep    – check a code, switch it on, return 10 recovery codes ONCE
//   disableTwoStep    – needs the password AND a code; admins can't while required
// =============================================================
"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { z } from "zod";
import { db } from "@/db";
import { recoveryCodes, users } from "@/db/schema";
import { sendNoticeLater } from "@/lib/account-emails";
import { requireUser } from "@/lib/auth";
import { admin2faRequired, totpAvailable } from "@/lib/config";
import type { FormState } from "@/lib/form-state";
import { checkPassword } from "@/lib/passwords";
import { rateLimit } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { getSettings } from "@/lib/settings";
import {
  checkTotp,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  newTotpSecret,
  totpUri,
} from "@/lib/totp";

const OPTIONS = { allowTwoStepSetup: true } as const;

// What the page needs to show for step 1: the QR picture and the key
export type SetupState = (FormState & { setup?: { qr: string; key: string } }) | undefined;

// The key goes only to the browser that just typed the password. The page never
// shows a stored key, so someone using a stolen session (or an unlocked
// computer) can't switch two-step login on with their own phone.
export async function startTwoStepSetup(_prev: SetupState, formData: FormData): Promise<SetupState> {
  const user = await requireUser(OPTIONS);
  if (!totpAvailable()) return { message: "Two-step login isn't available on this site yet." };
  if (user.totpEnabled) return { message: "Two-step login is already on." };
  const password = z.string().min(1).max(200).safeParse(formData.get("currentPassword"));
  if (!password.success) return { errors: { currentPassword: ["Enter your current password"] } };
  const limit = await rateLimit("twoStepStart", user.id, user.id);
  if (!limit.ok) return { message: limit.message };
  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (!row || !(await checkPassword(password.data, row.passwordHash))) {
    return { errors: { currentPassword: ["That isn't your current password"] } };
  }

  const secret = newTotpSecret();
  const saved = await db
    .update(users)
    .set({ totpSecret: encryptTotpSecret(secret) })
    .where(and(eq(users.id, user.id), isNull(users.totpEnabledAt)))
    .returning({ id: users.id });
  if (!saved.length) return { message: "Two-step login is already on." };
  const { labName } = await getSettings();
  // The QR code is made on the server as a PNG "data:" image (the CSP allows data: images)
  const qr = await QRCode.toDataURL(totpUri(secret, user.email, labName), { margin: 1, width: 200 });
  return { setup: { qr, key: secret.match(/.{1,4}/g)?.join(" ") ?? secret } };
}

export type ConfirmState = (FormState & { codes?: string[] }) | undefined;

export async function confirmTwoStep(_prev: ConfirmState, formData: FormData): Promise<ConfirmState> {
  const user = await requireUser(OPTIONS);
  const code = z.string().trim().max(20).safeParse(formData.get("code"));
  if (!code.success) return { errors: { code: ["Enter the 6-digit code"] } };
  const limit = await rateLimit("twoStepSetup", user.id, user.id);
  if (!limit.ok) return { message: limit.message };

  const [row] = await db.select({ secret: users.totpSecret, enabled: users.totpEnabledAt }).from(users).where(eq(users.id, user.id));
  if (!row?.secret || row.enabled) return { message: "Start the setup again." };
  const step = checkTotp(decryptTotpSecret(row.secret), code.data);
  if (step === null) return { errors: { code: ["That code isn't right. Check the time on your phone and try the newest code."] } };

  const codes = generateRecoveryCodes();
  // Switch on + store the recovery code hashes together. The isNull check
  // means a second, racing confirm can't create a second set of codes.
  const enabled = await db.transaction(async (tx) => {
    const done = await tx
      .update(users)
      .set({ totpEnabledAt: new Date(), totpLastStep: step })
      .where(and(eq(users.id, user.id), isNull(users.totpEnabledAt)))
      .returning({ id: users.id });
    if (!done.length) return false;
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id));
    await tx.insert(recoveryCodes).values(codes.map((c) => ({ userId: user.id, codeHash: hashRecoveryCode(c) })));
    return true;
  });
  if (!enabled) return { message: "Two-step login is already on." };

  await logSecurityEvent({ type: "totp_enabled", userId: user.id, email: user.email, detail: "Two-step login turned on" });
  sendNoticeLater(user.email, "Two-step login is on", [
    "Two-step login was turned on for your account. From now on, logging in needs a code from your authenticator app.",
    "If this wasn't you, contact your lab admin right away.",
  ]);
  // No revalidatePath here: the page must keep showing the codes until the
  // user clicks "Done". They're returned this ONE time and only hashes are kept.
  return { success: "Two-step login is on.", codes };
}

const DisableSchema = z.object({ password: z.string().min(1, "Enter your password").max(200), code: z.string().trim().min(1, "Enter a code").max(20) });

export async function disableTwoStep(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(OPTIONS);
  if (user.role === "admin" && admin2faRequired()) return { message: "Admins must keep two-step login on." };
  const parsed = DisableSchema.safeParse({ password: formData.get("password"), code: formData.get("code") });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };
  const limit = await rateLimit("twoStepSetup", user.id, user.id);
  if (!limit.ok) return { message: limit.message };

  const [row] = await db.select().from(users).where(eq(users.id, user.id));
  if (!row?.totpSecret || !row.totpEnabledAt) return { message: "Two-step login is already off." };
  if (!(await checkPassword(parsed.data.password, row.passwordHash))) return { errors: { password: ["That isn't your password"] } };
  const step = checkTotp(decryptTotpSecret(row.totpSecret), parsed.data.code);
  // The same replay rule as at login
  const ok =
    step !== null &&
    (
      await db
        .update(users)
        .set({ totpLastStep: step })
        .where(and(eq(users.id, user.id), sql`coalesce(${users.totpLastStep}, -1) < ${step}`))
        .returning({ id: users.id })
    ).length === 1;
  if (!ok) {
    await logSecurityEvent({ type: "totp_failed", userId: user.id, email: user.email, detail: "Wrong code when turning two-step login off" });
    return { errors: { code: ["That code isn't right (or was already used)."] } };
  }

  await db.batch([
    db.update(users).set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null }).where(eq(users.id, user.id)),
    db.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id)),
  ]);
  await logSecurityEvent({ type: "totp_disabled", userId: user.id, email: user.email, detail: "Two-step login turned off" });
  sendNoticeLater(user.email, "Two-step login is off", [
    "Two-step login was turned off for your account. Logging in now needs only your password.",
    "If this wasn't you, change your password and contact your lab admin.",
  ]);
  // No revalidatePath: the form stays on screen to show the result
  return { success: "Two-step login is off." };
}
