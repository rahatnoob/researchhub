// =============================================================
// EMAIL TOKENS — one-time links for "verify email", "reset password"
// and "change email".
//   • The token is 32 random bytes; the database keeps only its SHA-256 hash.
//   • Single use: `used_at` is set when it's used.
//   • A new token replaces older unused ones with the same purpose.
//   • A password change cancels pending "change email" and "reset" links.
// =============================================================

import "server-only";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { db, type DbOrTx, type Tx } from "@/db";
import { emailTokens, EMAIL_TOKEN_PURPOSES } from "@/db/schema";
import { randomToken, sha256 } from "./crypto";

export type TokenPurpose = (typeof EMAIL_TOKEN_PURPOSES)[number];

export const TOKEN_LIFETIME_MS: Record<TokenPurpose, number> = {
  verify: 24 * 60 * 60 * 1000, // 24 hours
  change_email: 24 * 60 * 60 * 1000,
  reset: 30 * 60 * 1000, // 30 minutes
};

// Returns the token to put in the link. Only its hash is stored.
export async function createEmailToken(userId: string, purpose: TokenPurpose, newEmail?: string) {
  const token = randomToken();
  const now = new Date();
  await db.batch([
    // Older unused links for the same purpose stop working
    db
      .update(emailTokens)
      .set({ usedAt: now })
      .where(and(eq(emailTokens.userId, userId), eq(emailTokens.purpose, purpose), isNull(emailTokens.usedAt))),
    db.insert(emailTokens).values({
      userId,
      purpose,
      tokenHash: sha256(token),
      newEmail: newEmail ?? null,
      expiresAt: new Date(now.getTime() + TOKEN_LIFETIME_MS[purpose]),
    }),
  ]);
  return token;
}

// Why a token didn't work, so the page can say something friendly
export type TokenLookup =
  | { ok: true; id: string; userId: string; purpose: TokenPurpose; newEmail: string | null }
  | { ok: false; reason: "invalid" | "used" | "expired"; userId?: string; purpose?: TokenPurpose };

export async function findEmailToken(token: string, purposes: TokenPurpose[]): Promise<TokenLookup> {
  // A real token is 43 URL-safe characters; anything else can't match
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return { ok: false, reason: "invalid" };
  const [row] = await db.select().from(emailTokens).where(eq(emailTokens.tokenHash, sha256(token)));
  if (!row || !purposes.includes(row.purpose)) return { ok: false, reason: "invalid" };
  if (row.usedAt) return { ok: false, reason: "used", userId: row.userId, purpose: row.purpose };
  if (row.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "expired", userId: row.userId, purpose: row.purpose };
  return { ok: true, id: row.id, userId: row.userId, purpose: row.purpose, newEmail: row.newEmail };
}

// Use up a token. Returns false if another request used it first (a race),
// because the update only matches a row that is still unused and unexpired.
export async function consumeEmailToken(id: string, tx: DbOrTx = db) {
  const used = await tx
    .update(emailTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(emailTokens.id, id), isNull(emailTokens.usedAt), gt(emailTokens.expiresAt, new Date())))
    .returning({ id: emailTokens.id });
  return used.length === 1;
}

// Call this in the SAME transaction as every password change. Someone who got
// into the account may have asked for a "change email" or "reset" link. If
// those links still worked, they could take the account back after the owner
// has changed the password. It only accepts a transaction, as a reminder.
export async function cancelTokensOnPasswordChange(userId: string, tx: Tx) {
  await tx
    .update(emailTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(emailTokens.userId, userId), inArray(emailTokens.purpose, ["change_email", "reset"]), isNull(emailTokens.usedAt)));
}
