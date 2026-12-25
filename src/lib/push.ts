// =============================================================
// PUSH NOTIFICATIONS — to phones and desktops that allowed them.
//   real   → web-push sends to the browser's push service (VAPID keys set)
//   outbox → saved in the push_outbox table (the tests read it)
//   off    → no VAPID keys: push is hidden and nothing is sent
// The payload is ONLY the message text and the in-app link.
// A subscription the push service says is gone (404 or 410) is deleted.
// =============================================================

import "server-only";
import { eq, inArray } from "drizzle-orm";
import { sendNotification, setVapidDetails } from "web-push";
import { db } from "@/db";
import { pushOutbox, pushSubscriptions } from "@/db/schema";
import { pushMode } from "./config";

let configured = false;
function setUp() {
  if (!configured) {
    setVapidDetails(process.env.VAPID_SUBJECT!, process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
    configured = true;
  }
}

export async function sendPush(userIds: string[], payload: { body: string; url: string }) {
  const mode = pushMode();
  if (mode === "off" || userIds.length === 0) return;
  const subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
  if (!subs.length) return;
  const data = JSON.stringify({ body: payload.body.slice(0, 300), url: payload.url });

  if (mode === "outbox") {
    await db.insert(pushOutbox).values(subs.map((s) => ({ userId: s.userId, endpoint: s.endpoint, payload: data })));
    return;
  }

  setUp();
  await Promise.all(
    subs.map(async (s) => {
      try {
        await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, data, {
          TTL: 60 * 60 * 24, // the push service keeps it a day if the device is offline
          timeout: 5000,
        });
        await db.update(pushSubscriptions).set({ lastSuccessAt: new Date() }).where(eq(pushSubscriptions.id, s.id));
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // 404/410 = this subscription no longer exists (app removed, permission revoked)
        if (status === 404 || status === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
        else console.warn("Push failed:", status ?? (err instanceof Error ? err.message : err));
      }
    }),
  );
}
