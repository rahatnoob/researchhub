// TWO-STEP SETUP actions (/account/two-step).
"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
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
import { hasAnyActiveTenantAdminRole } from "@/lib/tenant-core";
import {
  checkTotp,
  decryptTotpSecret,
  encryptTotpSecret,
  generateRecoveryCodes,
  hashRecoveryCode,
  newTotpSecret,
} from "@/lib/totp";

const OPTIONS = { allowTwoStepSetup: true } as const;

export async function startTwoStepSetup(): Promise<FormState> {
  const user = await requireUser(OPTIONS);
  if (!totpAvailable()) return { message: "Two-step login isn't available on this site yet." };
  if (user.totpEnabled) return { message: "Two-step login is already on." };
  await db
    .update(users)
    .set({ totpSecret: encryptTotpSecret(newTotpSecret()) })
    .where(and(eq(users.id, user.id), isNull(users.totpEnabledAt)));
  revalidatePath("/account/two-step");
  return { success: "Scan the QR code with your app." };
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
    "If this wasn't you, contact support right away.",
  ]);
  return { success: "Two-step login is on.", codes };
}

const DisableSchema = z.object({ password: z.string().min(1, "Enter your password").max(200), code: z.string().trim().min(1, "Enter a code").max(20) });

export async function disableTwoStep(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(OPTIONS);
  const mustKeep = admin2faRequired() && (user.isSuperAdmin || (await hasAnyActiveTenantAdminRole(user.id)));
  if (mustKeep) return { message: "Admins must keep two-step login on." };

  const parsed = DisableSchema.safeParse({ password: formData.get("password"), code: formData.get("code") });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };
  const limit = await rateLimit("twoStepSetup", user.id, user.id);
  if (!limit.ok) return { message: limit.message };

  const [row] = await db.select().from(users).where(eq(users.id, user.id));
  if (!row?.totpSecret || !row.totpEnabledAt) return { message: "Two-step login is already off." };
  if (!(await checkPassword(parsed.data.password, row.passwordHash))) return { errors: { password: ["That isn't your password"] } };
  const step = checkTotp(decryptTotpSecret(row.totpSecret), parsed.data.code);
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
    "If this wasn't you, change your password right away.",
  ]);
  return { success: "Two-step login is off." };
}

export async function regenerateRecoveryCodes(_prev: ConfirmState, formData: FormData): Promise<ConfirmState> {
  const user = await requireUser(OPTIONS);
  const parsed = DisableSchema.safeParse({ password: formData.get("password"), code: formData.get("code") });
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors };
  const limit = await rateLimit("twoStepSetup", user.id, user.id);
  if (!limit.ok) return { message: limit.message };

  const [row] = await db.select().from(users).where(eq(users.id, user.id));
  if (!row?.totpSecret || !row.totpEnabledAt) return { message: "Turn on two-step login first." };
  if (!(await checkPassword(parsed.data.password, row.passwordHash))) {
    return { errors: { password: ["That isn't your password"] } };
  }
  const step = checkTotp(decryptTotpSecret(row.totpSecret), parsed.data.code);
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
    await logSecurityEvent({ type: "totp_failed", userId: user.id, email: user.email, detail: "Wrong code when regenerating recovery codes" });
    return { errors: { code: ["That code isn't right (or was already used)."] } };
  }

  const codes = generateRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id));
    await tx.insert(recoveryCodes).values(codes.map((c) => ({ userId: user.id, codeHash: hashRecoveryCode(c) })));
  });

  await logSecurityEvent({ type: "totp_enabled", userId: user.id, email: user.email, detail: "Regenerated recovery codes" });
  return { success: "New recovery codes generated. Old codes no longer work.", codes };
}
