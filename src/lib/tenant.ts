// =============================================================
// TENANT REQUEST LAYER — Next.js request-scoped tenant checks
// for pages, server actions, and API routes under /t/[slug].
//
// Super-admin privacy rule: users.isSuperAdmin does NOT bypass
// missing or disabled tenant memberships.
// =============================================================

import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { gateError, getCurrentUser, requireUser, type CurrentUser, type RequireOptions, type Role } from "./auth";
import { hasAnyPermission, type PermissionKey } from "./permissions";
import { getMemberRbac } from "./rbac";
import { denyAccess, logSecurityEvent } from "./security-log";
import { getPlatformSettings, isTenantEnabledByPlatform, resolvePrimaryTenant } from "./platform-settings";
import {
  extractTenantSlugFromPathname,
  getTenantBySlug,
  getTenantMembership,
  isActiveTenantMember,
  tenantPath,
  type TenantContext,
} from "./tenant-core";

export * from "./tenant-core";
export { getPlatformSettings, isTenantEnabledByPlatform, resolvePrimaryTenant };

export const getPlatformSettingsCached = cache(async () => {
  return getPlatformSettings();
});

export const getPrimaryTenantCached = cache(async () => {
  const settings = await getPlatformSettingsCached();
  return resolvePrimaryTenant(settings);
});

export const getTenantBySlugCached = cache(async (slug: string) => {
  return getTenantBySlug(slug);
});

export const getTenantFromPath = cache(async () => {
  const pathname = (await headers()).get("x-pathname") ?? "";
  const slug = extractTenantSlugFromPathname(pathname);
  if (!slug) return null;
  return getTenantBySlugCached(slug);
});

export async function requireTenantAccess(
  slug: string,
  options?: RequireOptions & { allowSuspended?: boolean },
): Promise<TenantContext<CurrentUser>> {
  const user = await requireUser(options);
  const tenant = await getTenantBySlugCached(slug);
  if (!tenant) notFound();
  if (slug !== tenant.slug) {
    const h = await headers();
    const suffix = (h.get("x-pathname") ?? "").split("/").slice(3).join("/");
    redirect(`/t/${tenant.slug}/${suffix}${h.get("x-search") ?? ""}`);
  }

  const settings = await getPlatformSettingsCached();
  if (!settings.multiTenantEnabled) {
    const primary = await getPrimaryTenantCached();
    if (!primary || primary.id !== tenant.id) {
      if (primary && (await isActiveTenantMember(primary.id, user.id))) {
        redirect(tenantPath(primary.slug, "/dashboard"));
      }
      if (user.isSuperAdmin) redirect("/platform");
      redirect("/forbidden");
    }
  }

  const membership = await getTenantMembership(tenant.id, user.id);
  if (!membership || membership.disabled) {
    await denyAccess(
      user,
      membership?.disabled ? `disabled member of tenant ${tenant.slug}` : `non-member access to tenant ${tenant.slug}`,
      tenant.id,
    );
  }

  if (tenant.status !== "active" && !options?.allowSuspended) {
    redirect(tenantPath(tenant.slug, "/suspended"));
  }

  const rbac = await getMemberRbac(tenant.id, user.id, membership.role);

  return {
    tenant,
    user,
    membership: {
      role: rbac.derivedRole,
      designation: membership.designation,
      department: membership.department,
      joinedAt: membership.joinedAt,
      roles: rbac.displayRoles,
      assignedRoleIds: rbac.assignedRoleIds,
      defaultRoleId: rbac.defaultRole?.id ?? null,
      permissions: rbac.permissions,
      highestPosition: rbac.highestPosition,
    },
    basePath: `/t/${tenant.slug}`,
  };
}

export async function requireTenantPermission(
  slug: string,
  ...anyOf: PermissionKey[]
): Promise<TenantContext<CurrentUser>> {
  const ctx = await requireTenantAccess(slug);
  if (!hasAnyPermission(ctx.membership.permissions, anyOf)) {
    const path = (await headers()).get("x-pathname") ?? "an action";
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: `${anyOf.join("/")} required in ${ctx.tenant.slug}: ${path}`,
    });
    redirect(tenantPath(ctx.tenant.slug, "/forbidden"));
  }
  return ctx;
}

export async function requireTenantRole(slug: string, ...allowed: Role[]): Promise<TenantContext<CurrentUser>> {
  const ctx = await requireTenantAccess(slug);
  if (!allowed.includes(ctx.membership.role)) {
    const path = (await headers()).get("x-pathname") ?? "an action";
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: `${allowed.join("/")} only in ${ctx.tenant.slug}: ${path}`,
    });
    redirect(tenantPath(ctx.tenant.slug, "/forbidden"));
  }
  return ctx;
}

export async function getTenantApiAccess(
  slug: string,
  opts?: { roles?: Role[]; permissions?: PermissionKey[] },
): Promise<{ ok: true; ctx: TenantContext<CurrentUser> } | { ok: false; response: Response }> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, response: Response.json({ error: "Not logged in" }, { status: 401 }) };
  }
  const blocked = gateError(user);
  if (blocked) {
    return { ok: false, response: Response.json({ error: blocked }, { status: 403 }) };
  }

  const tenant = await getTenantBySlugCached(slug);
  if (!tenant) {
    return { ok: false, response: Response.json({ error: "Not found" }, { status: 404 }) };
  }
  if (tenant.status !== "active") {
    return { ok: false, response: Response.json({ error: "Workspace is suspended" }, { status: 403 }) };
  }
  if (!(await isTenantEnabledByPlatform(tenant.id))) {
    return { ok: false, response: Response.json({ error: "Multi-tenant mode is disabled" }, { status: 403 }) };
  }

  const membership = await getTenantMembership(tenant.id, user.id);
  if (!membership || membership.disabled) {
    await logSecurityEvent({
      tenantId: tenant.id,
      type: "permission_denied",
      userId: user.id,
      email: user.email,
      detail: `API access denied for tenant ${tenant.slug}`,
    });
    return { ok: false, response: Response.json({ error: "Forbidden" }, { status: 403 }) };
  }

  const rbac = await getMemberRbac(tenant.id, user.id, membership.role);

  if (opts?.permissions && !hasAnyPermission(rbac.permissions, opts.permissions)) {
    await logSecurityEvent({
      tenantId: tenant.id,
      type: "permission_denied",
      userId: user.id,
      email: user.email,
      detail: `API permission denied (${opts.permissions.join("/")} required) for tenant ${tenant.slug}`,
    });
    return { ok: false, response: Response.json({ error: "Forbidden" }, { status: 403 }) };
  }

  if (opts?.roles && !opts.roles.includes(rbac.derivedRole)) {
    await logSecurityEvent({
      tenantId: tenant.id,
      type: "permission_denied",
      userId: user.id,
      email: user.email,
      detail: `API role denied (${opts.roles.join("/")} only) for tenant ${tenant.slug}`,
    });
    return { ok: false, response: Response.json({ error: "Forbidden" }, { status: 403 }) };
  }

  return {
    ok: true,
    ctx: {
      tenant,
      user,
      membership: {
        role: rbac.derivedRole,
        designation: membership.designation,
        department: membership.department,
        joinedAt: membership.joinedAt,
        roles: rbac.displayRoles,
        assignedRoleIds: rbac.assignedRoleIds,
        defaultRoleId: rbac.defaultRole?.id ?? null,
        permissions: rbac.permissions,
        highestPosition: rbac.highestPosition,
      },
      basePath: `/t/${tenant.slug}`,
    },
  };
}
