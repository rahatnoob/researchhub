// =============================================================
// DATA ACCESS LAYER for auth
// Every page and server action asks THESE functions who the user
// is and whether they're allowed in. Never trust the browser.
//
//   const user = await requireUser();        // any logged-in user
//   const superAdmin = await requireSuperAdmin(); // /platform/* only
//   (Tenant-scoped roles live in src/lib/tenant.ts: requireTenantRole)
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
import { hasAnyActiveTenantAdminRole } from "./tenant-core";

export type Role = (typeof USER_ROLES)[number];

// A "gate" is something the user must do before using the app:
//   password  → an admin reset their password: choose a new one (/account)
//   verify    → confirm their email address first (/verify-email)
//   two-step  → admins & super-admins must set up two-step login (/account/two-step)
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
  isSuperAdmin: boolean;
  designation: string | null;
  mustChangePassword: boolean;
  sessionVersion: number;
  sessionId: string;
  emailVerified: boolean;
  totpEnabled: boolean;
  gate: Gate | null;
};

const LAST_SEEN_EVERY_MS = 10 * 60 * 1000;

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await getSession();
  if (!session) return null;

  const [row] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isSuperAdmin: users.isSuperAdmin,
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

  if (!row || row.disabled || row.sessionVersion !== session.version || row.revokedAt) return null;

  if (Date.now() - row.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS) {
    after(() => db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, session.sid)));
  }

  const emailVerified = !!row.emailVerifiedAt;
  const totpEnabled = !!row.totpEnabledAt;
  let requiresTwoStep = false;
  if (!totpEnabled && admin2faRequired()) {
    requiresTwoStep = row.isSuperAdmin || (await hasAnyActiveTenantAdminRole(row.id));
  }
  const gate: Gate | null = row.mustChangePassword
    ? "password"
    : !emailVerified && emailEnabled()
      ? "verify"
      : requiresTwoStep
        ? "two-step"
        : null;

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    isSuperAdmin: row.isSuperAdmin,
    designation: row.designation,
    mustChangePassword: row.mustChangePassword,
    sessionVersion: row.sessionVersion,
    sessionId: session.sid,
    emailVerified,
    totpEnabled,
    gate,
  };
});

export type RequireOptions = { allowPasswordChange?: boolean; allowUnverified?: boolean; allowTwoStepSetup?: boolean };

function gateAllowed(gate: Gate, options?: RequireOptions) {
  if (gate === "password") return !!options?.allowPasswordChange;
  if (gate === "verify") return !!options?.allowUnverified;
  return !!options?.allowTwoStepSetup;
}

export async function requireUser(options?: RequireOptions): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    if (await getSession()) redirect("/api/auth/clear-session");
    redirect("/login");
  }
  if (user.gate && !gateAllowed(user.gate, options)) redirect(GATE_PAGES[user.gate]);
  return user;
}

export async function requireSuperAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.isSuperAdmin) {
    const path = (await headers()).get("x-pathname") ?? "an action";
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: `super-admin only: ${path}` });
    redirect("/forbidden");
  }
  return user;
}

export function gateError(user: CurrentUser) {
  if (user.gate === "password") return "Change your password first.";
  if (user.gate === "verify") return "Verify your email address first.";
  if (user.gate === "two-step") return "Set up two-step login first.";
  return null;
}
