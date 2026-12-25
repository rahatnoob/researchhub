// =============================================================
// APP SETTINGS — the lab's name, logo, colour, sign-up rules and
// editable lists, from the single app_settings row (id = 1).
//
//   const settings = await getSettings();
//
// `cache` means every component in one request shares ONE query.
// If the row doesn't exist yet (a fresh database), the defaults are
// used; the row is created the first time an admin saves settings.
// =============================================================

import "server-only";
import { cache } from "react";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appSettings } from "@/db/schema";

export type Settings = typeof appSettings.$inferSelect;

// Before an admin picks domains, ALLOWED_EMAIL_DOMAINS (comma-separated,
// e.g. "university.edu,lab.test") is the starting list.
function envDomains() {
  return (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

export const DEFAULT_SETTINGS: Settings = {
  id: 1,
  labName: "ResearchHub",
  labDescription: null,
  logoKey: null,
  logoType: null,
  accentColor: "indigo",
  registrationMode: "open",
  allowedDomains: [],
  venueTypes: ["journal", "conference"],
  researchAreas: [],
  deadlineWarningDays: 30,
  weekStartsOn: 6, // Saturday (0 = Sunday … 6 = Saturday), the usual week in Bangladesh
  updatedAt: null,
};

export const getSettings = cache(async (): Promise<Settings> => {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.id, 1));
  return row ?? { ...DEFAULT_SETTINGS, allowedDomains: envDomains() };
});

// "journal" → "Journal", "book_chapter" → "Book chapter"
export function labelFor(value: string) {
  const text = value.replace(/[_-]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// The logo's address. The version in the query string changes with every
// new logo, so browsers can cache it forever and still see a new one.
export function logoUrl(settings: Settings) {
  return settings.logoKey ? `/api/logo?v=${encodeURIComponent(settings.logoKey.split("/").pop() ?? "")}` : null;
}
