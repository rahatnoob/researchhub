// =============================================================
// CALENDAR EVENTS — shared by the /calendar page and the .ics feed.
// Only what this user may view, checked here on the server every time:
//   task       → tasks assigned to me (or, with allTasks, every task in
//                projects I can view)
//   milestone  → milestones of projects I can view
//   project    → end dates of projects I can view
//   venue      → venue deadlines (every logged-in user can see venues)
// =============================================================

import "server-only";
import { and, eq, gte, inArray, isNotNull, lt } from "drizzle-orm";
import { db } from "@/db";
import { milestones, projects, tasks, tenantMemberships, tenants, users, venues } from "@/db/schema";
import { isTenantEnabledByPlatform } from "./platform-settings";
import { viewableTenantGroupIds } from "./projects";
import { tenantPath, toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

export const EVENT_TYPES = ["task", "milestone", "project", "venue"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type CalendarEvent = { uid: string; type: EventType; title: string; date: Date; link: string; done?: boolean };

// =============================================================
// MULTI-TENANT CALENDAR HELPERS
// =============================================================

export async function tenantCalendarEvents(
  ctx: TenantContext | TenantScope,
  { from, to, allTasks = false, types = EVENT_TYPES }: { from: Date; to: Date; allTasks?: boolean; types?: readonly EventType[] },
): Promise<CalendarEvent[]> {
  const scope = toTenantScope(ctx);
  const groupIds = await viewableTenantGroupIds(scope);
  const none = groupIds.length === 0;
  const inGroups = inArray(projects.groupId, none ? ["-"] : groupIds);
  const want = (t: EventType) => types.includes(t);
  const prefix = (path: string) => (scope.tenantSlug ? tenantPath(scope.tenantSlug, path) : path);

  const [taskRows, milestoneRows, projectRows, venueRows] = await Promise.all([
    want("task") && !none
      ? db
          .select({ id: tasks.id, title: tasks.title, date: tasks.dueDate, status: tasks.status })
          .from(tasks)
          .innerJoin(projects, eq(tasks.projectId, projects.id))
          .where(
            and(
              eq(projects.tenantId, scope.tenantId),
              isNotNull(tasks.dueDate),
              gte(tasks.dueDate, from),
              lt(tasks.dueDate, to),
              allTasks ? undefined : eq(tasks.assigneeId, scope.userId),
              inGroups,
            ),
          )
      : [],
    want("milestone") && !none
      ? db
          .select({
            id: milestones.id,
            title: milestones.title,
            date: milestones.dueDate,
            projectId: milestones.projectId,
            project: projects.title,
          })
          .from(milestones)
          .innerJoin(projects, eq(milestones.projectId, projects.id))
          .where(
            and(
              eq(projects.tenantId, scope.tenantId),
              isNotNull(milestones.dueDate),
              gte(milestones.dueDate, from),
              lt(milestones.dueDate, to),
              inGroups,
            ),
          )
      : [],
    want("project") && !none
      ? db
          .select({ id: projects.id, name: projects.title, date: projects.endDate })
          .from(projects)
          .where(
            and(
              eq(projects.tenantId, scope.tenantId),
              isNotNull(projects.endDate),
              gte(projects.endDate, from),
              lt(projects.endDate, to),
              inGroups,
            ),
          )
      : [],
    want("venue")
      ? db
          .select({ id: venues.id, name: venues.name, date: venues.deadline })
          .from(venues)
          .where(
            and(
              eq(venues.tenantId, scope.tenantId),
              isNotNull(venues.deadline),
              gte(venues.deadline, from),
              lt(venues.deadline, to),
            ),
          )
      : [],
  ]);

  const events: CalendarEvent[] = [
    ...taskRows.map((t) => ({
      uid: `task-${t.id}`,
      type: "task" as const,
      title: t.title,
      date: t.date!,
      link: prefix(`/tasks/${t.id}`),
      done: t.status === "done",
    })),
    ...milestoneRows.map((m) => ({
      uid: `milestone-${m.id}`,
      type: "milestone" as const,
      title: `${m.title} (${m.project})`,
      date: m.date!,
      link: prefix(`/projects/${m.projectId}`),
    })),
    ...projectRows.map((p) => ({
      uid: `project-${p.id}`,
      type: "project" as const,
      title: `${p.name} ends`,
      date: p.date!,
      link: prefix(`/projects/${p.id}`),
    })),
    ...venueRows.map((v) => ({
      uid: `venue-${v.id}`,
      type: "venue" as const,
      title: `${v.name} deadline`,
      date: v.date!,
      link: prefix(`/venues/${v.id}`),
    })),
  ];
  return events.sort((a, b) => a.date.getTime() - b.date.getTime() || a.title.localeCompare(b.title));
}

// Resolves a per-tenant .ics feed token hash. Returns null if the user
// is disabled globally, disabled in the tenant, or the tenant is suspended.
export async function resolveTenantCalendarToken(tokenHash: string) {
  const [row] = await db
    .select({
      tenantId: tenantMemberships.tenantId,
      tenantSlug: tenants.slug,
      tenantName: tenants.name,
      userId: tenantMemberships.userId,
      role: tenantMemberships.role,
    })
    .from(tenantMemberships)
    .innerJoin(users, eq(tenantMemberships.userId, users.id))
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(
      and(
        eq(tenantMemberships.calendarTokenHash, tokenHash),
        eq(tenantMemberships.disabled, false),
        eq(users.disabled, false),
        eq(tenants.status, "active"),
      ),
    );
  if (!row) return null;
  if (!(await isTenantEnabledByPlatform(row.tenantId))) return null;
  return row;
}
