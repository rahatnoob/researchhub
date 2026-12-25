// =============================================================
// DATA ACCESS LAYER for auth
// Every page and server action asks THESE functions who the user
// is and whether they're allowed in. Never trust the browser.
//
//   const user = await requireUser();               // any logged-in user
//   const admin = await requireRole("admin");       // admins only
//   const u = await requireRole("admin", "supervisor");
// =============================================================

import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users, type USER_ROLES } from "@/db/schema";
import { admin2faRequired, emailEnabled } from "./config";
import { logSecurityEvent } from "./security-log";
import { getSession } from "./session";

export type Role = (typeof USER_ROLES)[number];

// A "gate" is something the user must do before using the app:
//   password  → an admin reset their password: choose a new one (/account)
//   verify    → confirm their email address first (/verify-email)
//   two-step  → admins must set up two-step login (/account/two-step)
export type Gate = "password" | "verify" | "two-step";
export const GATE_PAGES: Record<Gate, string> = {
  password: "/account",
  verify: "/verify-email",
  "two-step": "/account/two-step",
};

// The safe "public" shape of a user. Never includes passwordHash or the 2FA secret.
export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  designation: string | null;
  mustChangePassword: boolean; // after an admin reset: must pick a new password first
  sessionVersion: number;
  sessionId: string; // this browser's row in `sessions`
  emailVerified: boolean;
  totpEnabled: boolean;
  gate: Gate | null;
};

const LAST_SEEN_EVERY_MS = 10 * 60 * 1000;

// `cache` means: if several components ask in the same request,
// we only hit the database once.
// The same single query also checks that the session is still valid:
// the account isn't disabled, the cookie's session version matches
// the database (it goes up on password change, admin reset, disable and
// "Log out of all devices"), and this device's session row exists and
// wasn't logged out. So revoking sessions costs no extra query.
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await getSession();
  if (!session) return null;

  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      designation: users.designation,
      mustChangePassword: users.mustChangePassword,
      sessionVersion: users.sessionVersion,
      disabled: users.disabled,
      emailVerifiedAt: users.emailVerifiedAt,
      totpEnabledAt: users.totpEnabledAt,
      revokedAt: sessions.revokedAt,
      lastSeenAt: sessions.lastSeenAt,
    })
    .from(users)
    .innerJoin(sessions, and(eq(sessions.id, session.sid), eq(sessions.userId, users.id)))
    .where(eq(users.id, session.userId));

  // Deleted, disabled, logged out everywhere, or this device logged out → logged out
  if (!row || row.disabled || row.sessionVersion !== session.version || row.revokedAt) return null;

  // "Last active" on the devices list: written at most every 10 minutes,
  // after the response, so normal page loads don't wait for it
  if (Date.now() - row.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS) {
    after(() => db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, session.sid)));
  }

  const emailVerified = !!row.emailVerifiedAt;
  const totpEnabled = !!row.totpEnabledAt;
  const gate: Gate | null = row.mustChangePassword
    ? "password"
    : !emailVerified && emailEnabled()
      ? "verify"
      : row.role === "admin" && !totpEnabled && admin2faRequired()
        ? "two-step"
        : null;

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    designation: row.designation,
    mustChangePassword: row.mustChangePassword,
    sessionVersion: row.sessionVersion,
    sessionId: session.sid,
    emailVerified,
    totpEnabled,
    gate,
  };
});

// Which gates a page/action lets through. Only the gate's own page opts in:
//   /account (+ actions)          → allowPasswordChange
//   /verify-email (+ actions)     → allowUnverified
//   /account/two-step (+ actions) → allowTwoStepSetup
// The app layout passes all three (it only draws the sidebar).
type RequireOptions = { allowPasswordChange?: boolean; allowUnverified?: boolean; allowTwoStepSetup?: boolean };

function gateAllowed(gate: Gate, options?: RequireOptions) {
  if (gate === "password") return !!options?.allowPasswordChange;
  if (gate === "verify") return !!options?.allowUnverified;
  return !!options?.allowTwoStepSetup;
}

// Use at the top of any page/action that needs a logged-in user
export async function requireUser(options?: RequireOptions): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    // A valid cookie but no matching user (account deleted, or the database
    // was reseeded) would make the proxy and this function bounce the browser
    // between /login and /dashboard forever. So we clear the cookie first.
    // The same happens for a disabled account or a revoked session.
    if (await getSession()) redirect("/api/auth/clear-session");
    redirect("/login");
  }
  // Gates: every page and action sends the user to the gate's page until
  // it's done. This doesn't depend on which address a request was posted to.
  if (user.gate && !gateAllowed(user.gate, options)) redirect(GATE_PAGES[user.gate]);
  return user;
}

// Use when only certain roles may enter
export async function requireRole(...allowed: Role[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (!allowed.includes(user.role)) {
    // Recorded in the security log (only on refusal, so allowed requests pay nothing)
    const path = (await headers()).get("x-pathname") ?? "an action";
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: `${allowed.join("/")} only: ${path}` });
    redirect("/forbidden");
  }
  return user;
}

// For route handlers (which can't redirect to the gate page): a 403 message, or null
export function gateError(user: CurrentUser) {
  if (user.gate === "password") return "Change your password first.";
  if (user.gate === "verify") return "Verify your email address first.";
  if (user.gate === "two-step") return "Set up two-step login first.";
  return null;
}
