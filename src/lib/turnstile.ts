// =============================================================
// BOT CHECK — Cloudflare Turnstile, on register and forgot password.
//
// The browser widget gives the form a token. The server sends it to
// Cloudflare's "siteverify" API before doing any other work.
//   real → keys set (NEXT_PUBLIC_TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY)
//   mock → TURNSTILE_MODE=mock (tests): the token "mock-pass" passes
//   off  → no keys: the check is skipped (shown on the Setup checklist)
// =============================================================

import "server-only";
import { turnstileMode } from "./config";
import { getClientIp } from "./request-info";
import { logSecurityEvent } from "./security-log";

export const TURNSTILE_FIELD = "cf-turnstile-response";
export const MOCK_PASS_TOKEN = "mock-pass";
export const BOT_CHECK_MESSAGE = "The bot check didn't pass. Please try again.";

export async function verifyTurnstile(formData: FormData): Promise<boolean> {
  const mode = turnstileMode();
  if (mode === "off") return true;
  const token = String(formData.get(TURNSTILE_FIELD) ?? "");
  let ok = false;

  if (mode === "mock") {
    ok = token === MOCK_PASS_TOKEN;
  } else if (token && token.length <= 2048) {
    try {
      const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: process.env.TURNSTILE_SECRET_KEY,
          response: token,
          remoteip: await getClientIp(),
        }),
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      const data = (await res.json()) as { success?: boolean };
      ok = data.success === true;
    } catch (err) {
      // Cloudflare unreachable: refuse (fail closed). The user can retry;
      // a bot check that's skipped on errors would be easy to bypass.
      console.error("Turnstile verification failed:", err);
    }
  }

  if (!ok) await logSecurityEvent({ type: "bot_check_failed", detail: "Turnstile token refused" });
  return ok;
}
