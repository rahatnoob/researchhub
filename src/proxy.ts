// =============================================================
// PROXY — runs before every page request.
// 1. A fast first check: is there a valid login cookie?
//      • Not logged in + private page   → send to /login
//      • Logged in + login/register page → send to /dashboard
//    Role checks (admin-only etc.) happen in src/lib/auth.ts, because
//    a user's role can change and must be read from the database.
// 2. A Content Security Policy (CSP) with a fresh random "nonce" per
//    request. The browser then runs only scripts that carry this nonce
//    (Next.js adds it to its own scripts), so injected scripts can't run.
//    Every page is already rendered per request, so this costs no caching.
// 3. Tells pages which path was requested (x-pathname), so requireUser()
//    can send users who must change their password to /account.
// =============================================================

import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, decrypt } from "@/lib/session";

// Logged-out pages. A logged-in visitor is sent from these to /dashboard.
const PUBLIC_PAGES = ["/login", "/register", "/forgot-password"];
// Pages that work logged in OR out: links from emails, join links, and step 2 of logging in
const OPEN_PREFIXES = ["/login/two-step", "/verify-email/", "/reset-password/", "/unsubscribe/", "/join/"];

function contentSecurityPolicy(nonce: string, req: NextRequest) {
  const isDev = process.env.NODE_ENV === "development";
  const host = req.nextUrl.hostname;
  const isLocalhost = host === "localhost" || host === "127.0.0.1";
  // Browsers upload manuscripts straight to Vercel Blob's API in Blob mode
  const blobUpload = process.env.BLOB_READ_WRITE_TOKEN ? " https://vercel.com/api/blob/" : "";
  // Only when Turnstile keys are set. Its script is added by our own nonce'd
  // code, which 'strict-dynamic' already allows, so script-src needs no change.
  const turnstile = !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && process.env.TURNSTILE_MODE !== "mock";
  return [
    "default-src 'self'",
    // 'strict-dynamic' lets the nonce'd Next.js scripts load their own chunks.
    // React needs eval() only in development, for better error messages.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    // Inline styles are allowed: the app sets a few style="" attributes (e.g. progress bars)
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // The service worker (public/sw.js) and the app manifest
    "worker-src 'self'",
    "manifest-src 'self'",
    `connect-src 'self'${blobUpload}`,
    // Allow same-origin + ephemeral blob: PDF previews (and Cloudflare Turnstile when enabled)
    `frame-src 'self' blob:${turnstile ? " https://challenges.cloudflare.com" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Turn any stray http:// link into https:// on the live site. Not on
    // localhost, where the production build used by the tests has no HTTPS.
    ...(process.env.NODE_ENV === "production" && !isLocalhost ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const isPublic = PUBLIC_PAGES.includes(path);
  const isOpen = path === "/privacy" || OPEN_PREFIXES.some((prefix) => path.startsWith(prefix));
  const session = await decrypt(req.cookies.get(SESSION_COOKIE)?.value);

  if (!isPublic && !isOpen && !session) {
    const loginUrl = new URL("/login", req.nextUrl);
    if (path !== "/") loginUrl.searchParams.set("next", path); // come back here after login
    return NextResponse.redirect(loginUrl);
  }

  if (isPublic && session) {
    return NextResponse.redirect(new URL("/", req.nextUrl));
  }

  // 128 random bits, base64-encoded
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const csp = contentSecurityPolicy(nonce, req);

  // Next.js reads the nonce from the request's CSP header while rendering.
  // We overwrite x-pathname, so a browser can't fake it.
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("x-pathname", path);
  requestHeaders.set("x-search", req.nextUrl.search);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

// Don't run on API routes, images, CSS/JS files, the favicon/logo files,
// the service worker or the app manifest (both must load without a login)
export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|sw\\.js$|manifest\\.webmanifest$|.*\\.(?:png|jpg|jpeg|svg|ico|webp)$).*)"],
};
