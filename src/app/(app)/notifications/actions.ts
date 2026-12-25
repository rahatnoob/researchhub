// =============================================================
// NOTIFICATION ACTIONS — open one (mark read + go to its link),
// and mark all as read. A user can only ever touch their OWN
// notifications: every query filters by the logged-in user's id.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { safeLocalPath } from "@/lib/url";

export async function openNotification(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("notificationId") ?? "");
  const own = and(eq(notifications.id, id), eq(notifications.userId, user.id));

  const [n] = await db.select({ link: notifications.link }).from(notifications).where(own);
  if (!n) redirect("/notifications"); // not yours, or gone: nothing to open

  await db.update(notifications).set({ read: true }).where(own);
  revalidatePath("/", "layout"); // the bell count is on every page
  // Only follow links inside our own site
  redirect(safeLocalPath(n.link, "/notifications"));
}

export async function markAllRead() {
  const user = await requireUser();
  await db
    .update(notifications)
    .set({ read: true })
    .where(and(eq(notifications.userId, user.id), eq(notifications.read, false)));
  revalidatePath("/", "layout");
}
