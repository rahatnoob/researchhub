// =============================================================
// DATE HELPERS — shared by pages, forms and server actions.
// HTML date inputs use "YYYY-MM-DD" text; the database stores Dates.
// =============================================================

// Midnight at the start of today (server's local time)
export function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

// "2026-12-31" → a Date at local midnight. Empty text → null.
export function parseDateInput(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// A Date → "2026-12-31", for the defaultValue of an <input type="date">
export function toDateInput(date: Date | null | undefined) {
  if (!date) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// A task is overdue when its due day has passed and it isn't Done.
// (Something due today is not overdue yet.)
export function isOverdue(dueDate: Date | null | undefined, status: string) {
  return !!dueDate && status !== "done" && dueDate < startOfToday();
}

// "just now", "5 min ago", "3 h ago", "2 days ago", then a plain date.
// Pair it with title={date.toLocaleString()} so hovering shows the full time.
export function relativeTime(date: Date, now = new Date()) {
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

// Full date and time for hover text, e.g. "21 Dec 2026, 14:05"
export function fullDateTime(date: Date) {
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

// Whole days from now until `date` (negative once it has passed)
export function daysUntil(date: Date) {
  return Math.ceil((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}
