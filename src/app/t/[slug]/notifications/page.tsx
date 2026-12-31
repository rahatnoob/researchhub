import Link from "next/link";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { fullDateTime, relativeTime } from "@/lib/dates";
import { requireTenantAccess } from "@/lib/tenant";
import { Card, EmptyState, FilterLinks, PageHeader, cn } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { clearReadNotifications, deleteNotification, markAllRead, openNotification, toggleNotificationRead } from "./actions";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage({ params, searchParams }: PageProps<"/t/[slug]/notifications">) {
  const { slug } = await params;
  const sp = await searchParams;
  const filter = sp.filter === "unread" ? "unread" : "all";
  const ctx = await requireTenantAccess(slug);
  const all = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, ctx.user.id),
        or(eq(notifications.tenantId, ctx.tenant.id), isNull(notifications.tenantId)),
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(100);
  const unread = all.filter((n) => !n.read).length;
  const readCount = all.length - unread;
  const list = filter === "unread" ? all.filter((n) => !n.read) : all;

  return (
    <>
      <PageHeader
        title="Notifications"
        description={unread > 0 ? `${unread} unread` : "You're all caught up."}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/account" className="px-2 py-1.5 text-sm font-medium text-indigo-600 hover:text-indigo-700">
              Preferences
            </Link>
            {readCount > 0 && (
              <ActionForm action={clearReadNotifications} success="Cleared read notifications">
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <SubmitButton variant="ghost" className="text-slate-600">
                  Clear read
                </SubmitButton>
              </ActionForm>
            )}
            {unread > 0 && (
              <ActionForm action={markAllRead} success="All notifications marked as read">
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <SubmitButton variant="secondary">Mark all as read</SubmitButton>
              </ActionForm>
            )}
          </div>
        }
      />
      <div className="mb-4">
        <FilterLinks
          label="Filter notifications"
          items={[
            { href: `${ctx.basePath}/notifications`, label: `All (${all.length})`, active: filter === "all" },
            { href: `${ctx.basePath}/notifications?filter=unread`, label: `Unread (${unread})`, active: filter === "unread" },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <EmptyState>
          {filter === "unread"
            ? "No unread notifications."
            : "No notifications yet. You'll be told here when someone assigns you a task or comments on your work."}
        </EmptyState>
      ) : (
        <Card padding="p-0">
          <ul className="divide-y divide-slate-100">
            {list.map((n) => (
              <li
                key={n.id}
                className={cn("flex flex-wrap items-center justify-between gap-2 pr-3 hover:bg-slate-50", !n.read && "bg-indigo-50/60")}
              >
                <form action={openNotification} className="min-w-0 flex-1">
                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                  <input type="hidden" name="notificationId" value={n.id} />
                  <button type="submit" className="flex w-full items-start gap-3 px-4 py-3 text-left">
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-indigo-600")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-sm", n.read ? "text-slate-600" : "font-medium text-slate-900")}>
                        {n.message}
                        {n.tenantId === null && (
                          <span className="ml-2 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            Account
                          </span>
                        )}
                        {!n.read && <span className="sr-only"> (unread)</span>}
                      </span>
                      <time dateTime={n.createdAt.toISOString()} title={fullDateTime(n.createdAt)} className="text-xs text-slate-500">
                        {relativeTime(n.createdAt)}
                      </time>
                    </span>
                  </button>
                </form>
                <div className="flex shrink-0 items-center gap-1 pl-4 pb-2 sm:pb-0 sm:pl-0">
                  <ActionForm action={toggleNotificationRead} success={n.read ? "Marked as unread" : "Marked as read"}>
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                    <input type="hidden" name="notificationId" value={n.id} />
                    <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-slate-600 hover:bg-slate-200/60">
                      {n.read ? "Mark unread" : "Mark read"}
                    </SubmitButton>
                  </ActionForm>
                  <ActionForm action={deleteNotification} success="Notification deleted">
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                    <input type="hidden" name="notificationId" value={n.id} />
                    <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50">
                      Delete
                    </SubmitButton>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
