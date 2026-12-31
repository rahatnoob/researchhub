// =============================================================
// ACTIVITY FEED — the 15 most recent "who did what" entries.
//   <ActivityFeed projectId={...} />  one project
//   <ActivityFeed groupId={...} />    one group (incl. its projects)
//   <ActivityFeed />                  everything (admin dashboard)
// The page showing it must already have checked the user may see
// that project or group.
// =============================================================

import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { activityLogs, users } from "@/db/schema";
import { fullDateTime, relativeTime } from "@/lib/dates";
import { Card, EmptyState } from "./ui";

export async function ActivityFeed({
  tenantId,
  groupId,
  projectId,
  title = "Recent activity",
}: {
  tenantId: string;
  groupId?: string;
  projectId?: string;
  title?: string;
}) {
  const rows = await db
    .select({ id: activityLogs.id, action: activityLogs.action, createdAt: activityLogs.createdAt, actor: users.name })
    .from(activityLogs)
    .innerJoin(users, eq(activityLogs.actorId, users.id))
    .where(
      and(
        eq(activityLogs.tenantId, tenantId),
        projectId ? eq(activityLogs.projectId, projectId) : groupId ? eq(activityLogs.groupId, groupId) : undefined,
      ),
    )
    .orderBy(desc(activityLogs.createdAt))
    .limit(15);

  return (
    <Card>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {rows.length === 0 ? (
        <div className="mt-3">
          <EmptyState>Nothing has happened here yet.</EmptyState>
        </div>
      ) : (
        <ul className="mt-1 divide-y divide-slate-100" aria-label={title}>
          {rows.map((a) => (
            <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5 text-sm">
              <span className="min-w-0 text-slate-700">
                <span className="font-medium text-slate-900">{a.actor}</span> {a.action}
              </span>
              <time dateTime={a.createdAt.toISOString()} title={fullDateTime(a.createdAt)} className="shrink-0 text-xs text-slate-500">
                {relativeTime(a.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
