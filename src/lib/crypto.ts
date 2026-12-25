// =============================================================
// CRYPTO HELPERS — random tokens, hashes and encryption.
// Uses Node's built-in crypto module (no package needed).
// =============================================================

// (No "server-only" import: the backup scripts and the seed use this file too.)
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// A secret for links (verify email, reset password, calendar feed...):
// 32 random bytes in URL-safe base64, about 43 characters.
export function randomToken() {
  return randomBytes(32).toString("base64url");
}

// We store only the SHA-256 hash of a token. If the database ever leaks,
// the hashes can't be turned back into working links.
export function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// Compare two strings in constant time (so timing doesn't reveal how much matched)
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// A short signature for unsubscribe links etc., keyed by SESSION_SECRET
export function sign(value: string) {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "").update(value).digest("base64url");
}

// ---------- AES-256-GCM ("authenticated encryption") ----------
// The output holds the random IV, the auth tag and the ciphertext, so a
// changed byte or a wrong key makes decrypt() fail instead of returning junk.

// A 32-byte key from base64 (or hex). Throws if it isn't 32 bytes.
export function parseKey(value: string, name: string) {
  const trimmed = value.trim();
  const key = /^[0-9a-f]{64}$/i.test(trimmed) ? Buffer.from(trimmed, "hex") : Buffer.from(trimmed, "base64");
  if (key.length !== 32) throw new Error(`${name} must be 32 bytes (base64 or hex). See DEPLOY.md.`);
  return key;
}

export function encrypt(plain: Buffer | string, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

export function decrypt(box: Buffer, key: Buffer) {
  const iv = box.subarray(0, 12);
  const tag = box.subarray(12, 28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(box.subarray(28)), decipher.final()]);
}
