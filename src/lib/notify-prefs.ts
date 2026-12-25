// =============================================================
// NOTIFICATION PREFERENCES — what reaches a user outside the app.
// Stored as JSON in users.notify_prefs; anything missing uses the defaults
// below (everything on). The digest choice is users.digest_frequency.
// =============================================================

import { NOTIFY_KINDS, type NotifyPrefs } from "@/db/schema";

export type NotifyKind = (typeof NOTIFY_KINDS)[number];
export { NOTIFY_KINDS };

export const KIND_LABELS: Record<NotifyKind, string> = {
  mention: "Someone mentions me",
  assigned: "A task is assigned to me",
  review: "Something waits for my review (supervisors)",
  status: "A paper I'm on changes status",
};

export function wantsEmail(prefs: NotifyPrefs | null | undefined, kind: NotifyKind | undefined) {
  if (!kind) return false; // only these four kinds have instant emails
  return prefs?.[kind]?.email !== false;
}

export function wantsPush(prefs: NotifyPrefs | null | undefined, kind: NotifyKind | undefined) {
  return (kind ? prefs?.[kind]?.push : prefs?.other?.push) !== false;
}
