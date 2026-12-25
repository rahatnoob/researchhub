// =============================================================
// SECURITY LOG — the one place that writes to security_events.
// Admins read it on /admin/security.
//
//   await logSecurityEvent({ type: "login_failed", email, detail: "..." });
//
// Only called on FAILURES (bad login, refused permission, rate limit hit)
// and on admin actions, so a normal successful request never pays for it.
// =============================================================

import "server-only";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { securityEvents, SECURITY_EVENT_TYPES } from "@/db/schema";
import { getClientIp } from "./request-info";

export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

export async function logSecurityEvent(event: {
  type: SecurityEventType;
  userId?: string | null;
  email?: string | null;
  detail?: string;
}) {
  try {
    await db.insert(securityEvents).values({
      type: event.type,
      userId: event.userId ?? null,
      email: event.email ?? null,
      ip: await getClientIp(),
      detail: event.detail?.slice(0, 500) ?? null,
    });
  } catch (err) {
    // Logging must never break the request it describes
    console.error("Could not write security event", err);
  }
}

// For server actions: record a refused permission check, then send the
// user to the "No access" page. Use instead of a bare redirect("/forbidden").
export async function denyAccess(user: { id: string; email?: string } | null, detail: string): Promise<never> {
  await logSecurityEvent({ type: "permission_denied", userId: user?.id, email: user?.email, detail });
  redirect("/forbidden");
}
