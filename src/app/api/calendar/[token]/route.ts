// =============================================================
// GET /api/calendar/<token>.ics — a user's private per-tenant calendar feed.
// Calendar apps fetch it without logging in, so the secret token IS the
// key: only its hash is stored (tenant_memberships.calendar_token_hash).
// Disabling/removing a member or suspending the tenant revokes that feed.
// =============================================================

import { resolveTenantCalendarToken, tenantCalendarEvents } from "@/lib/calendar";
import { appUrl } from "@/lib/config";
import { sha256 } from "@/lib/crypto";
import { buildIcs } from "@/lib/ical";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

const DAY = 24 * 60 * 60 * 1000;

export async function GET(_req: Request, { params }: RouteContext<"/api/calendar/[token]">) {
  const token = (await params).token.replace(/\.ics$/, "");
  const base = appUrl();
  if (!base || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return new Response("Not found", { status: 404 });

  const hash = sha256(token);
  const limit = await rateLimit("calendarFeed", hash.slice(0, 32));
  if (!limit.ok) return tooManyRequests(limit);

  const resolved = await resolveTenantCalendarToken(hash);
  if (!resolved) return new Response("Not found", { status: 404 });

  const now = Date.now();
  const events = await tenantCalendarEvents(
    {
      tenantId: resolved.tenantId,
      tenantSlug: resolved.tenantSlug,
      userId: resolved.userId,
      role: resolved.role,
    },
    { from: new Date(now - 90 * DAY), to: new Date(now + 365 * DAY) },
  );
  const body = buildIcs({
    name: resolved.tenantName,
    events,
    host: new URL(base).hostname,
    baseUrl: base,
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="calendar.ics"',
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
