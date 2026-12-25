// =============================================================
// SESSION = "who is logged in on this browser"
// After login we put a signed token (a JWT) inside a cookie.
// The token holds the user's id and their "session version". It is
// signed with SESSION_SECRET, so nobody can fake or edit it.
// The version lets us log a user out everywhere: when the number in the
// database goes up, every older cookie stops working (see src/lib/auth.ts).
// =============================================================

import "server-only"; // build error if this file is ever imported in the browser
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";

const isProduction = process.env.NODE_ENV === "production";

// In production the name starts with "__Host-". Browsers then only accept the
// cookie if it is Secure, has Path=/ and no Domain, so another subdomain
// can't plant or overwrite it. (Plain "session" in dev, where there's no HTTPS.)
export const SESSION_COOKIE = isProduction ? "__Host-session" : "session";
const SESSION_DAYS = 7;

const secret = process.env.SESSION_SECRET;
if (!secret) {
  throw new Error("SESSION_SECRET is missing. Add it to your .env file (see .env.example).");
}
const key = new TextEncoder().encode(secret);

// sid = the id of this login's row in the `sessions` table ("Your devices")
export type SessionPayload = { userId: string; version: number; sid: string };

// Turn { userId, version } into a signed token string
async function encrypt(payload: SessionPayload) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(key);
}

// Check a token string. Returns { userId, version } if valid, otherwise null.
export async function decrypt(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    if (typeof payload.userId !== "string" || typeof payload.sid !== "string") return null;
    // Cookies from before the `sessions` table existed have no session id: they no longer work (log in again once)
    return { userId: payload.userId, version: typeof payload.version === "number" ? payload.version : 0, sid: payload.sid };
  } catch {
    return null; // expired, edited, or signed with a different secret
  }
}

// Writes the login cookie. Called by startSession() in src/lib/devices.ts
// after a login or registration, and after a password change (with the
// new version and the SAME session id, so this browser stays logged in).
export async function createSession(userId: string, version: number, sid: string) {
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const token = await encrypt({ userId, version, sid });
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true, // JavaScript in the browser can't read it (protects against XSS)
    secure: isProduction, // HTTPS only once deployed
    sameSite: "lax", // not sent on cross-site form posts (protects against CSRF)
    path: "/",
    expires,
  });
}

// Read the current browser's session (or null if not logged in)
export async function getSession() {
  const cookieStore = await cookies();
  return decrypt(cookieStore.get(SESSION_COOKIE)?.value);
}

// Called on logout
export async function deleteSession() {
  const cookieStore = await cookies();
  // Deleting a __Host- cookie needs the same Secure + Path=/ it was set with
  cookieStore.set(SESSION_COOKIE, "", { httpOnly: true, secure: isProduction, sameSite: "lax", path: "/", maxAge: 0 });
}

// ---------- "Pending" two-step login ----------
// After the right password, a user with two-step login gets this short-lived
// signed cookie instead of a session. /login/two-step reads it, and only a
// correct code turns it into a real session. `pid` identifies this one
// pending login, so its wrong-code counter can't be reset by the browser.
export const PENDING_COOKIE = isProduction ? "__Host-pending-login" : "pending-login";
const PENDING_MINUTES = 5;

export type PendingLogin = { userId: string; pid: string; next: string };

export async function createPendingLogin(userId: string, next: string) {
  const pid = crypto.randomUUID();
  const token = await new SignJWT({ userId, pid, next, purpose: "pending-2fa" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${PENDING_MINUTES}m`)
    .sign(key);
  (await cookies()).set(PENDING_COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: PENDING_MINUTES * 60,
  });
}

export async function getPendingLogin(): Promise<PendingLogin | null> {
  const token = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    // `purpose` stops a session cookie being used as a pending cookie and vice versa
    if (payload.purpose !== "pending-2fa" || typeof payload.userId !== "string" || typeof payload.pid !== "string") return null;
    return { userId: payload.userId, pid: payload.pid, next: typeof payload.next === "string" ? payload.next : "/dashboard" };
  } catch {
    return null;
  }
}

export async function deletePendingLogin() {
  (await cookies()).set(PENDING_COOKIE, "", { httpOnly: true, secure: isProduction, sameSite: "lax", path: "/", maxAge: 0 });
}
