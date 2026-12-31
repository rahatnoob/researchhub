"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { tenantMemberships } from "@/db/schema";
import { appUrl } from "@/lib/config";
import { randomToken, sha256 } from "@/lib/crypto";
import { requireTenantAccess } from "@/lib/tenant";
import type { CalendarFeedState } from "@/components/calendar-feed-controls";

export async function createTenantCalendarFeed(_prev: CalendarFeedState, formData: FormData): Promise<CalendarFeedState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  const base = appUrl();
  if (!base) return { message: "The site address (APP_URL) isn't set up yet, so a calendar link can't be made." };

  const token = randomToken();
  await db
    .update(tenantMemberships)
    .set({ calendarTokenHash: sha256(token) })
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, ctx.user.id)));

  revalidatePath(`${ctx.basePath}/calendar`);
  return {
    success: "New calendar link made. Any older link for this workspace stopped working.",
    url: `${base}/api/calendar/${token}.ics`,
  };
}

export async function revokeTenantCalendarFeed(_prev: CalendarFeedState, formData: FormData): Promise<CalendarFeedState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(slug);
  await db
    .update(tenantMemberships)
    .set({ calendarTokenHash: null })
    .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, ctx.user.id)));

  revalidatePath(`${ctx.basePath}/calendar`);
  return { success: "Calendar link turned off for this workspace" };
}
