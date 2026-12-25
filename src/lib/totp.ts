// =============================================================
// TWO-STEP LOGIN (TOTP: the 6-digit codes from an authenticator app)
//
// • The secret is ENCRYPTED in the database with AES-256-GCM using
//   TOTP_ENCRYPTION_KEY (a leaked database alone can't make codes).
//   In development a key is derived from SESSION_SECRET instead.
// • A code is accepted for the current 30-second step or one step either
//   side (phone clocks drift), and only for a step NEWER than the last
//   one used, so the same code can't be used twice.
// • 10 recovery codes per user, stored as hashes, each usable once.
// =============================================================

import { createHash, randomBytes } from "node:crypto";
import * as OTPAuth from "otpauth";
import { decrypt, encrypt, parseKey, sha256 } from "./crypto";

const PERIOD = 30;

function encryptionKey() {
  const configured = process.env.TOTP_ENCRYPTION_KEY;
  if (configured) return parseKey(configured, "TOTP_ENCRYPTION_KEY");
  if (process.env.NODE_ENV === "production") throw new Error("TOTP_ENCRYPTION_KEY is not set");
  // Development only: a stable key derived from SESSION_SECRET
  return createHash("sha256").update(`totp-dev-key:${process.env.SESSION_SECRET ?? ""}`).digest();
}

export function newTotpSecret() {
  return new OTPAuth.Secret({ size: 20 }).base32;
}

export function encryptTotpSecret(base32: string) {
  return encrypt(base32, encryptionKey()).toString("base64");
}

export function decryptTotpSecret(stored: string) {
  return decrypt(Buffer.from(stored, "base64"), encryptionKey()).toString("utf8");
}

function totpFor(base32: string, label = "") {
  return new OTPAuth.TOTP({
    issuer: "ResearchHub",
    label,
    algorithm: "SHA1",
    digits: 6,
    period: PERIOD,
    secret: OTPAuth.Secret.fromBase32(base32),
  });
}

// The "otpauth://..." address the QR code holds
export function totpUri(base32: string, email: string, issuer: string) {
  const totp = totpFor(base32, email);
  totp.issuer = issuer;
  return totp.toString();
}

export const currentStep = () => Math.floor(Date.now() / 1000 / PERIOD);

// Returns the step the code belongs to, or null if the code is wrong.
// The caller must also check step > lastStep (replay protection).
export function checkTotp(base32: string, code: string): number | null {
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const delta = totpFor(base32).validate({ token: clean, window: 1 });
  return delta === null ? null : currentStep() + delta;
}

// ---------- Recovery codes ----------
const CODE_CHARS = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i

export function generateRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const bytes = randomBytes(10);
    const raw = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
    return `${raw.slice(0, 5)}-${raw.slice(5)}`; // e.g. "k7qmx-2pa9v"
  });
}

// "K7QMX 2PA9V", "k7qmx-2pa9v" and "k7qmx2pa9v" are the same code
export const normalizeRecoveryCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");
export const hashRecoveryCode = (code: string) => sha256(`recovery:${normalizeRecoveryCode(code)}`);
export const looksLikeRecoveryCode = (code: string) => normalizeRecoveryCode(code).length === 10;
