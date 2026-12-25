// =============================================================
// ADMIN SETTINGS action (admins only). Every change is validated,
// rate-limited, and written to both the activity feed and the
// security log.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { count, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { ACCENT_COLORS, appSettings, projects, REGISTRATION_MODES, submissions, venues } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { requireRole } from "@/lib/auth";
import { emailMode } from "@/lib/config";
import { renderEmail, sendEmail } from "@/lib/email";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { getSettings } from "@/lib/settings";
import { deleteFile, saveFile } from "@/lib/storage";

const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB

// One item per line (commas also work), trimmed, without blanks or repeats
function lines(value: FormDataEntryValue | null) {
  const items = String(value ?? "")
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(items)];
}

const DOMAIN = /^(?=.{3,100}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

const SettingsSchema = z
  .object({
    labName: z.string().trim().min(2, "The name must be at least 2 characters").max(80, "Keep the name under 80 characters"),
    labDescription: z.string().trim().max(200, "Keep the description under 200 characters"),
    accentColor: z.enum(ACCENT_COLORS, "Choose one of the colours"),
    registrationMode: z.enum(REGISTRATION_MODES, "Choose who can register"),
    allowedDomains: z
      .array(z.string().toLowerCase().regex(DOMAIN, "Enter domains like university.edu, one per line"))
      .max(30, "At most 30 domains"),
    venueTypes: z
      .array(
        z
          .string()
          .max(40, "Keep each venue type under 40 characters")
          .regex(/^[A-Za-z][A-Za-z0-9 _-]*$/, "Venue types can use letters, numbers, spaces and dashes"),
      )
      .min(1, "Keep at least one venue type")
      .max(20, "At most 20 venue types"),
    researchAreas: z
      .array(z.string().max(60, "Keep each research area under 60 characters"))
      .max(50, "At most 50 research areas"),
    deadlineWarningDays: z.coerce
      .number("Enter a number of days")
      .int("Enter a whole number of days")
      .min(1, "At least 1 day")
      .max(365, "At most 365 days"),
    weekStartsOn: z.coerce.number().int().refine((n) => [0, 1, 6].includes(n), "Choose Saturday, Sunday or Monday"),
  })
  .refine((d) => d.registrationMode !== "domains" || d.allowedDomains.length > 0, {
    message: "Add at least one email domain for restricted registration",
    path: ["allowedDomains"],
  });

// What kind of image is this, judging by its first bytes ("magic bytes")?
// The browser's own label is ignored: it can be anything.
function imageType(bytes: Uint8Array): { type: string; ext: string } | null {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return { type: "image/png", ext: "png" };
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { type: "image/webp", ext: "webp" };
  return null; // SVG, GIF, PDF, text… are all refused
}

export async function saveSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireRole("admin");
  const values = {
    labName: String(formData.get("labName") ?? ""),
    labDescription: String(formData.get("labDescription") ?? ""),
    accentColor: String(formData.get("accentColor") ?? ""),
    registrationMode: String(formData.get("registrationMode") ?? ""),
    allowedDomains: String(formData.get("allowedDomains") ?? ""),
    venueTypes: String(formData.get("venueTypes") ?? ""),
    researchAreas: String(formData.get("researchAreas") ?? ""),
    deadlineWarningDays: String(formData.get("deadlineWarningDays") ?? ""),
    weekStartsOn: String(formData.get("weekStartsOn") ?? "6"),
  };

  const limit = await rateLimit("settings", admin.id, admin.id);
  if (!limit.ok) return { message: limit.message, values };

  const parsed = SettingsSchema.safeParse({
    ...values,
    allowedDomains: lines(values.allowedDomains).map((d) => d.replace(/^@/, "")),
    // Venue types are stored in lower case with underscores: "Book chapter" → "book_chapter"
    venueTypes: lines(values.venueTypes).map((t) => t.toLowerCase().replace(/[\s-]+/g, "_")),
    researchAreas: lines(values.researchAreas),
  });
  if (!parsed.success) {
    const errors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0]);
      errors[key] ??= [issue.message];
    }
    return { errors, values };
  }
  const d = parsed.data;
  const old = await getSettings();

  // A venue type or research area that something still uses can't be removed
  const removedTypes = old.venueTypes.filter((t) => !d.venueTypes.includes(t));
  if (removedTypes.length) {
    const [used] = await db.select({ n: count() }).from(venues).where(inArray(venues.type, removedTypes));
    if (used.n > 0) {
      return { errors: { venueTypes: [`Venues still use ${removedTypes.join(", ")}. Change those venues first.`] }, values };
    }
  }
  const removedAreas = old.researchAreas.filter((a) => !d.researchAreas.includes(a));
  if (removedAreas.length) {
    const [[p], [s]] = await Promise.all([
      db.select({ n: count() }).from(projects).where(inArray(projects.researchArea, removedAreas)),
      db.select({ n: count() }).from(submissions).where(inArray(submissions.researchArea, removedAreas)),
    ]);
    if (p.n + s.n > 0) {
      return { errors: { researchAreas: [`Projects or papers still use ${removedAreas.join(", ")}.`] }, values };
    }
  }

  // ----- logo (optional) -----
  let logo: { logoKey: string | null; logoType: string | null } | undefined;
  const file = formData.get("logo");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_LOGO_BYTES) return { errors: { logo: ["The logo must be 1 MB or smaller"] }, values };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = imageType(bytes);
    if (!kind) return { errors: { logo: ["Only PNG, JPG or WebP images (SVG isn't allowed)"] }, values };
    const key = `settings/logo-${crypto.randomUUID()}.${kind.ext}`;
    await saveFile(key, bytes, kind.type);
    logo = { logoKey: key, logoType: kind.type };
  } else if (formData.get("removeLogo") === "on") {
    logo = { logoKey: null, logoType: null };
  }

  const row = {
    labName: d.labName,
    labDescription: d.labDescription || null,
    accentColor: d.accentColor,
    registrationMode: d.registrationMode,
    allowedDomains: d.allowedDomains,
    venueTypes: d.venueTypes,
    researchAreas: d.researchAreas,
    deadlineWarningDays: d.deadlineWarningDays,
    weekStartsOn: d.weekStartsOn,
    ...logo,
    updatedAt: new Date(),
  };
  await db.insert(appSettings).values({ id: 1, ...row }).onConflictDoUpdate({ target: appSettings.id, set: row });
  if (logo && old.logoKey) await deleteFile(old.logoKey); // the old logo isn't needed any more

  // Which settings changed, for the logs
  const changed = (Object.keys(row) as (keyof typeof row)[]).filter(
    (k) => k !== "updatedAt" && k !== "logoType" && JSON.stringify(row[k]) !== JSON.stringify(old[k as keyof typeof old]),
  );
  if (changed.length) {
    const what = changed.join(", ");
    await logActivity({ actorId: admin.id, action: `updated lab settings (${what})`, entityType: "settings", entityId: "app" });
    await logSecurityEvent({ type: "settings_changed", userId: admin.id, email: admin.email, detail: `Changed: ${what}` });
  }

  revalidatePath("/", "layout"); // name, logo and colour appear on every page
  return { success: changed.length ? "Settings saved" : "Nothing changed" };
}

// "Send test email" — to the admin's OWN address only (never a typed
// one, so this can't be used to send mail to strangers). Rate-limited.
export async function sendTestEmail(): Promise<FormState> {
  const admin = await requireRole("admin");
  const limit = await rateLimit("testEmail", admin.id, admin.id);
  if (!limit.ok) return { message: limit.message };
  if (emailMode() === "off") return { message: "Email is not configured. See the setup checklist." };
  const result = await sendEmail(
    await renderEmail({
      to: admin.email,
      subject: "Test email",
      heading: "Your email settings work",
      paragraphs: ["This is a test email sent from the Settings page."],
    }),
  );
  if (!result.ok) return { message: `Sending failed: ${result.error.slice(0, 200)}` };
  return { success: emailMode() === "outbox" ? `Saved to the outbox for ${admin.email}` : `Test email sent to ${admin.email}` };
}
