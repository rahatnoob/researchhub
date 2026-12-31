import "server-only";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { users, zoteroKeys, researchGroups } from "@/db/schema";
import { admin2faRequired, emailEnabled } from "./config";
import { getUserTenants, hasAnyActiveTenantAdminRole } from "./tenant-core";
import { getTenantLibraryAccess } from "./library";
import { sha256 } from "./crypto";

import { usesBlob } from "./storage";
export const storageReady = () => !process.env.VERCEL || usesBlob();
export const PART = 3 * 1024 * 1024;
export const QUOTA = Number(process.env.ZOTERO_QUOTA_MB || 2048) * 1024 * 1024;

// Re-evaluate membership and group overrides on every upload, download or revocation.
export async function storageScope(owner: string, groupId: string | null) {
  const memberships = await getUserTenants(owner);
  if (!groupId) return memberships.length ? { canAdd: true, canManage: true, path: "/account/zotero" } : null;
  const [group] = await db
    .select({ tenantId: researchGroups.tenantId })
    .from(researchGroups)
    .where(eq(researchGroups.id, groupId));
  const member = memberships.find((m) => m.tenant.id === group?.tenantId);
  if (!member) return null;
  const access = await getTenantLibraryAccess({ tenantId: member.tenant.id, userId: owner, role: member.role }, groupId);
  return access?.canView
    ? {
        canAdd: access.canAdd,
        canManage: access.canManage,
        path: `/t/${member.tenant.slug}/groups/${groupId}/library/zotero`,
      }
    : null;
}

export async function connector(req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer (rh_[\w-]{43})$/)?.[1];
  if (!token) return null;
  const row = await zoteroIdentity(token);
  if (!row || row.scope === DAV_SCOPE) return null;
  const groupId = row.scope || null;
  const access = await storageScope(row.user.id, groupId);
  return access?.canAdd ? { owner: row.user.id, groupId, path: access.path } : null;
}

export const DAV_SCOPE = "@personal-webdav";

export async function zoteroIdentity(token: string) {
  const [row] = await db
    .select({ user: users, scope: zoteroKeys.scope })
    .from(zoteroKeys)
    .innerJoin(users, and(eq(users.id, zoteroKeys.owner), eq(users.sessionVersion, zoteroKeys.sessionVersion)))
    .where(and(eq(zoteroKeys.digest, sha256(token)), gt(zoteroKeys.expires, new Date())));
  if (!row) return null;
  const { user } = row;
  if (user.disabled || user.mustChangePassword || (!user.emailVerifiedAt && emailEnabled())) return null;
  if (!user.totpEnabledAt && admin2faRequired() && (user.isSuperAdmin || (await hasAnyActiveTenantAdminRole(user.id))))
    return null;
  return row;
}
