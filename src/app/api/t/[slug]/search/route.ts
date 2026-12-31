// =============================================================
// GET /api/t/[slug]/search?q=… — tenant-scoped global search.
// Finds up to 5 projects, tasks, papers, groups and venues each,
// strictly inside this tenant and the groups this user may view.
// =============================================================

import type { NextRequest } from "next/server";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { literatureReviews, projects, researchGroups, submissions, tasks, venues } from "@/db/schema";
import { getTenantApiAccess } from "@/lib/tenant";
import { viewableTenantGroupIds } from "@/lib/projects";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { contains } from "@/lib/search";

const PER_TYPE = 5;

export async function GET(req: NextRequest, routeCtx: RouteContext<"/api/t/[slug]/search">) {
  const { slug } = await routeCtx.params;
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return access.response;
  const { ctx } = access;

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return Response.json({ results: [] });

  const limit = await rateLimit("search", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const groupIds = await viewableTenantGroupIds(ctx);
  const hasGroups = groupIds.length > 0;

  const [p, t, s, g, v, rev] = await Promise.all([
    hasGroups
      ? db
          .select({ id: projects.id, title: projects.title, sub: researchGroups.name })
          .from(projects)
          .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
          .where(
            and(
              eq(projects.tenantId, ctx.tenant.id),
              eq(researchGroups.tenantId, ctx.tenant.id),
              inArray(projects.groupId, groupIds),
              contains(projects.title, q),
            ),
          )
          .orderBy(asc(projects.title))
          .limit(PER_TYPE)
      : Promise.resolve([]),
    hasGroups
      ? db
          .select({ id: tasks.id, title: tasks.title, sub: projects.title })
          .from(tasks)
          .innerJoin(projects, eq(tasks.projectId, projects.id))
          .where(and(eq(projects.tenantId, ctx.tenant.id), inArray(projects.groupId, groupIds), contains(tasks.title, q)))
          .orderBy(asc(tasks.title))
          .limit(PER_TYPE)
      : Promise.resolve([]),
    hasGroups
      ? db
          .select({ id: submissions.id, title: submissions.title, sub: submissions.status })
          .from(submissions)
          .where(
            and(
              eq(submissions.tenantId, ctx.tenant.id),
              inArray(submissions.groupId, groupIds),
              contains(submissions.title, q),
            ),
          )
          .orderBy(asc(submissions.title))
          .limit(PER_TYPE)
      : Promise.resolve([]),
    hasGroups
      ? db
          .select({ id: researchGroups.id, title: researchGroups.name })
          .from(researchGroups)
          .where(
            and(
              eq(researchGroups.tenantId, ctx.tenant.id),
              inArray(researchGroups.id, groupIds),
              contains(researchGroups.name, q),
            ),
          )
          .orderBy(asc(researchGroups.name))
          .limit(PER_TYPE)
      : Promise.resolve([]),
    db
      .select({ id: venues.id, title: venues.name, sub: venues.type })
      .from(venues)
      .where(and(eq(venues.tenantId, ctx.tenant.id), contains(venues.name, q)))
      .orderBy(asc(venues.name))
      .limit(PER_TYPE),
    hasGroups
      ? db
          .select({ id: literatureReviews.id, title: literatureReviews.title, sub: literatureReviews.phase })
          .from(literatureReviews)
          .where(
            and(
              eq(literatureReviews.tenantId, ctx.tenant.id),
              inArray(literatureReviews.groupId, groupIds),
              or(contains(literatureReviews.title, q), contains(literatureReviews.topic, q)),
            ),
          )
          .orderBy(asc(literatureReviews.title))
          .limit(PER_TYPE)
      : Promise.resolve([]),
  ]);

  const base = ctx.basePath;
  const results = [
    ...p.map((r) => ({ type: "Project", title: r.title, sub: r.sub, href: `${base}/projects/${r.id}` })),
    ...rev.map((r) => ({ type: "Review", title: r.title, sub: r.sub.replace(/_/g, " "), href: `${base}/reviews/${r.id}` })),
    ...t.map((r) => ({ type: "Task", title: r.title, sub: r.sub, href: `${base}/tasks/${r.id}` })),
    ...s.map((r) => ({ type: "Paper", title: r.title, sub: r.sub.replace(/_/g, " "), href: `${base}/submissions/${r.id}` })),
    ...g.map((r) => ({ type: "Group", title: r.title, sub: "", href: `${base}/groups/${r.id}` })),
    ...v.map((r) => ({ type: "Venue", title: r.title, sub: r.sub.replace(/_/g, " "), href: `${base}/venues?q=${encodeURIComponent(r.title)}` })),
  ];
  return Response.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
}
