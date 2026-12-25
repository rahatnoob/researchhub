// Turns one email type off for a user (from a signed unsubscribe link)
import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { readUnsubscribeToken } from "./unsubscribe";

export async function applyUnsubscribe(token: string) {
  const parsed = readUnsubscribeToken(token);
  if (!parsed) return null;
  const [user] = await db.select({ id: users.id, prefs: users.notifyPrefs }).from(users).where(eq(users.id, parsed.userId));
  if (!user) return null;
  if (parsed.type === "digest") {
    await db.update(users).set({ digestFrequency: "off" }).where(eq(users.id, user.id));
  } else {
    const prefs = { ...(user.prefs ?? {}) };
    prefs[parsed.type] = { ...prefs[parsed.type], email: false };
    await db.update(users).set({ notifyPrefs: prefs }).where(eq(users.id, user.id));
  }
  return parsed.type;
}
