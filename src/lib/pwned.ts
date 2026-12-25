// =============================================================
// LEAKED-PASSWORD CHECK (Have I Been Pwned "range" API)
//
// k-anonymity: we hash the password with SHA-1 and send ONLY the first
// 5 characters of the hash. The API answers with every leaked hash that
// starts with those 5 characters; we look for ours in that list locally.
// The password (and even its full hash) never leaves the server.
// "Add-Padding: true" adds fake rows (count 0) so the answer's size
// doesn't hint at which prefix was asked.
//
// PWNED_CHECK = on (default) | off | mock (tests: a small fixed list)
// If the API can't be reached, the password is ALLOWED (fail open) and
// the problem is logged: an outage shouldn't stop people signing up.
// =============================================================

import { createHash } from "node:crypto";

// Passwords the mock mode treats as leaked (the tests use these)
const MOCK_BREACHED = ["Password12345", "Qwerty123456", "Breached12345"];

export const PWNED_MESSAGE =
  "This password has appeared in a data breach, so attackers try it first. Please choose a different one.";

export type PwnedResult = { breached: boolean; checked: boolean };

export async function isPasswordPwned(password: string): Promise<PwnedResult> {
  const mode = process.env.PWNED_CHECK ?? "on";
  if (mode === "off") return { breached: false, checked: false };
  if (mode === "mock") return { breached: MOCK_BREACHED.includes(password), checked: true };

  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "ResearchHub-password-check" },
      signal: AbortSignal.timeout(3000), // 3 seconds at most
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    for (const line of body.split("\n")) {
      const [candidate, count] = line.trim().split(":");
      // Padding rows have a count of 0 and are ignored
      if (candidate === suffix && Number(count) > 0) return { breached: true, checked: true };
    }
    return { breached: false, checked: true };
  } catch (err) {
    console.warn("Leaked-password check unavailable:", err instanceof Error ? err.message : err);
    return { breached: false, checked: false };
  }
}
