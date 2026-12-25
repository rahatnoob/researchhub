// =============================================================
// CHART DATA — grouped counts for the dashboard and project charts.
// Each function is ONE grouped query (no query per day or per item).
// Days and weeks are counted from local midnight, computed here in
// JavaScript, so the SQL is plain integer maths that works the same
// on the local SQLite file and on Turso.
// =============================================================

import "server-only";
import { and, count, eq, gte, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { activityLogs, projects, tasks } from "@/db/schema";
import { startOfToday } from "./dates";

const DAY = 24 * 60 * 60; // seconds (timestamps are stored in seconds)

function label(d: Date) {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// `n` buckets of `days` days each, the last one ending today
function window(n: number, days: number) {
  const start = startOfToday();
  start.setDate(start.getDate() - (n * days - 1));
  const labels = Array.from({ length: n }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i * days);
    return label(d);
  });
  return { start, startSec: Math.floor(start.getTime() / 1000), size: days * DAY, labels };
}

// Turn [{ bucket: 3, n: 2 }, …] into [0, 0, 0, 2, …]
function fill(rows: { bucket: number; n: number }[], n: number) {
  const values = Array<number>(n).fill(0);
  for (const r of rows) if (r.bucket >= 0 && r.bucket < n) values[r.bucket] += r.n;
  return values;
}

// How many activity entries per day over the last `days` days (admin dashboard)
export async function activityPerDay(days = 30) {
  const w = window(days, 1);
  const bucket = sql<number>`cast((${activityLogs.createdAt} - ${w.startSec}) / ${w.size} as integer)`;
  const rows = await db
    .select({ bucket, n: count() })
    .from(activityLogs)
    .where(gte(activityLogs.createdAt, w.start))
    .groupBy(bucket);
  return { labels: w.labels, values: fill(rows, days) };
}

// Tasks moved to Done per week over the last `weeks` weeks.
// Filter by: projectId (project page), groupIds (a supervisor's groups),
// or assigneeId (a researcher's own tasks).
export async function completedPerWeek(filter: { projectId?: string; groupIds?: string[]; assigneeId?: string }, weeks = 8) {
  const w = window(weeks, 7);
  if (filter.groupIds && filter.groupIds.length === 0) return { labels: w.labels, values: Array<number>(weeks).fill(0) };
  const bucket = sql<number>`cast((${tasks.completedAt} - ${w.startSec}) / ${w.size} as integer)`;
  const conditions: (SQL | undefined)[] = [
    eq(tasks.status, "done"),
    isNotNull(tasks.completedAt),
    gte(tasks.completedAt, w.start),
    filter.projectId ? eq(tasks.projectId, filter.projectId) : undefined,
    filter.assigneeId ? eq(tasks.assigneeId, filter.assigneeId) : undefined,
    filter.groupIds ? inArray(projects.groupId, filter.groupIds) : undefined,
  ];
  const base = db.select({ bucket, n: count() }).from(tasks);
  const rows = await (filter.groupIds ? base.innerJoin(projects, eq(tasks.projectId, projects.id)) : base)
    .where(and(...conditions))
    .groupBy(bucket);
  return { labels: w.labels, values: fill(rows, weeks) };
}
