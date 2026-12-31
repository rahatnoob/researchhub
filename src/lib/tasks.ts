// Loading a task with what its permission checks need (tenant-scoped).
import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tasks } from "@/db/schema";
import { getTenantProjectAccess } from "./projects";
import { toTenantScope, type TenantContext, type TenantScope } from "./tenant-core";

export async function loadTenantTaskAccess(ctx: TenantContext | TenantScope, taskId: string) {
  const scope = toTenantScope(ctx);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId.slice(0, 100)));
  if (!task) return undefined;
  const access = await getTenantProjectAccess(scope, task.projectId);
  if (!access) return undefined;
  return {
    task,
    ...access,
    canEditChecklist: access.canView && (access.canManage || task.assigneeId === scope.userId || task.createdById === scope.userId),
    canAttach: access.canView && (access.canManage || access.isMember || task.assigneeId === scope.userId),
  };
}
