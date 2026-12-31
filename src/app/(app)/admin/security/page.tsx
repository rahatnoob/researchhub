// =============================================================
// ADMIN → SECURITY LOG  (admins only)
// The last 100 security events: failed logins, lockouts, refused
// permission checks, rate-limit hits, role changes, disables and
// password resets. Filter by type with the links at the top.
// =============================================================

import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { securityEvents, SECURITY_EVENT_TYPES, users } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { fullDateTime, relativeTime } from "@/lib/dates";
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
  password_changed: "Password changed",
  password_change_failed: "Wrong password (change)",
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
};

const TYPE_STYLE: Partial<Record<(typeof SECURITY_EVENT_TYPES)[number], string>> = {
  password_change_failed: "bg-amber-50 text-amber-800 ring-amber-200",
  login_failed: "bg-amber-50 text-amber-800 ring-amber-200",
  login_locked: "bg-rose-50 text-rose-700 ring-rose-200",
  permission_denied: "bg-rose-50 text-rose-700 ring-rose-200",
  rate_limited: "bg-orange-50 text-orange-800 ring-orange-200",
};

export default async function SecurityLogPage({ searchParams }: PageProps<"/admin/security">) {
  await requireRole("admin");
  const { type } = await searchParams;
  // Only accept a known type; anything else shows all events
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
    .where(filter ? eq(securityEvents.type, filter) : undefined)
    .orderBy(desc(securityEvents.createdAt))
    .limit(100);

  return (
    <>
      <PageHeader title="Security log" description="The last 100 security events, newest first." />

      <nav aria-label="Filter by type" className="mb-4 flex flex-wrap gap-2">
        {[undefined, ...SECURITY_EVENT_TYPES].map((t) => (
          <Link
            key={t ?? "all"}
            href={t ? `/admin/security?type=${t}` : "/admin/security"}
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
