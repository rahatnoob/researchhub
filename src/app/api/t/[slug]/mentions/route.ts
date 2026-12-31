// =============================================================
// GET /api/t/[slug]/mentions?taskId=…&q=ar  (or ?submissionId=…)
// "@" autocomplete inside this tenant only. Returns 404 if the
// user cannot view the target task or paper in this tenant.
// =============================================================

import { getTenantApiAccess } from "@/lib/tenant";
import { getTenantCommentTargetAccess, tenantGroupViewers } from "@/lib/comments";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

export async function GET(req: Request, routeCtx: RouteContext<"/api/t/[slug]/mentions">) {
  const { slug } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) return apiAccess.response;
  const { ctx } = apiAccess;

  const limit = await rateLimit("mentionLookup", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const params = new URL(req.url).searchParams;
  const taskId = params.get("taskId")?.slice(0, 100);
  const submissionId = params.get("submissionId")?.slice(0, 100);
  const reviewId = params.get("reviewId")?.slice(0, 100);
  const reviewStudyId = params.get("reviewStudyId")?.slice(0, 100);
  const target = taskId
    ? { taskId }
    : submissionId
      ? { submissionId }
      : reviewId
        ? { reviewId }
        : reviewStudyId
          ? { reviewStudyId }
          : null;
  const access = target && (await getTenantCommentTargetAccess(ctx, target));
  if (!access?.canView) return Response.json({ error: "Not found" }, { status: 404 });

  const q = (params.get("q") ?? "").trim().toLowerCase().slice(0, 50);
  const people = (await tenantGroupViewers(ctx.tenant.id, access.groupId))
    .filter((p) => p.id !== ctx.user.id && p.name.toLowerCase().includes(q))
    .slice(0, 8)
    .map((p) => ({ id: p.id, name: p.name }));
  return Response.json({ people }, { headers: { "Cache-Control": "no-store" } });
}
