// =============================================================
// FEATURE CONFIG — which optional features are switched on.
//
// Every feature that needs an outside key (email, Turnstile, 2FA key,
// push, cron secret) follows the same rule:
//   • in development and in the tests it works WITHOUT real keys,
//     using a local fallback ("outbox" or "mock" mode);
//   • on the live site with the key missing it turns itself OFF
//     cleanly (never crashes, never locks anyone out), and the admin
//     Setup checklist shows it as "Not configured".
//
// These functions only check whether a variable EXISTS. The checklist
// never shows a value.
// =============================================================

const has = (name: string) => !!process.env[name]?.trim();

export const isProduction = () => process.env.NODE_ENV === "production";

// ---------- APP_URL: the ONLY source of absolute links ----------
// Links in emails, the calendar feed and push notifications are built from
// APP_URL, never from the request's Host header (an attacker can send any
// Host header and would otherwise get password-reset links pointing at
// their own site).
export function appUrl(): string | null {
  const value = process.env.APP_URL?.trim();
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
    } catch {
      // fall through: an invalid APP_URL counts as missing
    }
    return null;
  }
  // Development: the local dev server
  return isProduction() ? null : "http://localhost:3000";
}

// Turn a path like "/tasks/1" into an absolute link, or null without APP_URL
export function absoluteUrl(path: string) {
  const base = appUrl();
  return base ? base + (path.startsWith("/") ? path : `/${path}`) : null;
}

// ---------- Email ----------
// "smtp"   → really send (SMTP_* and EMAIL_FROM set)
// "outbox" → write to the email_outbox table + server log (development, tests)
// "off"    → live site without SMTP settings: nothing is sent
export type EmailMode = "smtp" | "outbox" | "off";
export function emailMode(): EmailMode {
  const smtp = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "EMAIL_FROM"].every(has);
  if (smtp && appUrl()) return "smtp";
  if (process.env.EMAIL_MODE === "outbox" || !isProduction()) return "outbox";
  return "off";
}
// Email verification is only enforced when emails can actually arrive
export const emailEnabled = () => emailMode() !== "off";

// ---------- Cloudflare Turnstile (bot check) ----------
// "real" → keys set; "mock" → TURNSTILE_MODE=mock (tests); "off" → skipped
export type TurnstileMode = "real" | "mock" | "off";
export function turnstileMode(): TurnstileMode {
  if (process.env.TURNSTILE_MODE === "mock") return "mock";
  if (has("NEXT_PUBLIC_TURNSTILE_SITE_KEY") && has("TURNSTILE_SECRET_KEY")) return "real";
  return "off";
}

// ---------- Two-step login ----------
// The secret is encrypted with TOTP_ENCRYPTION_KEY. In development a key is
// derived from SESSION_SECRET instead, so it works out of the box. On the
// live site without the key, 2FA is unavailable AND not required.
export const totpAvailable = () => has("TOTP_ENCRYPTION_KEY") || !isProduction();
export const admin2faRequired = () => totpAvailable() && process.env.REQUIRE_ADMIN_2FA !== "false";

// ---------- Push notifications ----------
export type PushMode = "real" | "outbox" | "off";
export function pushMode(): PushMode {
  if (process.env.WEB_PUSH_MODE === "outbox") return "outbox";
  if (["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"].every(has)) return "real";
  return "off";
}

// ---------- Setup checklist (admin dashboard + /admin/settings) ----------
export type ChecklistItem = { key: string; label: string; configured: boolean; note: string; docs: string };

const DOCS = "DEPLOY.md → Optional services setup";
export function setupChecklist(): ChecklistItem[] {
  return [
    { key: "app-url", label: "Site address (APP_URL)", configured: has("APP_URL"), note: "Needed for links in emails, the calendar feed and push.", docs: `${DOCS} → APP_URL` },
    { key: "email", label: "Email (SMTP)", configured: emailMode() === "smtp", note: "Without it: no emails, and email verification is not enforced.", docs: `${DOCS} → Email` },
    { key: "turnstile", label: "Bot check (Cloudflare Turnstile)", configured: turnstileMode() === "real", note: "Without it: sign-up and forgot-password have no bot check.", docs: `${DOCS} → Turnstile` },
    { key: "totp", label: "Two-step login key", configured: has("TOTP_ENCRYPTION_KEY"), note: "Without it: two-step login is unavailable and not required for admins.", docs: `${DOCS} → Secrets` },
    { key: "push", label: "Push notifications (VAPID)", configured: pushMode() === "real", note: "Without it: phone/desktop notifications are hidden.", docs: `${DOCS} → Push` },
    { key: "cron", label: "Daily digest (CRON_SECRET)", configured: has("CRON_SECRET"), note: "Without it: digest emails are never sent.", docs: `${DOCS} → Secrets` },
  ];
}
