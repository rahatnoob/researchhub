// =============================================================
// RATE LIMITS — "at most N times per time window" for risky actions.
//
//   const limit = await rateLimit("comment", user.id);
//   if (!limit.ok) return { message: limit.message };
//
// Each "action + who" has ONE row in rate_limits, updated with a single
// upsert (insert-or-update) that also returns the new count, so a check
// costs one database round-trip. A "fixed window" means the count starts
// again at 0 when a new window (e.g. a new hour) begins.
// =============================================================

import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { rateLimits } from "@/db/schema";
import { logSecurityEvent } from "./security-log";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// The limits from the plan. `env` names an optional environment variable that
// overrides `max` (the e2e tests use it to make limits easy to reach).
export const LIMITS = {
  register: { max: 5, windowMs: HOUR, env: "RATE_LIMIT_REGISTER", what: "sign-ups" },
  invite: { max: 30, windowMs: HOUR, env: "RATE_LIMIT_INVITE", what: "invites" },
  comment: { max: 30, windowMs: 10 * MINUTE, env: "RATE_LIMIT_COMMENT", what: "comments" },
  upload: { max: 20, windowMs: HOUR, env: "RATE_LIMIT_UPLOAD", what: "uploads" },
  zotero: { max: 600, windowMs: MINUTE, env: "RATE_LIMIT_ZOTERO", what: "Zotero storage operations" },
  search: { max: 60, windowMs: MINUTE, env: "RATE_LIMIT_SEARCH", what: "searches" },
  live: { max: 240, windowMs: MINUTE, env: "RATE_LIMIT_LIVE", what: "live update checks" },
  settings: { max: 60, windowMs: HOUR, env: "RATE_LIMIT_SETTINGS", what: "settings changes" },
  // Account emails
  resendVerification: { max: 3, windowMs: HOUR, env: "RATE_LIMIT_RESEND", what: "verification emails" },
  forgotPasswordIp: { max: 10, windowMs: HOUR, env: "RATE_LIMIT_FORGOT_IP", what: "password reset requests" },
  forgotPasswordEmail: { max: 3, windowMs: HOUR, env: "RATE_LIMIT_FORGOT_EMAIL", what: "password reset requests" },
  resetPassword: { max: 10, windowMs: HOUR, env: "RATE_LIMIT_RESET", what: "password reset attempts" },
  changeEmail: { max: 5, windowMs: HOUR, env: "RATE_LIMIT_CHANGE_EMAIL", what: "email change requests" },
  testEmail: { max: 5, windowMs: HOUR, env: "RATE_LIMIT_TEST_EMAIL", what: "test emails" },
  // Two-step codes: per user (any login attempt), and per pending login.
  // The pending limit counts WRONG codes only: the 5th wrong one ends that login.
  twoStep: { max: 20, windowMs: 15 * MINUTE, env: "RATE_LIMIT_TWO_STEP", what: "two-step code attempts" },
  twoStepWrong: { max: 4, windowMs: 10 * MINUTE, env: "RATE_LIMIT_TWO_STEP_WRONG", what: "wrong two-step codes" },
  twoStepSetup: { max: 20, windowMs: HOUR, env: "RATE_LIMIT_TWO_STEP_SETUP", what: "two-step setup attempts" },
  // Notifications, mentions and the calendar feed
  instantEmail: { max: 20, windowMs: HOUR, env: "RATE_LIMIT_INSTANT_EMAIL", what: "notification emails" },
  mentionLookup: { max: 120, windowMs: MINUTE, env: "RATE_LIMIT_MENTION", what: "name lookups" },
  pushSubscribe: { max: 20, windowMs: HOUR, env: "RATE_LIMIT_PUSH", what: "notification sign-ups" },
  calendarFeed: { max: 60, windowMs: HOUR, env: "RATE_LIMIT_CALENDAR", what: "calendar feed requests" },
  cron: { max: 10, windowMs: HOUR, env: "RATE_LIMIT_CRON", what: "cron calls" },
  // Reference library
  zoteroRefresh: { max: 75, windowMs: HOUR, env: "RATE_LIMIT_ZOTERO_REFRESH", what: "Zotero refreshes" },
  zoteroItem: { max: 60, windowMs: HOUR, env: "RATE_LIMIT_ZOTERO_ITEM", what: "Zotero item syncs" },
  doiLookup: { max: 60, windowMs: HOUR, env: "RATE_LIMIT_DOI", what: "DOI lookups" },
  // A preview and its import count one each, so this allows about 30 imports an hour
  bibImport: { max: 60, windowMs: HOUR, env: "RATE_LIMIT_BIB_IMPORT", what: "BibTeX imports" },
  // Multi-tenant workspaces
  createTenant: { max: 3, windowMs: 24 * HOUR, env: "RATE_LIMIT_CREATE_TENANT", what: "workspace creations" },
  joinTenant: { max: 20, windowMs: HOUR, env: "RATE_LIMIT_JOIN_TENANT", what: "workspace join attempts" },
  // Systematic literature reviews (Phase 2)
  reviewImport: { max: 60, windowMs: HOUR, env: "RATE_LIMIT_REVIEW_IMPORT", what: "review imports" },
  reviewExport: { max: 120, windowMs: HOUR, env: "RATE_LIMIT_REVIEW_EXPORT", what: "review exports" },
  // OpenAlex citation discovery (Phase 5)
  openalexLookup: { max: 60, windowMs: HOUR, env: "RATE_LIMIT_OPENALEX", what: "OpenAlex lookups" },
} as const;

export type LimitName = keyof typeof LIMITS;

function maxFor(name: LimitName) {
  const override = Number(process.env[LIMITS[name].env]);
  return Number.isInteger(override) && override > 0 ? override : LIMITS[name].max;
}

export type RateLimitResult = { ok: true } | { ok: false; message: string; retryAfterSeconds: number };

// `subject` = who is limited: a user id, or an IP address for logged-out actions
// { quiet: true } skips the security log (for limits that are normal, e.g. emails folded into the digest)
export async function rateLimit(
  name: LimitName,
  subject: string,
  userId?: string,
  options?: { quiet?: boolean; tenantId?: string | null },
): Promise<RateLimitResult> {
  const { windowMs, what } = LIMITS[name];
  const max = maxFor(name);
  const now = Date.now();
  const windowStart = now - (now % windowMs); // e.g. the start of this hour
  const key = `${name}:${subject}`;

  // Same window → count + 1. New window → start again at 1.
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.windowStart} = excluded.window_start then ${rateLimits.count} + 1 else 1 end`,
        windowStart: sql`excluded.window_start`,
      },
    })
    .returning({ count: rateLimits.count });

  if (row.count <= max) return { ok: true };

  const retryAfterSeconds = Math.ceil((windowStart + windowMs - now) / 1000);
  // Log only the first refusal in a window, so a flood doesn't flood the log too
  if (row.count === max + 1 && !options?.quiet) {
    await logSecurityEvent({ tenantId: options?.tenantId, type: "rate_limited", userId, detail: `Too many ${what} (${key})` });
  }
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return {
    ok: false,
    retryAfterSeconds,
    message: `You've made too many ${what} for now. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
  };
}

// For route handlers: a 429 "Too Many Requests" response
export function tooManyRequests(result: { message: string; retryAfterSeconds: number }) {
  return Response.json(
    { error: result.message },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
  );
}
