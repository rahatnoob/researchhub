import Link from "next/link";
import { DirectoryControls, directoryPage, pageSize } from "@/components/directory";
import { SearchBox } from "@/components/search-box";
import { withParams, textParam } from "@/lib/url";
import { contains } from "@/lib/search";
import { and, asc, or, gte, lt, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { securityEvents, SECURITY_EVENT_TYPES, tenants, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import { fullDateTime, relativeTime } from "@/lib/dates";
import { Card, EmptyState, PageHeader, cn } from "@/components/ui";

export const metadata = { title: "Platform security log" };

const TYPE_LABEL: Record<(typeof SECURITY_EVENT_TYPES)[number], string> = {
  login_failed: "Failed login",
  login_locked: "Lockout",
  permission_denied: "Permission refused",
  rate_limited: "Rate limit",
  role_changed: "Role change",
  user_disabled: "Disabled",
  user_enabled: "Enabled",
  password_reset: "Password reset",
  settings_changed: "Settings",
  email_failed: "Email failed",
  email_verified: "Email verified",
  reset_requested: "Reset requested",
  reset_completed: "Reset completed",
  email_changed: "Email changed",
  totp_enabled: "2FA on",
  totp_disabled: "2FA off",
  totp_reset: "2FA reset",
  totp_failed: "Wrong 2FA code",
  recovery_code_used: "Recovery code used",
  new_device_login: "New device",
  device_logged_out: "Device logged out",
  bot_check_failed: "Bot check failed",
  pwned_check_unavailable: "Leak check down",
  tenant_created: "Workspace created",
  tenant_updated: "Workspace updated",
  tenant_suspended: "Workspace suspended",
  tenant_reactivated: "Workspace reactivated",
  tenant_deleted: "Workspace deleted",
  user_created: "User created",
  user_updated: "User updated",
  user_deleted: "User deleted",
  member_invited: "Member invited",
  member_updated: "Member updated",
  member_removed: "Member removed",
  member_left: "Member left",
  member_disabled: "Member disabled",
  member_enabled: "Member enabled",
  invite_cancelled: "Invite cancelled",
  role_created: "Role created",
  role_updated: "Role updated",
  role_deleted: "Role deleted",
  member_roles_updated: "Member roles",
  group_overrides_updated: "Group permissions",
  super_admin_changed: "Super-admin changed",
  platform_settings_changed: "Platform settings",
};

const TYPE_STYLE: Partial<Record<(typeof SECURITY_EVENT_TYPES)[number], string>> = {
  login_failed: "bg-amber-50 text-amber-800 ring-amber-200",
  login_locked: "bg-rose-50 text-rose-700 ring-rose-200",
  permission_denied: "bg-rose-50 text-rose-700 ring-rose-200",
  rate_limited: "bg-orange-50 text-orange-800 ring-orange-200",
  tenant_suspended: "bg-rose-50 text-rose-700 ring-rose-200",
  tenant_deleted: "bg-rose-50 text-rose-700 ring-rose-200",
  user_deleted: "bg-rose-50 text-rose-700 ring-rose-200",
};

export default async function PlatformSecurityLogPage({ searchParams }: PageProps<"/platform/security">) {
  await requireSuperAdmin();
  const params = await searchParams;
  const { type } = params;
  const { offset } = directoryPage(params);
  const q = textParam(params.q);
  const workspace = textParam(params.workspace);
  const list = await db.select({ id: tenants.id, name: tenants.name }).from(tenants).orderBy(asc(tenants.name));
  const from = Date.parse(textParam(params.from) + "T00:00:00Z");
  const to = Date.parse(textParam(params.to) + "T00:00:00Z");
  const filter = SECURITY_EVENT_TYPES.find((t) => t === type);

  const events = await db
    .select({
      id: securityEvents.id,
      type: securityEvents.type,
      email: securityEvents.email,
      ip: securityEvents.ip,
      detail: securityEvents.detail,
      createdAt: securityEvents.createdAt,
      actor: users.name,
      tenantSlug: tenants.slug,
    })
    .from(securityEvents)
    .leftJoin(users, eq(securityEvents.userId, users.id))
    .leftJoin(tenants, eq(securityEvents.tenantId, tenants.id))
    .where(
      and(
        filter ? eq(securityEvents.type, filter) : undefined,
        workspace ? eq(securityEvents.tenantId, workspace) : undefined,
        q ? or(contains(users.name, q), contains(users.email, q), contains(securityEvents.email, q)) : undefined,
        Number.isFinite(from) ? gte(securityEvents.createdAt, new Date(from)) : undefined,
        Number.isFinite(to) ? lt(securityEvents.createdAt, new Date(to + 86400000)) : undefined,
      ),
    )
    .orderBy(desc(securityEvents.createdAt), desc(securityEvents.id))
    .limit(pageSize + 1)
    .offset(offset);

  return (
    <>
      <PageHeader
        title="Platform security log"
        description="Search platform and workspace events by actor or affected email."
      />
      <SearchBox label="Actor or email" />
      <DirectoryControls
        dates
        path="/platform/security"
        params={params}
        more={events.length > pageSize}
        filters={[["workspace", "All workspaces", list.map((t) => [t.id, t.name] as [string, string])]]}
      />

      <nav aria-label="Filter by type" className="mb-4 flex flex-wrap gap-2">
        {[undefined, ...SECURITY_EVENT_TYPES].map((t) => (
          <Link
            key={t ?? "all"}
            href={withParams("/platform/security", params, { type: t, page: undefined })}
            aria-current={filter === t ? "page" : undefined}
            className={cn(
              "rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset",
              filter === t
                ? "bg-indigo-600 text-white ring-indigo-600"
                : "bg-surface text-slate-700 ring-slate-200 hover:bg-slate-50",
            )}
          >
            {t ? TYPE_LABEL[t] : "All"}
          </Link>
        ))}
      </nav>

      {events.length === 0 ? (
        <EmptyState>No security events{filter ? " of this type" : ""} yet.</EmptyState>
      ) : (
        <Card className="relative overflow-x-auto" padding="p-0">
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Scope</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Who</th>
                <th className="px-4 py-3 font-medium">Details</th>
                <th className="px-4 py-3 font-medium">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.slice(0, pageSize).map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                    <time dateTime={e.createdAt.toISOString()} title={fullDateTime(e.createdAt)}>
                      {relativeTime(e.createdAt)}
                    </time>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {e.tenantSlug ?? "Platform"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
                        TYPE_STYLE[e.type] ?? "bg-slate-100 text-slate-700 ring-slate-200",
                      )}
                    >
                      {TYPE_LABEL[e.type]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {e.actor && <div className="font-medium">{e.actor}</div>}
                    {e.email && <div className="text-xs text-slate-500">{e.email}</div>}
                    {!e.actor && !e.email && "—"}
                  </td>
                  <td className="px-4 py-3 break-words text-slate-600">{e.detail ?? "—"}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">{e.ip ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
