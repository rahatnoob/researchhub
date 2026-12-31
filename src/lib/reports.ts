// =============================================================
// REPORTS — the numbers behind /groups/[id]/report and the
// admin department report, plus the rows for the CSV downloads.
// `groupIds` null = every group (admins only; callers check permission).
// Dates: `from` is the first day, `to` the last day (inclusive).
// =============================================================

import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, ne, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, projects, researchGroups, reviewDecisions, submissions, tasks, users, venues } from "@/db/schema";
import { parseDateInput, startOfToday, toDateInput } from "./dates";

const DAY = 24 * 60 * 60 * 1000;

// Read ?from=&to= (YYYY-MM-DD); default: the last 30 days
export function reportRange(params: { from?: string | string[]; to?: string | string[] }) {
  const today = startOfToday();
  let to = typeof params.to === "string" ? parseDateInput(params.to) : null;
  let from = typeof params.from === "string" ? parseDateInput(params.from) : null;
  to ??= today;
  from ??= new Date(to.getTime() - 29 * DAY);
  if (from > to) [from, to] = [to, from];
  // At most 5 years, so a typo can't ask for a huge report
  if (to.getTime() - from.getTime() > 5 * 366 * DAY) from = new Date(to.getTime() - 5 * 366 * DAY);
  const end = new Date(to.getTime() + DAY); // exclusive
  return { from, to, end, fromText: toDateInput(from), toText: toDateInput(to) };
}

const inGroups = (column: Parameters<typeof eq>[0], groupIds: string[] | null): SQL | undefined =>
  groupIds === null ? undefined : inArray(column, groupIds.length ? groupIds : ["-"]);

// =============================================================
// MULTI-TENANT REPORTS
// Always scoped by tenantId, even when groupIds === null.
// =============================================================

export async function buildTenantReport(
  tenantId: string,
  groupIds: string[] | null,
  range: { from: Date; end: Date },
) {
  const today = startOfToday();
  const [projectRows, taskRows, members, submissionRows, decisions] = await Promise.all([
    db
      .select({ id: projects.id, title: projects.title, status: projects.status, groupName: researchGroups.name })
      .from(projects)
      .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
      .where(and(eq(projects.tenantId, tenantId), eq(researchGroups.tenantId, tenantId), inGroups(projects.groupId, groupIds)))
      .orderBy(asc(researchGroups.name), asc(projects.title)),
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        projectId: tasks.projectId,
        status: tasks.status,
        dueDate: tasks.dueDate,
        completedAt: tasks.completedAt,
        assigneeId: tasks.assigneeId,
        assigneeName: users.name,
      })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .leftJoin(users, eq(tasks.assigneeId, users.id))
      .where(and(eq(projects.tenantId, tenantId), inGroups(projects.groupId, groupIds))),
    db
      .select({ id: users.id, name: users.name })
      .from(groupMembers)
      .innerJoin(researchGroups, eq(groupMembers.groupId, researchGroups.id))
      .innerJoin(users, eq(groupMembers.userId, users.id))
      .where(and(eq(researchGroups.tenantId, tenantId), inGroups(groupMembers.groupId, groupIds)))
      .orderBy(asc(users.name)),
    db
      .select({ id: submissions.id, title: submissions.title, status: submissions.status })
      .from(submissions)
      .where(and(eq(submissions.tenantId, tenantId), inGroups(submissions.groupId, groupIds))),
    db
      .select({
        title: submissions.title,
        decision: reviewDecisions.decision,
        round: reviewDecisions.round,
        receivedAt: reviewDecisions.receivedAt,
        venue: venues.name,
      })
      .from(reviewDecisions)
      .innerJoin(submissions, eq(reviewDecisions.submissionId, submissions.id))
      .leftJoin(venues, eq(submissions.venueId, venues.id))
      .where(
        and(
          eq(submissions.tenantId, tenantId),
          inGroups(submissions.groupId, groupIds),
          gte(reviewDecisions.receivedAt, range.from),
          lt(reviewDecisions.receivedAt, range.end),
        ),
      )
      .orderBy(desc(reviewDecisions.receivedAt))
      .limit(20),
  ]);

  const completedInRange = taskRows.filter(
    (t) => t.status === "done" && t.completedAt && t.completedAt >= range.from && t.completedAt < range.end,
  );
  const overdue = taskRows
    .filter((t) => t.status !== "done" && t.dueDate && t.dueDate < today)
    .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime());
  const uniqueMembers = [...new Map(members.map((m) => [m.id, m])).values()];
  const perMember = uniqueMembers
    .map((m) => ({ name: m.name, completed: completedInRange.filter((t) => t.assigneeId === m.id).length }))
    .sort((a, b) => b.completed - a.completed || a.name.localeCompare(b.name));
  const perProject = projectRows.map((p) => {
    const mine = taskRows.filter((t) => t.projectId === p.id);
    return { ...p, total: mine.length, done: mine.filter((t) => t.status === "done").length };
  });
  const projectTitle = new Map(projectRows.map((p) => [p.id, p.title]));

  return {
    summary: {
      projects: projectRows.length,
      tasks: taskRows.length,
      completed: completedInRange.length,
      overdue: overdue.length,
      papers: submissionRows.length,
      members: uniqueMembers.length,
    },
    perProject,
    perMember,
    overdue: overdue.slice(0, 50).map((t) => ({ ...t, projectTitle: projectTitle.get(t.projectId) ?? "" })),
    papersByStage: submissionRows,
    decisions,
  };
}

export async function tenantTaskRowsForCsv(tenantId: string, groupIds: string[] | null) {
  return db
    .select({
      group: researchGroups.name,
      project: projects.title,
      task: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      assignee: users.name,
      startDate: tasks.startDate,
      dueDate: tasks.dueDate,
      completedAt: tasks.completedAt,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .where(and(eq(projects.tenantId, tenantId), eq(researchGroups.tenantId, tenantId), inGroups(projects.groupId, groupIds)))
    .orderBy(asc(researchGroups.name), asc(projects.title), asc(tasks.status), asc(tasks.position));
}

export async function tenantSubmissionRowsForCsv(tenantId: string, groupIds: string[] | null) {
  return db
    .select({
      group: researchGroups.name,
      title: submissions.title,
      status: submissions.status,
      venue: venues.name,
      doi: submissions.doi,
      submittedAt: submissions.submittedAt,
      createdAt: submissions.createdAt,
    })
    .from(submissions)
    .innerJoin(researchGroups, eq(submissions.groupId, researchGroups.id))
    .leftJoin(venues, eq(submissions.venueId, venues.id))
    .where(and(eq(submissions.tenantId, tenantId), eq(researchGroups.tenantId, tenantId), inGroups(submissions.groupId, groupIds)))
    .orderBy(asc(researchGroups.name), asc(submissions.title));
}

export async function tenantMemberRowsForCsv(tenantId: string, groupIds: string[] | null) {
  return db
    .select({
      group: researchGroups.name,
      name: users.name,
      email: users.email,
      designation: users.designation,
      groupRole: groupMembers.role,
      joinedAt: groupMembers.joinedAt,
    })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .innerJoin(researchGroups, eq(groupMembers.groupId, researchGroups.id))
    .where(
      and(
        eq(researchGroups.tenantId, tenantId),
        inGroups(groupMembers.groupId, groupIds),
        isNotNull(users.id),
        ne(users.id, ""),
      ),
    )
    .orderBy(asc(researchGroups.name), asc(users.name));
}
