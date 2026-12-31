// =============================================================
// PLATFORM SETTINGS — singleton tenancy configuration stored in
// `platform_settings` (row id = 1). Pure server/DB module (no
// next/* or react imports so scripts and unit tests can import it).
// =============================================================

import "server-only";
import { asc, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { platformSettings, tenants, type Tenant } from "@/db/schema";

export type PlatformSettings = {
  multiTenantEnabled: boolean;
  allowSelfServeWorkspaces: boolean;
  primaryTenantId: string | null;
};

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  multiTenantEnabled: true,
  allowSelfServeWorkspaces: true,
  primaryTenantId: "tenant-default",
};

export async function getPlatformSettings(database: DbOrTx = db): Promise<PlatformSettings> {
  const [row] = await database
    .select({
      multiTenantEnabled: platformSettings.multiTenantEnabled,
      allowSelfServeWorkspaces: platformSettings.allowSelfServeWorkspaces,
      primaryTenantId: platformSettings.primaryTenantId,
    })
    .from(platformSettings)
    .where(eq(platformSettings.id, 1))
    .limit(1);
  if (!row) return { ...DEFAULT_PLATFORM_SETTINGS };
  return row;
}

export async function resolvePrimaryTenant(
  settings?: PlatformSettings,
  database: DbOrTx = db,
): Promise<Tenant | null> {
  const current = settings ?? (await getPlatformSettings(database));

  if (current.primaryTenantId) {
    const [preferred] = await database
      .select()
      .from(tenants)
      .where(eq(tenants.id, current.primaryTenantId))
      .limit(1);
    if (preferred && preferred.status === "active") return preferred;
  }

  const [defaultTenant] = await database
    .select()
    .from(tenants)
    .where(eq(tenants.id, "tenant-default"))
    .limit(1);
  if (defaultTenant && defaultTenant.status === "active") return defaultTenant;

  const [oldest] = await database
    .select()
    .from(tenants)
    .where(eq(tenants.status, "active"))
    .orderBy(asc(tenants.createdAt))
    .limit(1);
  return oldest ?? null;
}

export async function isTenantEnabledByPlatform(
  tenantId: string,
  settings?: PlatformSettings,
  database: DbOrTx = db,
): Promise<boolean> {
  const current = settings ?? (await getPlatformSettings(database));
  if (current.multiTenantEnabled) return true;
  const primary = await resolvePrimaryTenant(current, database);
  return primary !== null && primary.id === tenantId;
}

export async function updatePlatformSettings(
  input: {
    multiTenantEnabled: boolean;
    allowSelfServeWorkspaces: boolean;
    primaryTenantId: string | null;
  },
  database: DbOrTx = db,
): Promise<
  | { ok: true; settings: PlatformSettings }
  | { ok: false; reason: "invalid_primary_tenant" }
> {
  let primaryId = input.primaryTenantId?.trim() || null;

  if (!input.multiTenantEnabled) {
    if (!primaryId) return { ok: false, reason: "invalid_primary_tenant" };
    const [tenant] = await database
      .select({ id: tenants.id, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, primaryId))
      .limit(1);
    if (!tenant || tenant.status !== "active") {
      return { ok: false, reason: "invalid_primary_tenant" };
    }
  } else if (primaryId) {
    const [tenant] = await database
      .select({ id: tenants.id, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, primaryId))
      .limit(1);
    if (!tenant || tenant.status !== "active") {
      primaryId = null;
    }
  }

  const next: PlatformSettings = {
    multiTenantEnabled: input.multiTenantEnabled,
    allowSelfServeWorkspaces: input.allowSelfServeWorkspaces,
    primaryTenantId: primaryId,
  };

  await database
    .insert(platformSettings)
    .values({ id: 1, ...next, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.id,
      set: { ...next, updatedAt: new Date() },
    });

  return { ok: true, settings: next };
}
