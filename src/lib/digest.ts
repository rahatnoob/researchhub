// =============================================================
// DIGEST EMAIL — a summary sent daily or weekly (Sundays) by
// the cron job at /api/cron/digest. For one person it lists:
//   • their overdue tasks and tasks due within 7 days
//   • tasks waiting for their review, papers waiting for their approval
//     (groups they supervise, while they have the supervisor or admin role)
//   • venue deadlines inside the lab's warning window
//   • how many notifications are unread
// Empty digests aren't sent.
// =============================================================

import "server-only";
import { and, asc, count, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications, projects, researchGroups, submissions, tasks, venues } from "@/db/schema";
import type { Role } from "./auth";
import { renderEmail } from "./email";
import { getSettings } from "./settings";
import { unsubscribePath } from "./unsubscribe";

const DAY = 24 * 60 * 60 * 1000;
const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dhaka" });

export async function buildDigest(user: { id: string; email: string; name: string; role: Role }, frequency: "daily" | "weekly") {
  const now = new Date();
  const settings = await getSettings();
  // A researcher reviews nothing, even if a group still names them as supervisor.
  // (Admins may review everywhere, so one who leads a group keeps this list.)
  const leadsGroup = user.role === "researcher" ? sql`0` : eq(researchGroups.supervisorId, user.id);
  const [myTasks, toReview, toApprove, deadlines, [unread]] = await Promise.all([
    db
      .select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate })
      .from(tasks)
      .where(and(eq(tasks.assigneeId, user.id), ne(tasks.status, "done"), lte(tasks.dueDate, new Date(now.getTime() + 7 * DAY))))
      .orderBy(asc(tasks.dueDate))
      .limit(20),
    db
      .select({ id: tasks.id, title: tasks.title })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
      .where(and(leadsGroup, eq(tasks.status, "in_review")))
      .limit(20),
    db
      .select({ id: submissions.id, title: submissions.title })
      .from(submissions)
      .innerJoin(researchGroups, eq(submissions.groupId, researchGroups.id))
      .where(and(leadsGroup, eq(submissions.status, "internal_review"), isNull(submissions.approvedById)))
      .limit(20),
    db
      .select({ name: venues.name, deadline: venues.deadline })
      .from(venues)
      .where(and(gte(venues.deadline, now), lte(venues.deadline, new Date(now.getTime() + settings.deadlineWarningDays * DAY))))
      .orderBy(asc(venues.deadline))
      .limit(10),
    db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, user.id), eq(notifications.read, false))),
  ]);

  const overdue = myTasks.filter((t) => t.dueDate && t.dueDate < now);
  const soon = myTasks.filter((t) => t.dueDate && t.dueDate >= now);
  const sections: string[] = [];
  const list = (title: string, lines: string[]) => lines.length && sections.push(`${title}\n${lines.map((l) => `• ${l}`).join("\n")}`);
  list("Overdue tasks", overdue.map((t) => `${t.title} (was due ${fmt(t.dueDate!)})`));
  list("Due in the next 7 days", soon.map((t) => `${t.title} (due ${fmt(t.dueDate!)})`));
  list("Tasks waiting for your review", toReview.map((t) => t.title));
  list("Papers waiting for your approval", toApprove.map((s) => s.title));
  list("Upcoming venue deadlines", deadlines.map((v) => `${v.name}: ${fmt(v.deadline!)}`));
  if (unread.n > 0) sections.push(`You have ${unread.n} unread notification${unread.n === 1 ? "" : "s"}.`);
  if (sections.length === 0) return null; // nothing to say: no email

  return renderEmail({
    to: user.email,
    subject: `Your ${frequency} summary`,
    heading: `Hi ${user.name.split(" ")[0]}, here's your ${frequency} summary`,
    paragraphs: sections,
    button: { label: "Open the dashboard", path: "/dashboard" },
    footer: `You get this ${frequency} summary because of your notification settings.`,
    unsubscribePath: unsubscribePath(user.id, "digest"),
  });
}
