// =============================================================
// PASSWORDS — hashing settings and the rules for new passwords,
// shared by register, change password, admin reset and the
// create-admin script.
// =============================================================

import bcrypt from "bcryptjs";
import { z } from "zod";

// bcrypt "cost": each +1 doubles the work an attacker needs to guess a
// password (and the time a login takes: cost 12 is about 0.2–0.3 s).
// Old hashes made with cost 10 keep working: the cost is stored inside each hash.
export const BCRYPT_COST = 12;

export function hashPassword(password: string) {
  return bcrypt.hash(password, BCRYPT_COST);
}

export function checkPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

// Used when the email doesn't exist, so a wrong email takes as long as a
// wrong password and the login form can't be used to discover accounts.
const DUMMY_HASH = "$2b$12$G8zT5zooBYEznmGohAPuH.r6L5/gfL6EV7UMiuCe8L.oOpK3D7X0u";
export async function fakePasswordCheck() {
  await bcrypt.compare("not-a-real-password", DUMMY_HASH);
}

// Rules for every NEW password typed into the app
export const NewPasswordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(200, "Password is too long")
  .regex(/[A-Za-z]/, "Include at least one letter")
  .regex(/[0-9]/, "Include at least one number");

// A strong random temporary password for admin resets, e.g. "k7Qm-x2Pa-9vRt-Lw4e".
// Letters and digits that are easy to read (no 0/O or 1/l/I).
export function generateTempPassword() {
  const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const out = Array.from(bytes, (b) => chars[b % chars.length]).join("");
  // Always contains a letter and a digit, so it passes NewPasswordSchema
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}-${out.slice(12, 15)}7`;
}
