// =============================================================
// GET /api/live?scopes=notifications,project:<id>,…
// Answers with a tiny fingerprint per scope, e.g.
//   {"v":{"notifications":"1x9k2a","project:abc":"8f0q1z"}}
// The browser (src/components/live.tsx) compares them with the last
// answer and refreshes the page only when one changed.
// Scopes the user may not view are silently left out.
// Logged out → 401. Too many checks → 429.
// =============================================================

import type { NextRequest } from "next/server";
import { getCurrentUser, gateError } from "@/lib/auth";
import { fingerprints, parseScopes } from "@/lib/live";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not logged in" }, { status: 401 });
  // After an admin reset, nothing but /account until the password is changed
  const blocked = gateError(user);
  if (blocked) return Response.json({ error: blocked }, { status: 403 });

  const limit = await rateLimit("live", user.id, user.id);
  if (!limit.ok) return tooManyRequests(limit);

  const scopes = parseScopes(req.nextUrl.searchParams.get("scopes"));
  const v = await fingerprints(user, scopes);
  return Response.json({ v }, { headers: { "Cache-Control": "private, no-store" } });
}
