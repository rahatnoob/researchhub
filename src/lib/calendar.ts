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
import { milestones, projects, tasks, venues } from "@/db/schema";
import { viewableGroupIds } from "./projects";
import type { CurrentUser } from "./auth";

export const EVENT_TYPES = ["task", "milestone", "project", "venue"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export type CalendarEvent = { uid: string; type: EventType; title: string; date: Date; link: string; done?: boolean };

export async function calendarEvents(
  user: Pick<CurrentUser, "id" | "role">,
  { from, to, allTasks = false, types = EVENT_TYPES }: { from: Date; to: Date; allTasks?: boolean; types?: readonly EventType[] },
): Promise<CalendarEvent[]> {
  const groupIds = await viewableGroupIds(user as CurrentUser);
  // null = admin (every group); [] = no groups: skip project-based queries
  const inGroups = groupIds === null ? undefined : inArray(projects.groupId, groupIds);
  const none = groupIds !== null && groupIds.length === 0;
  const want = (t: EventType) => types.includes(t);

  const [taskRows, milestoneRows, projectRows, venueRows] = await Promise.all([
    want("task") && !(none && allTasks)
      ? db
          .select({ id: tasks.id, title: tasks.title, date: tasks.dueDate, status: tasks.status })
          .from(tasks)
          .innerJoin(projects, eq(tasks.projectId, projects.id))
          .where(
            and(
              isNotNull(tasks.dueDate),
              gte(tasks.dueDate, from),
              lt(tasks.dueDate, to),
              // My own tasks must ALSO be in a project I can still view
              allTasks ? undefined : eq(tasks.assigneeId, user.id),
              inGroups,
            ),
          )
      : [],
    want("milestone") && !none
      ? db
          .select({ id: milestones.id, title: milestones.title, date: milestones.dueDate, projectId: milestones.projectId, project: projects.title })
          .from(milestones)
          .innerJoin(projects, eq(milestones.projectId, projects.id))
          .where(and(isNotNull(milestones.dueDate), gte(milestones.dueDate, from), lt(milestones.dueDate, to), inGroups))
      : [],
    want("project") && !none
      ? db
          .select({ id: projects.id, name: projects.title, date: projects.endDate })
          .from(projects)
          .where(and(isNotNull(projects.endDate), gte(projects.endDate, from), lt(projects.endDate, to), inGroups))
      : [],
    want("venue")
      ? db
          .select({ id: venues.id, name: venues.name, date: venues.deadline })
          .from(venues)
          .where(and(isNotNull(venues.deadline), gte(venues.deadline, from), lt(venues.deadline, to)))
      : [],
  ]);

  const events: CalendarEvent[] = [
    ...taskRows.map((t) => ({ uid: `task-${t.id}`, type: "task" as const, title: t.title, date: t.date!, link: `/tasks/${t.id}`, done: t.status === "done" })),
    ...milestoneRows.map((m) => ({ uid: `milestone-${m.id}`, type: "milestone" as const, title: `${m.title} (${m.project})`, date: m.date!, link: `/projects/${m.projectId}` })),
    ...projectRows.map((p) => ({ uid: `project-${p.id}`, type: "project" as const, title: `${p.name} ends`, date: p.date!, link: `/projects/${p.id}` })),
    ...venueRows.map((v) => ({ uid: `venue-${v.id}`, type: "venue" as const, title: `${v.name} deadline`, date: v.date!, link: `/venues/${v.id}` })),
  ];
  return events.sort((a, b) => a.date.getTime() - b.date.getTime() || a.title.localeCompare(b.title));
}
