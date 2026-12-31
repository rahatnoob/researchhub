// The "Resend link" button on /verify-email (at most 3 per hour)
"use server";

import { requireUser } from "@/lib/auth";
import { sendVerificationEmail } from "@/lib/account-emails";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";

export async function resendVerification(): Promise<FormState> {
  const user = await requireUser({ allowUnverified: true });
  if (user.emailVerified) return { success: "Your email is already verified." };
  const limit = await rateLimit("resendVerification", user.id, user.id);
  if (!limit.ok) return { message: limit.message };
  const sent = await sendVerificationEmail(user);
  if (!sent.ok) return { message: "We couldn't send the email just now. Please try again in a few minutes." };
  return { success: `We've sent a new link to ${user.email}.` };
}
