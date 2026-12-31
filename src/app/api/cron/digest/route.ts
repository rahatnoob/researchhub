// =============================================================
// GET /api/cron/digest — called once a day by a Vercel Cron Job
// (vercel.json). Vercel sends "Authorization: Bearer <CRON_SECRET>";
// anything else gets 401. Without CRON_SECRET the endpoint is off (404).
// Sends the digest to daily users, and to weekly users on Sundays (Dhaka).
// Each user is "claimed" first (last_digest_sent_at), so a repeated or
// overlapping run never sends anyone two digests.
// =============================================================

import { and, eq, isNull, lt, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { safeEqual } from "@/lib/crypto";
import { buildDigest } from "@/lib/digest";
import { isDigestDue } from "@/lib/digest-schedule";
import { sendEmail } from "@/lib/email";
import { emailEnabled } from "@/lib/config";
import { logSecurityEvent } from "@/lib/security-log";

export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "Not configured" }, { status: 404 });
  const auth = req.headers.get("authorization") ?? "";
  if (!safeEqual(auth, `Bearer ${secret}`)) {
    await logSecurityEvent({ type: "permission_denied", detail: "Cron endpoint called without the right secret" });
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!emailEnabled()) return Response.json({ sent: 0, note: "Email is not configured" });

  const now = new Date();
  const candidates = await db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, frequency: users.digestFrequency, last: users.lastDigestSentAt })
    .from(users)
    .where(and(eq(users.disabled, false), ne(users.digestFrequency, "off")));

  let sent = 0;
  let skipped = 0;
  for (const user of candidates) {
    if (!isDigestDue(user.frequency, user.last, now)) continue;
    // Claim this user for today (only succeeds once, even if two runs overlap)
    const claimed = await db
      .update(users)
      .set({ lastDigestSentAt: now })
      .where(and(eq(users.id, user.id), or(isNull(users.lastDigestSentAt), lt(users.lastDigestSentAt, new Date(now.getTime() - 20 * 60 * 60 * 1000)))))
      .returning({ id: users.id });
    if (!claimed.length) continue;
    const email = await buildDigest(user, user.frequency === "daily" ? "daily" : "weekly");
    if (!email) {
      skipped++;
      continue;
    }
    if ((await sendEmail(email)).ok) sent++;
  }
  return Response.json({ sent, skipped }, { headers: { "Cache-Control": "no-store" } });
}
