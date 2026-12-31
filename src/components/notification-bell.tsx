// Bell icon with the number of unread notifications for the active tenant
// plus global account security alerts (tenant_id IS NULL).
import Link from "next/link";
import { and, count, eq, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";

export async function NotificationBell({
  userId,
  tenantId,
  tenantSlug,
}: {
  userId: string;
  tenantId: string;
  tenantSlug: string;
}) {
  const [{ n }] = await db
    .select({ n: count() })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.read, false),
        or(eq(notifications.tenantId, tenantId), isNull(notifications.tenantId)),
      ),
    );

  return (
    <Link
      href={`/t/${tenantSlug}/notifications`}
      aria-label={n > 0 ? `Notifications (${n} unread)` : "Notifications"}
      className="relative inline-flex size-9 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden>
        <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
      </svg>
      {n > 0 && (
        <span
          data-testid="unread-count"
          className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-rose-600 px-1 text-center text-[10px] leading-4 font-semibold text-white dark:bg-[#e11d48] dark:text-white"
        >
          {n > 99 ? "99+" : n}
        </span>
      )}
    </Link>
  );
}
