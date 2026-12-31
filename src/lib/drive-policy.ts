import "server-only";
import { and, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { groupStoragePolicies, individualStorageOverrides, workspaceStoragePolicies } from "@/db/schema";
import { getTenantGroup } from "@/lib/groups";
import { scopedDrive, type DriveScope } from "@/lib/personal-drive";
import { getEffectiveGroupPermissions } from "@/lib/rbac";
import { getTenantApiAccess, toTenantScope } from "@/lib/tenant";
import { selectDriveScope, type PolicyContext } from "@/lib/storage-policy";

export async function storagePolicyContext(
  tenantId: string,
  groupId: string | null,
  userId: string,
  store: DbOrTx = db,
): Promise<PolicyContext> {
  const [workspace, group, individual] = await Promise.all([
    store.query.workspaceStoragePolicies.findFirst({ where: eq(workspaceStoragePolicies.tenantId, tenantId) }),
    groupId ? store.query.groupStoragePolicies.findFirst({ where: eq(groupStoragePolicies.groupId, groupId) }) : null,
    store.query.individualStorageOverrides.findFirst({
      where: and(eq(individualStorageOverrides.tenantId, tenantId), eq(individualStorageOverrides.userId, userId)),
    }),
  ]);
  return { workspace: workspace ?? null, groupMode: group?.mode, individualOverride: !!individual };
}

export type ResearchDestination =
  | { type: "legacy" }
  | { type: "unavailable"; message: string }
  | { type: "drive"; connection: NonNullable<Awaited<ReturnType<typeof scopedDrive>>> };

export async function researchDestination(
  userId: string,
  tenantId: string | null,
  groupId: string | null,
  store: DbOrTx = db,
): Promise<ResearchDestination> {
  const scope = tenantId
    ? selectDriveScope({ tenantId, groupId, userId }, await storagePolicyContext(tenantId, groupId, userId, store))
    : { scope: "individual" as const, id: userId };
  if (!scope) return { type: "legacy" };
  const connection = await scopedDrive(scope.scope, scope.id, store);
  if (connection?.sealedToken) return { type: "drive", connection };
  if (!tenantId && !connection) return { type: "legacy" };
  return {
    type: "unavailable",
    message: scope.scope === "individual"
      ? "Connect your Google Drive before uploading."
      : `An admin needs to connect the ${scope.scope} Google Drive before uploading.`,
  };
}

export async function managedDriveScope(slug: string, groupId?: string) {
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return null;
  const { ctx } = access;
  if (groupId) {
    const group = await getTenantGroup(ctx.tenant.id, groupId);
    if (!group) return null;
    const permissions = await getEffectiveGroupPermissions(toTenantScope(ctx), group.id, { supervisorId: group.supervisorId });
    if (!permissions.permissions.has("manage_group")) return null;
    return { ctx, scope: "group" as const satisfies DriveScope, id: group.id, path: `${ctx.basePath}/groups/${group.id}` };
  }
  if (!ctx.membership.permissions.has("manage_workspace")) return null;
  return { ctx, scope: "workspace" as const satisfies DriveScope, id: ctx.tenant.id, path: `${ctx.basePath}/admin/settings` };
}
