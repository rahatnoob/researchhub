// =============================================================
// LIVE UPDATES (server side) — a tiny "fingerprint" per scope.
// The browser asks /api/live every 15 s; when a fingerprint changes,
// it refreshes the page. Each fingerprint comes from small MAX/COUNT
// queries on indexed columns, so a check is cheap.
//
// Scopes: "notifications", "project:<id>", "task:<id>",
//         "submission:<id>", "group:<id>"
// =============================================================

import "server-only";
import { and, count, desc, eq, max } from "drizzle-orm";
import { db } from "@/db";
import { activityLogs, comments, manuscriptVersions, notifications, tasks } from "@/db/schema";
import type { CurrentUser } from "./auth";
import { canViewGroup } from "./groups";
import { getProjectAccess } from "./projects";
import { getSubmissionAccess } from "./submissions";

const SCOPE = /^(notifications|(project|task|submission|group):[A-Za-z0-9-]{1,64})$/;
export const MAX_SCOPES = 8;

// Parse "?scopes=a,b,c" into at most 8 well-formed, distinct scopes
export function parseScopes(raw: string | null) {
  return [...new Set((raw ?? "").split(","))].filter((s) => SCOPE.test(s)).slice(0, MAX_SCOPES);
}

// A short, stable text for a list of values (FNV-1a hash)
function hash(values: unknown[]) {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(values)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

// The fingerprint of one scope, or null if this user may not view it
// (or it doesn't exist): those scopes are simply left out of the answer.
async function fingerprint(user: CurrentUser, scope: string): Promise<string | null> {
  if (scope === "notifications") {
    // The unread count, and the newest notification's id (both use the user_id index)
    const [[unread], [newest]] = await Promise.all([
      db
        .select({ n: count() })
        .from(notifications)
        .where(and(eq(notifications.userId, user.id), eq(notifications.read, false))),
      db
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.userId, user.id))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(1),
    ]);
    return hash([unread.n, newest?.id]);
  }

  const [kind, id] = scope.split(":");
  if (kind === "project" || kind === "group") {
    if (kind === "project") {
      const access = await getProjectAccess(user, id);
      if (!access?.canView) return null;
    } else if (!(await canViewGroup(user, id))) {
      return null;
    }
    // Every change on a project or group page writes an activity entry
    const column = kind === "project" ? activityLogs.projectId : activityLogs.groupId;
    const [row] = await db.select({ n: count(), at: max(activityLogs.createdAt) }).from(activityLogs).where(eq(column, id));
    return hash([row.n, row.at]);
  }

  if (kind === "task") {
    const [task] = await db.select({ projectId: tasks.projectId, updatedAt: tasks.updatedAt }).from(tasks).where(eq(tasks.id, id));
    if (!task) return null;
    const access = await getProjectAccess(user, task.projectId);
    if (!access?.canView) return null;
    const [c] = await db.select({ n: count(), at: max(comments.createdAt) }).from(comments).where(eq(comments.taskId, id));
    return hash([task.updatedAt, c.n, c.at]);
  }

  // submission
  const access = await getSubmissionAccess(user, id);
  if (!access?.canView) return null;
  const [[c], [v]] = await Promise.all([
    db.select({ n: count(), at: max(comments.createdAt) }).from(comments).where(eq(comments.submissionId, id)),
    db.select({ latest: max(manuscriptVersions.version) }).from(manuscriptVersions).where(eq(manuscriptVersions.submissionId, id)),
  ]);
  const { submission } = access;
  return hash([submission.updatedAt, submission.status, c.n, c.at, v.latest]);
}

// Fingerprints for all scopes this user may view, checked in parallel
export async function fingerprints(user: CurrentUser, scopes: string[]) {
  const results = await Promise.all(scopes.map(async (scope) => [scope, await fingerprint(user, scope)] as const));
  return Object.fromEntries(results.filter(([, value]) => value !== null)) as Record<string, string>;
}
