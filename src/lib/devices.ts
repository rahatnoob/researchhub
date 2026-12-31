// =============================================================
// DEVICES — one row in `sessions` per login.
//
//   await startSession(user)    // after a successful login / sign-up
//
// It saves the device (browser + system, IP address), writes the login
// cookie carrying the row's id, and sends a "new sign-in" alert when this
// device + network hasn't been seen for this user in the last 90 days.
// =============================================================

import "server-only";
import { after } from "next/server";
import { headers } from "next/headers";
import { and, eq, gt, isNotNull, lt, or } from "drizzle-orm";
import { db } from "@/db";
import { sessions } from "@/db/schema";
import { renderEmail, sendEmail } from "./email";
import { notify } from "./notify";
import { getClientIp } from "./request-info";
import { logSecurityEvent } from "./security-log";
import { createSession } from "./session";

const DAY = 24 * 60 * 60 * 1000;
const SESSION_DAYS = 7; // same as the cookie in session.ts
const ALERT_WINDOW_DAYS = 90;

// "Chrome on Linux", "Safari on iPhone"... A rough guess from the User-Agent,
// only to help people recognise their own devices.
export function deviceLabel(userAgent: string | null) {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS/.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "A browser";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /CrOS/.test(ua)
              ? "ChromeOS"
              : /Linux/.test(ua)
                ? "Linux"
                : "an unknown system";
  return `${browser} on ${os}`;
}

// The "network" part of an address: the first 3 parts of an IPv4 address,
// or the first 3 groups of an IPv6 one. A phone moving between towers keeps it.
export function networkOf(ip: string) {
  if (ip.includes(":")) return ip.split(":").slice(0, 3).join(":");
  return ip.split(".").slice(0, 3).join(".");
}

export async function startSession(user: { id: string; email: string; sessionVersion: number }) {
  const ip = await getClientIp();
  const userAgent = ((await headers()).get("user-agent") ?? "").slice(0, 300);
  const label = deviceLabel(userAgent);
  const since = new Date(Date.now() - ALERT_WINDOW_DAYS * DAY);

  // Seen this device on this network recently? (One query, before the insert.)
  const recent = await db
    .select({ ip: sessions.ip, label: sessions.deviceLabel })
    .from(sessions)
    .where(and(eq(sessions.userId, user.id), gt(sessions.lastSeenAt, since)));
  const known = recent.some((s) => s.label === label && networkOf(s.ip ?? "") === networkOf(ip));
  // The very first login has nothing to compare with, so it never alerts
  const isNewDevice = recent.length > 0 && !known;

  const [row] = await db
    .insert(sessions)
    .values({ userId: user.id, ip, userAgent, deviceLabel: label })
    .returning({ id: sessions.id });
  await createSession(user.id, user.sessionVersion, row.id);

  after(async () => {
    // Clean-up: sessions revoked more than 30 days ago, or unused for longer than a cookie lives
    await db
      .delete(sessions)
      .where(
        or(
          and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, new Date(Date.now() - 30 * DAY))),
          lt(sessions.lastSeenAt, new Date(Date.now() - SESSION_DAYS * DAY)),
        ),
      );
    if (!isNewDevice) return;
    const when = new Date().toUTCString();
    await logSecurityEvent({ type: "new_device_login", userId: user.id, email: user.email, detail: `${label}, ${ip}` });
    await notify({
      userIds: [user.id],
      actorId: "system",
      message: `New sign-in from ${label}. If this wasn't you, change your password.`,
      link: "/account",
    });
    await sendEmail(
      await renderEmail({
        tenantName: "ResearchHub",
        to: user.email,
        subject: `New sign-in from ${label}`,
        heading: "New sign-in to your account",
        paragraphs: [
          `Someone signed in to your account from ${label} (IP address ${ip}) at ${when}.`,
          "If this was you, you can ignore this email. If it wasn't, reset your password now and log out the other devices from your account page.",
        ],
        button: { label: "Reset my password", path: "/forgot-password" },
      }),
    );
  });
}

// "Log out" one device from the account page
export async function revokeSession(userId: string, sessionId: string) {
  const done = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .returning({ id: sessions.id });
  return done.length === 1;
}
