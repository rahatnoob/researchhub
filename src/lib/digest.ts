// =============================================================
// DIGEST EMAIL — a summary sent daily or weekly (Sundays) by
// the cron job at /api/cron/digest. Builds one section per active
// workspace the user belongs to (respecting each workspace's own
// deadline warning window and timezone), plus global unread alerts.
// Empty digests aren't sent.
// =============================================================

import "server-only";
import { and, asc, count, eq, gte, isNull, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import { notifications, projects, researchGroups, submissions, tasks, venues } from "@/db/schema";
import { renderEmail } from "./email";
import { getUserTenants } from "./tenant-core";
import { unsubscribePath } from "./unsubscribe";

const DAY = 24 * 60 * 60 * 1000;

function formatInTimezone(d: Date, timezone: string) {
  try {
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: timezone });
  } catch {
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dhaka" });
  }
}

export async function buildDigest(user: { id: string; email: string; name: string }, frequency: "daily" | "weekly") {
  const now = new Date();
  const memberships = await getUserTenants(user.id);
  const sections: string[] = [];
  const multi = memberships.length > 1;

  for (const { tenant: ws } of memberships) {
    const fmt = (d: Date) => formatInTimezone(d, ws.timezone);
    const [myTasks, toReview, toApprove, deadlines, [unread]] = await Promise.all([
      db
        .select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate })
        .from(tasks)
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .where(
          and(
            eq(projects.tenantId, ws.id),
            eq(tasks.assigneeId, user.id),
            ne(tasks.status, "done"),
            lte(tasks.dueDate, new Date(now.getTime() + 7 * DAY)),
          ),
        )
        .orderBy(asc(tasks.dueDate))
        .limit(20),
      db
        .select({ id: tasks.id, title: tasks.title })
        .from(tasks)
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
        .where(
          and(
            eq(projects.tenantId, ws.id),
            eq(researchGroups.tenantId, ws.id),
            eq(researchGroups.supervisorId, user.id),
            eq(tasks.status, "in_review"),
          ),
        )
        .limit(20),
      db
        .select({ id: submissions.id, title: submissions.title })
        .from(submissions)
        .innerJoin(researchGroups, eq(submissions.groupId, researchGroups.id))
        .where(
          and(
            eq(submissions.tenantId, ws.id),
            eq(researchGroups.tenantId, ws.id),
            eq(researchGroups.supervisorId, user.id),
            eq(submissions.status, "internal_review"),
            isNull(submissions.approvedById),
          ),
        )
        .limit(20),
      db
        .select({ name: venues.name, deadline: venues.deadline })
        .from(venues)
        .where(
          and(
            eq(venues.tenantId, ws.id),
            gte(venues.deadline, now),
            lte(venues.deadline, new Date(now.getTime() + ws.deadlineWarningDays * DAY)),
          ),
        )
        .orderBy(asc(venues.deadline))
        .limit(10),
      db
        .select({ n: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, user.id),
            eq(notifications.tenantId, ws.id),
            eq(notifications.read, false),
          ),
        ),
    ]);

    const overdue = myTasks.filter((t) => t.dueDate && t.dueDate < now);
    const soon = myTasks.filter((t) => t.dueDate && t.dueDate >= now);
    const wsLines: string[] = [];
    const list = (title: string, lines: string[]) =>
      lines.length && wsLines.push(`${title}\n${lines.map((l) => `• ${l}`).join("\n")}`);
    list("Overdue tasks", overdue.map((t) => `${t.title} (was due ${fmt(t.dueDate!)})`));
    list("Due in the next 7 days", soon.map((t) => `${t.title} (due ${fmt(t.dueDate!)})`));
    list("Tasks waiting for your review", toReview.map((t) => t.title));
    list("Papers waiting for your approval", toApprove.map((s) => s.title));
    list("Upcoming venue deadlines", deadlines.map((v) => `${v.name}: ${fmt(v.deadline!)}`));
    if (unread.n > 0) wsLines.push(`You have ${unread.n} unread notification${unread.n === 1 ? "" : "s"}.`);

    if (wsLines.length > 0) {
      if (multi) sections.push(`— ${ws.name} —\n\n${wsLines.join("\n\n")}`);
      else sections.push(...wsLines);
    }
  }

  const [globalUnread] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), isNull(notifications.tenantId), eq(notifications.read, false)));
  if (globalUnread.n > 0) {
    sections.push(`You have ${globalUnread.n} unread account notification${globalUnread.n === 1 ? "" : "s"}.`);
  }

  if (sections.length === 0) return null;

  return renderEmail({
    to: user.email,
    subject: `Your ${frequency} summary`,
    heading: `Hi ${user.name.split(" ")[0]}, here's your ${frequency} summary`,
    paragraphs: sections,
    button:
      memberships.length === 1
        ? { label: "Open the dashboard", path: `/t/${memberships[0].tenant.slug}/dashboard` }
        : { label: "Open your workspaces", path: "/workspaces" },
    footer: `You get this ${frequency} summary because of your notification settings.`,
    unsubscribePath: unsubscribePath(user.id, "digest"),
    tenantName: !multi && memberships.length === 1 ? memberships[0].tenant.name : "ResearchHub",
  });
}
