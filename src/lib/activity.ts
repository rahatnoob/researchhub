// =============================================================
// ACTIVITY LOG — the one place that records "who did what".
// Always scoped to a tenantId. Pass `tx` to include in a transaction.
// =============================================================

import "server-only";
import { db, type DbOrTx } from "@/db";
import { activityLogs } from "@/db/schema";

export async function logActivity(
  entry: {
    tenantId: string;
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    groupId?: string | null;
    projectId?: string | null;
  },
  tx: DbOrTx = db,
) {
  await tx.insert(activityLogs).values({
    ...entry,
    groupId: entry.groupId ?? null,
    projectId: entry.projectId ?? null,
  });
}
