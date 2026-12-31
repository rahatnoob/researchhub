"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { and, count, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { QUARTILES, VENUE_REVIEW_POLICIES, submissions, venues } from "@/db/schema";
import { parseDateInput } from "@/lib/dates";
import type { FormState } from "@/lib/form-state";
import { requireTenantPermission } from "@/lib/tenant";

const VenueSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(200),
  type: z.string().max(40),
  publisher: z.string().trim().max(100),
  quartile: z.union([z.enum(QUARTILES), z.literal("")], "Choose a quartile"),
  url: z.union([z.url({ protocol: /^https?$/, error: "Enter a full web address, starting with https://" }).max(500), z.literal("")]),
  deadline: z.string().max(100),
  acceptsSystematicReviews: z.union([z.enum(VENUE_REVIEW_POLICIES), z.literal("")]),
  indexingNote: z.string().trim().max(200),
  openAccessFeeNote: z.string().trim().max(200),
  methodExpectations: z.string().trim().max(300),
});

function readVenue(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    type: String(formData.get("type") ?? ""),
    publisher: String(formData.get("publisher") ?? ""),
    quartile: String(formData.get("quartile") ?? ""),
    url: String(formData.get("url") ?? "").trim(),
    deadline: String(formData.get("deadline") ?? ""),
    acceptsSystematicReviews: String(formData.get("acceptsSystematicReviews") ?? ""),
    indexingNote: String(formData.get("indexingNote") ?? ""),
    openAccessFeeNote: String(formData.get("openAccessFeeNote") ?? ""),
    methodExpectations: String(formData.get("methodExpectations") ?? ""),
  };
}

function toRow(d: z.infer<typeof VenueSchema>) {
  return {
    name: d.name,
    type: d.type,
    publisher: d.publisher || null,
    quartile: d.type === "journal" && d.quartile ? d.quartile : null,
    url: d.url || null,
    deadline: parseDateInput(d.deadline),
    acceptsSystematicReviews: d.acceptsSystematicReviews || null,
    indexingNote: d.indexingNote || null,
    openAccessFeeNote: d.openAccessFeeNote || null,
    methodExpectations: d.methodExpectations || null,
  };
}

function refresh(basePath: string) {
  revalidatePath(`${basePath}/venues`, "layout");
  revalidatePath(`${basePath}/dashboard`);
}

function parseVenue(formData: FormData, allowedTypes: string[]) {
  const values = readVenue(formData);
  const parsed = VenueSchema.safeParse(values);
  if (!parsed.success) return { ok: false as const, state: { errors: z.flattenError(parsed.error).fieldErrors, values } };
  if (!allowedTypes.includes(parsed.data.type)) {
    return { ok: false as const, state: { errors: { type: ["Choose a type from the list"] }, values } };
  }
  return { ok: true as const, data: parsed.data };
}

export async function createVenue(_prev: FormState, formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_venues");
  const parsed = parseVenue(formData, ctx.tenant.venueTypes);
  if (!parsed.ok) return parsed.state;
  await db.insert(venues).values({ tenantId: ctx.tenant.id, ...toRow(parsed.data) });
  refresh(ctx.basePath);
  return { success: `${parsed.data.name} added` };
}

export async function updateVenue(_prev: FormState, formData: FormData): Promise<FormState> {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_venues");
  const id = String(formData.get("venueId") ?? "");
  const [existing] = await db
    .select({ id: venues.id, type: venues.type })
    .from(venues)
    .where(and(eq(venues.id, id), eq(venues.tenantId, ctx.tenant.id)));
  if (!existing) notFound();
  const allowedTypes = [...new Set([...ctx.tenant.venueTypes, existing.type])];
  const parsed = parseVenue(formData, allowedTypes);
  if (!parsed.ok) return parsed.state;
  await db
    .update(venues)
    .set(toRow(parsed.data))
    .where(and(eq(venues.id, id), eq(venues.tenantId, ctx.tenant.id)));
  refresh(ctx.basePath);
  redirect(`${ctx.basePath}/venues`);
}

export async function deleteVenue(formData: FormData) {
  const slug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantPermission(slug, "manage_venues");
  const id = String(formData.get("venueId") ?? "");
  const [used] = await db
    .select({ n: count() })
    .from(submissions)
    .where(and(eq(submissions.tenantId, ctx.tenant.id), eq(submissions.venueId, id)));
  if (used.n > 0) return { message: "Papers use this venue, so it can't be deleted." };
  await db.delete(venues).where(and(eq(venues.id, id), eq(venues.tenantId, ctx.tenant.id)));
  refresh(ctx.basePath);
  return { success: "Venue deleted" };
}
