// =============================================================
// VENUE ACTIONS — add, edit, delete journals and conferences.
// Admins and supervisors only; researchers can only read.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { QUARTILES, submissions, venues } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { parseDateInput } from "@/lib/dates";
import { getSettings } from "@/lib/settings";
import type { FormState } from "@/lib/form-state";

const VenueSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(200),
  type: z.string().max(40),
  publisher: z.string().trim().max(100),
  quartile: z.union([z.enum(QUARTILES), z.literal("")], "Choose a quartile"),
  // Only http(s) links: a "javascript:" address in a link could run code
  url: z.union([z.url({ protocol: /^https?$/, error: "Enter a full web address, starting with https://" }).max(500), z.literal("")]),
  deadline: z.string().max(100),
});

function readVenue(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    type: String(formData.get("type") ?? ""),
    publisher: String(formData.get("publisher") ?? ""),
    quartile: String(formData.get("quartile") ?? ""),
    url: String(formData.get("url") ?? "").trim(),
    deadline: String(formData.get("deadline") ?? ""),
  };
}

// Turn checked form values into a database row
function toRow(d: z.infer<typeof VenueSchema>) {
  return {
    name: d.name,
    type: d.type,
    publisher: d.publisher || null,
    // Quartiles are a journal ranking; conferences never have one
    quartile: d.type === "journal" && d.quartile ? d.quartile : null,
    url: d.url || null,
    deadline: parseDateInput(d.deadline),
  };
}

function refresh() {
  revalidatePath("/venues", "layout");
  revalidatePath("/dashboard");
}

// Parse the form, and check the type is one of the admin's venue types
async function parseVenue(formData: FormData) {
  const values = readVenue(formData);
  const parsed = VenueSchema.safeParse(values);
  if (!parsed.success) return { ok: false as const, state: { errors: z.flattenError(parsed.error).fieldErrors, values } };
  const { venueTypes } = await getSettings();
  if (!venueTypes.includes(parsed.data.type)) {
    return { ok: false as const, state: { errors: { type: ["Choose a type from the list"] }, values } };
  }
  return { ok: true as const, data: parsed.data };
}

export async function createVenue(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("admin", "supervisor"); // researchers are sent to /forbidden
  const parsed = await parseVenue(formData);
  if (!parsed.ok) return parsed.state;
  await db.insert(venues).values(toRow(parsed.data));
  refresh();
  return { success: `${parsed.data.name} added` };
}

export async function updateVenue(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireRole("admin", "supervisor");
  const id = String(formData.get("venueId") ?? "");
  const parsed = await parseVenue(formData);
  if (!parsed.ok) return parsed.state;
  await db.update(venues).set(toRow(parsed.data)).where(eq(venues.id, id));
  refresh();
  redirect("/venues");
}

export async function deleteVenue(formData: FormData) {
  await requireRole("admin", "supervisor");
  const id = String(formData.get("venueId") ?? "");
  // A venue that papers point to can't be deleted (they'd lose their venue)
  const [used] = await db.select({ n: count() }).from(submissions).where(eq(submissions.venueId, id));
  if (used.n > 0) return { message: "Papers use this venue, so it can't be deleted." };
  await db.delete(venues).where(eq(venues.id, id));
  refresh();
  return { success: "Venue deleted" };
}
