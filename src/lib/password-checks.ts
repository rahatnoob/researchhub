// =============================================================
// NEW-PASSWORD CHECKS that need the server: the leaked-password check,
// with the "API unreachable" case written to the security log.
// (The basic rules, length/letter/number, are NewPasswordSchema in passwords.ts.)
// =============================================================

import "server-only";
import { PWNED_MESSAGE, isPasswordPwned } from "./pwned";
import { logSecurityEvent } from "./security-log";

// Returns an error message for the form, or null if the password is fine
export async function leakedPasswordError(password: string, email?: string) {
  const result = await isPasswordPwned(password);
  if (result.breached) return PWNED_MESSAGE;
  if (!result.checked && (process.env.PWNED_CHECK ?? "on") === "on") {
    // Fail open: allow the password, but record that it wasn't checked
    await logSecurityEvent({ type: "pwned_check_unavailable", email, detail: "Leaked-password check unreachable; password allowed" });
  }
  return null;
}
