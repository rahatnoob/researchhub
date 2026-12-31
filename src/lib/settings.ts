// =============================================================
// TENANT SETTINGS — per-workspace name, logo, accent colour,
// registration policy, venue types, research areas, deadlines,
// week start day and timezone stored directly on `tenants`.
// =============================================================

import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tenants, type Tenant } from "@/db/schema";

export type TenantSettings = Pick<
  Tenant,
  | "id"
  | "slug"
  | "name"
  | "description"
  | "status"
  | "logoKey"
  | "logoType"
  | "accentColor"
  | "registrationMode"
  | "allowedDomains"
  | "venueTypes"
  | "researchAreas"
  | "deadlineWarningDays"
  | "weekStartsOn"
  | "timezone"
  | "updatedAt"
>;

// "journal" → "Journal", "book_chapter" → "Book chapter"
export function labelFor(value: string) {
  const text = value.replace(/[_-]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const getTenantSettings = cache(async (tenantId: string): Promise<TenantSettings | null> => {
  const [row] = await db
    .select({
      id: tenants.id,
      slug: tenants.slug,
      name: tenants.name,
      description: tenants.description,
      status: tenants.status,
      logoKey: tenants.logoKey,
      logoType: tenants.logoType,
      accentColor: tenants.accentColor,
      registrationMode: tenants.registrationMode,
      allowedDomains: tenants.allowedDomains,
      venueTypes: tenants.venueTypes,
      researchAreas: tenants.researchAreas,
      deadlineWarningDays: tenants.deadlineWarningDays,
      weekStartsOn: tenants.weekStartsOn,
      timezone: tenants.timezone,
      updatedAt: tenants.updatedAt,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return row ?? null;
});

export function tenantLogoUrl(tenant: Pick<Tenant, "slug" | "logoKey">) {
  return tenant.logoKey
    ? `/api/t/${encodeURIComponent(tenant.slug)}/logo?v=${encodeURIComponent(tenant.logoKey.split("/").pop() ?? "")}`
    : null;
}
