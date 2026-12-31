import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { securityEvents, SECURITY_EVENT_TYPES, users } from "@/db/schema";
import { fullDateTime, relativeTime } from "@/lib/dates";
import { requireTenantPermission } from "@/lib/tenant";
import { Card, EmptyState, PageHeader, cn } from "@/components/ui";

export const metadata = { title: "Security log" };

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
  totp_reset: "2FA reset by admin",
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

const TENANT_FILTER_TYPES: readonly (typeof SECURITY_EVENT_TYPES)[number][] = [
  "permission_denied",
  "rate_limited",
  "role_changed",
  "role_created",
  "role_updated",
  "role_deleted",
  "member_roles_updated",
  "group_overrides_updated",
  "settings_changed",
  "member_invited",
  "member_updated",
  "member_disabled",
  "member_enabled",
  "member_removed",
  "member_left",
  "invite_cancelled",
];

const TYPE_STYLE: Partial<Record<(typeof SECURITY_EVENT_TYPES)[number], string>> = {
  login_failed: "bg-amber-50 text-amber-800 ring-amber-200",
  login_locked: "bg-rose-50 text-rose-700 ring-rose-200",
  permission_denied: "bg-rose-50 text-rose-700 ring-rose-200",
  rate_limited: "bg-orange-50 text-orange-800 ring-orange-200",
};

export default async function SecurityLogPage({ params, searchParams }: PageProps<"/t/[slug]/admin/security">) {
  const { slug } = await params;
  const ctx = await requireTenantPermission(slug, "view_security_log");
  const { type } = await searchParams;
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
    })
    .from(securityEvents)
    .leftJoin(users, eq(securityEvents.userId, users.id))
    .where(and(eq(securityEvents.tenantId, ctx.tenant.id), filter ? eq(securityEvents.type, filter) : undefined))
    .orderBy(desc(securityEvents.createdAt))
    .limit(100);

  return (
    <>
      <PageHeader title="Security log" description={`The last 100 security events for ${ctx.tenant.name}, newest first.`} />

      <nav aria-label="Filter by type" className="mb-4 flex flex-wrap gap-2">
        {[undefined, ...TENANT_FILTER_TYPES].map((t) => (
          <Link
            key={t ?? "all"}
            href={t ? `${ctx.basePath}/admin/security?type=${t}` : `${ctx.basePath}/admin/security`}
            aria-current={filter === t ? "page" : undefined}
            className={cn(
              "rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset",
              filter === t ? "bg-indigo-600 text-white ring-indigo-600" : "bg-surface text-slate-700 ring-slate-200 hover:bg-slate-50",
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
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Who</th>
                <th className="px-4 py-3 font-medium">Details</th>
                <th className="px-4 py-3 font-medium">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                    <time dateTime={e.createdAt.toISOString()} title={fullDateTime(e.createdAt)}>
                      {relativeTime(e.createdAt)}
                    </time>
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
