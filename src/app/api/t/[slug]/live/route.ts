// =============================================================
// GET /api/t/[slug]/live?scopes=notifications,project:<id>,…
// Returns a tiny fingerprint per viewable scope inside this tenant.
// =============================================================

import type { NextRequest } from "next/server";
import { getTenantApiAccess } from "@/lib/tenant";
import { parseScopes, tenantFingerprints } from "@/lib/live";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

export async function GET(req: NextRequest, routeCtx: RouteContext<"/api/t/[slug]/live">) {
  const { slug } = await routeCtx.params;
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return access.response;
  const { ctx } = access;

  const limit = await rateLimit("live", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const scopes = parseScopes(req.nextUrl.searchParams.get("scopes"));
  const v = await tenantFingerprints(ctx, scopes);
  return Response.json({ v }, { headers: { "Cache-Control": "private, no-store" } });
}
