// =============================================================
// NOTIFICATIONS — the logged-in user's own notifications, newest
// first. Unread ones are highlighted. Clicking one marks it read
// and opens the page it's about.
// =============================================================

import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { fullDateTime, relativeTime } from "@/lib/dates";
import { Card, EmptyState, PageHeader, cn } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { markAllRead, openNotification } from "./actions";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const user = await requireUser();
  const list = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, user.id)) // only your own
    .orderBy(desc(notifications.createdAt))
    .limit(100);
  const unread = list.filter((n) => !n.read).length;

  return (
    <>
      <PageHeader
        title="Notifications"
        description={unread > 0 ? `${unread} unread` : "You're all caught up."}
        actions={
          unread > 0 && (
            <ActionForm action={markAllRead} success="All notifications marked as read">
              <SubmitButton variant="secondary">Mark all as read</SubmitButton>
            </ActionForm>
          )
        }
      />
      {list.length === 0 ? (
        <EmptyState>No notifications yet. You&apos;ll be told here when someone assigns you a task or comments on your work.</EmptyState>
      ) : (
        <Card padding="p-0">
          <ul className="divide-y divide-slate-100">
            {list.map((n) => (
              <li key={n.id}>
                <form action={openNotification}>
                  <input type="hidden" name="notificationId" value={n.id} />
                  <button
                    type="submit"
                    className={cn(
                      "flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50",
                      !n.read && "bg-indigo-50/60",
                    )}
                  >
                    {/* the dot marks unread items */}
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-indigo-600")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-sm", n.read ? "text-slate-600" : "font-medium text-slate-900")}>
                        {n.message}
                        {!n.read && <span className="sr-only"> (unread)</span>}
                      </span>
                      <time dateTime={n.createdAt.toISOString()} title={fullDateTime(n.createdAt)} className="text-xs text-slate-500">
                        {relativeTime(n.createdAt)}
                      </time>
                    </span>
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
