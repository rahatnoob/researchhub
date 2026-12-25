// =============================================================
// GET /api/calendar/<token>.ics — a user's private calendar feed.
// Calendar apps fetch it without logging in, so the secret token IS the
// key: only its hash is stored (users.calendar_token_hash). What it shows
// is checked again at every fetch, so someone who leaves a group stops
// seeing that group's dates. Unknown or turned-off tokens get 404.
// =============================================================

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { calendarEvents } from "@/lib/calendar";
import { appUrl } from "@/lib/config";
import { sha256 } from "@/lib/crypto";
import { buildIcs } from "@/lib/ical";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";

const DAY = 24 * 60 * 60 * 1000;

export async function GET(_req: Request, { params }: RouteContext<"/api/calendar/[token]">) {
  const token = (await params).token.replace(/\.ics$/, "");
  const base = appUrl();
  if (!base || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return new Response("Not found", { status: 404 });

  const hash = sha256(token);
  const limit = await rateLimit("calendarFeed", hash.slice(0, 32));
  if (!limit.ok) return tooManyRequests(limit);

  const [user] = await db
    .select({ id: users.id, role: users.role, disabled: users.disabled })
    .from(users)
    .where(eq(users.calendarTokenHash, hash));
  if (!user || user.disabled) return new Response("Not found", { status: 404 });

  const now = Date.now();
  const [events, settings] = await Promise.all([
    calendarEvents(user, { from: new Date(now - 90 * DAY), to: new Date(now + 365 * DAY) }),
    getSettings(),
  ]);
  const body = buildIcs({ name: settings.labName, events, host: new URL(base).hostname, baseUrl: base });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="calendar.ics"',
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
