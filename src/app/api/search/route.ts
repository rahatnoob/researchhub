// =============================================================
// GET /api/search?q=… — the global search (Ctrl+K / ⌘K palette).
// Finds up to 5 projects, tasks, papers, groups and venues each,
// ONLY among what this user may view (the same group rule as the
// list pages; venues are visible to everyone).
// Logged out → 401. Too many searches → 429.
// =============================================================

import type { NextRequest } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { projects, researchGroups, submissions, tasks, venues } from "@/db/schema";
import { getCurrentUser, gateError } from "@/lib/auth";
import { viewableGroupIds } from "@/lib/projects";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { contains } from "@/lib/search";

const PER_TYPE = 5;

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not logged in" }, { status: 401 });
  // After an admin reset, nothing but /account until the password is changed
  const blocked = gateError(user);
  if (blocked) return Response.json({ error: blocked }, { status: 403 });

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return Response.json({ results: [] });

  const limit = await rateLimit("search", user.id, user.id);
  if (!limit.ok) return tooManyRequests(limit);

  // null = admin (every group); otherwise the groups they lead or belong to
  const groupIds = await viewableGroupIds(user);
  const inGroups = (column: typeof projects.groupId | typeof submissions.groupId | typeof researchGroups.id) =>
    groupIds ? inArray(column, groupIds) : undefined;

  const [p, t, s, g, v] = await Promise.all([
    db
      .select({ id: projects.id, title: projects.title, sub: researchGroups.name })
      .from(projects)
      .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
      .where(and(inGroups(projects.groupId), contains(projects.title, q)))
      .orderBy(asc(projects.title))
      .limit(PER_TYPE),
    db
      .select({ id: tasks.id, title: tasks.title, sub: projects.title })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(inGroups(projects.groupId), contains(tasks.title, q)))
      .orderBy(asc(tasks.title))
      .limit(PER_TYPE),
    db
      .select({ id: submissions.id, title: submissions.title, sub: submissions.status })
      .from(submissions)
      .where(and(inGroups(submissions.groupId), contains(submissions.title, q)))
      .orderBy(asc(submissions.title))
      .limit(PER_TYPE),
    db
      .select({ id: researchGroups.id, title: researchGroups.name })
      .from(researchGroups)
      .where(and(inGroups(researchGroups.id), contains(researchGroups.name, q)))
      .orderBy(asc(researchGroups.name))
      .limit(PER_TYPE),
    db
      .select({ id: venues.id, title: venues.name, sub: venues.type })
      .from(venues)
      .where(contains(venues.name, q))
      .orderBy(asc(venues.name))
      .limit(PER_TYPE),
  ]);

  const results = [
    ...p.map((r) => ({ type: "Project", title: r.title, sub: r.sub, href: `/projects/${r.id}` })),
    ...t.map((r) => ({ type: "Task", title: r.title, sub: r.sub, href: `/tasks/${r.id}` })),
    ...s.map((r) => ({ type: "Paper", title: r.title, sub: r.sub.replace(/_/g, " "), href: `/submissions/${r.id}` })),
    ...g.map((r) => ({ type: "Group", title: r.title, sub: "", href: `/groups/${r.id}` })),
    ...v.map((r) => ({ type: "Venue", title: r.title, sub: r.sub.replace(/_/g, " "), href: `/venues?q=${encodeURIComponent(r.title)}` })),
  ];
  return Response.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
}
