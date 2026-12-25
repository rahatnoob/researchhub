// =============================================================
// ACTIVITY LOG — the one place that records "who did what".
//
//   await logActivity({ actorId, action: "moved task \"X\" to Done",
//     entityType: "task", entityId: task.id, groupId, projectId });
//
// groupId / projectId let the group page and project page show
// their own feeds. Pass `tx` to make it part of a db.transaction.
// =============================================================

import "server-only";
import { db, type DbOrTx } from "@/db";
import { activityLogs } from "@/db/schema";

export async function logActivity(
  entry: {
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    groupId?: string | null;
    projectId?: string | null;
  },
  tx: DbOrTx = db,
) {
  await tx.insert(activityLogs).values({ ...entry, groupId: entry.groupId ?? null, projectId: entry.projectId ?? null });
}
