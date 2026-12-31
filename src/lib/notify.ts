// =============================================================
// NOTIFY — the one place that creates notifications.
//
//   await notify({ userIds: [a, b], message: "...", link: "/tasks/1", actorId: user.id, kind: "assigned" });
//
// It skips the person who did the action (you don't need to be told
// about your own comment), removes duplicate ids and empty values.
// Pass `tx` to make it part of a db.transaction.
//
// After the response (with after()), the same notification can
// also go out as an instant EMAIL (only the kinds "mention", "assigned",
// "review" and "status", at most 20 per hour per person; the rest wait for
// the digest) and as a PUSH notification, each as the person's
// preferences allow (/account → Notifications).
// =============================================================

import "server-only";
import { after } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { notifications, tenantMemberships, users } from "@/db/schema";
import { renderEmail, sendEmail } from "./email";
import { wantsEmail, wantsPush, type NotifyKind } from "./notify-prefs";
import { sendPush } from "./push";
import { rateLimit } from "./rate-limit";
import { unsubscribePath } from "./unsubscribe";

export async function notify(
  {
    tenantId,
    tenantName,
    userIds,
    message,
    link,
    actorId,
    kind,
  }: {
    tenantId?: string | null;
    tenantName?: string;
    userIds: (string | null | undefined)[];
    message: string;
    link?: string;
    actorId: string;
    kind?: NotifyKind;
  },
  tx: DbOrTx = db,
) {
  const recipients = [...new Set(userIds)].filter((id): id is string => !!id && id !== actorId);
  if (recipients.length === 0) return;
  await tx
    .insert(notifications)
    .values(recipients.map((userId) => ({ tenantId: tenantId ?? null, userId, message, link: link ?? null })));
  after(() => deliver(recipients, message, link ?? "/", kind, tenantId ?? null, tenantName));
}

async function deliver(
  recipients: string[],
  message: string,
  link: string,
  kind?: NotifyKind,
  tenantId?: string | null,
  tenantName?: string,
) {
  try {
    const people = await (tenantId
      ? db
          .select({ id: users.id, email: users.email, prefs: users.notifyPrefs, disabled: users.disabled })
          .from(users)
          .innerJoin(tenantMemberships, eq(tenantMemberships.userId, users.id))
          .where(
            and(
              inArray(users.id, recipients),
              eq(tenantMemberships.tenantId, tenantId),
              eq(tenantMemberships.disabled, false),
            ),
          )
      : db
          .select({ id: users.id, email: users.email, prefs: users.notifyPrefs, disabled: users.disabled })
          .from(users)
          .where(inArray(users.id, recipients)));
    const active = people.filter((p) => !p.disabled);

    const pushTo = active.filter((p) => wantsPush(p.prefs, kind)).map((p) => p.id);
    await sendPush(pushTo, { body: message, url: link });

    for (const person of active.filter((p) => wantsEmail(p.prefs, kind))) {
      // Over 20 instant emails this hour? Skip: it shows in the digest instead
      const limit = await rateLimit("instantEmail", person.id, person.id, { quiet: true, tenantId });
      if (!limit.ok) continue;
      await sendEmail(
        await renderEmail({
          to: person.email,
          subject: message,
          heading: message,
          paragraphs: ["Open it in the app to see the details and reply."],
          button: { label: "Open", path: link },
          footer: "You get these emails because of your notification settings.",
          unsubscribePath: unsubscribePath(person.id, kind!),
          tenantName,
        }),
      );
    }
  } catch (err) {
    // A notification email or push must never break anything
    console.error("Notification delivery failed:", err);
  }
}
