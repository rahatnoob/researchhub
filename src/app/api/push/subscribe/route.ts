// =============================================================
// POST   /api/push/subscribe  { endpoint, keys: { p256dh, auth } }
// DELETE /api/push/subscribe  { endpoint }
// Saves or removes THIS browser's push subscription for the logged-in
// user. A user can only ever remove their own subscriptions.
// The endpoint must belong to a known browser push service: the server
// sends requests to it, so an arbitrary address could be abused to make
// our server call other sites (SSRF).
// =============================================================

import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { pushSubscriptions } from "@/db/schema";
import { gateError, getCurrentUser } from "@/lib/auth";
import { pushMode } from "@/lib/config";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

// The push services of Chrome/Edge/Android, Firefox, Windows and Apple
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^[\w.-]+\.push\.services\.mozilla\.com$/, /^[\w.-]+\.notify\.windows\.com$/, /^([\w-]+\.)?push\.apple\.com$/];
// The tests use this made-up service (only in WEB_PUSH_MODE=outbox, where nothing is really sent)
const TEST_HOST = /^push\.example\.test$/;

const Endpoint = z
  .url()
  .max(1000)
  .refine((value) => {
    const url = new URL(value);
    if (url.protocol !== "https:") return false;
    return PUSH_HOSTS.some((re) => re.test(url.hostname)) || (pushMode() === "outbox" && TEST_HOST.test(url.hostname));
  }, "Unknown push service");

const Subscribe = z.object({
  endpoint: Endpoint,
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(10).max(100) }),
});

async function currentUser() {
  const user = await getCurrentUser();
  if (!user) return { error: Response.json({ error: "Log in first" }, { status: 401 }) };
  const blocked = gateError(user);
  if (blocked) return { error: Response.json({ error: blocked }, { status: 403 }) };
  if (pushMode() === "off") return { error: Response.json({ error: "Push notifications aren't set up" }, { status: 404 }) };
  return { user };
}

export async function POST(req: Request) {
  const { user, error } = await currentUser();
  if (!user) return error;
  const limit = await rateLimit("pushSubscribe", user.id, user.id);
  if (!limit.ok) return tooManyRequests(limit);
  const parsed = Subscribe.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid subscription" }, { status: 400 });
  const { endpoint, keys } = parsed.data;
  const userAgent = ((await headers()).get("user-agent") ?? "").slice(0, 300);
  // One browser = one endpoint. If someone else used this browser before,
  // it now belongs to the person logged in (they must not get the other's pushes).
  await db
    .insert(pushSubscriptions)
    .values({ userId: user.id, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: user.id, p256dh: keys.p256dh, auth: keys.auth, userAgent } });
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  const { user, error } = await currentUser();
  if (!user) return error;
  const parsed = z.object({ endpoint: z.string().max(1000) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const removed = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, parsed.data.endpoint), eq(pushSubscriptions.userId, user.id)))
    .returning({ id: pushSubscriptions.id });
  // Someone else's (or an unknown) endpoint: nothing removed, and we don't say whose it is
  return removed.length ? Response.json({ ok: true }) : Response.json({ error: "Not found" }, { status: 404 });
}
