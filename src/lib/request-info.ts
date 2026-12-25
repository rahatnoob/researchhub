// =============================================================
// REQUEST INFO — small facts about the current request.
// =============================================================

import "server-only";
import { headers } from "next/headers";

// The visitor's IP address, used for rate limits and the security log.
// On Vercel, `x-forwarded-for` is set by Vercel itself (it overwrites anything
// the browser sends), and its FIRST address is the real visitor.
// Locally there may be no such header; then every request shares the
// bucket "local", which is fine on your own computer.
export async function getClientIp() {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first || h.get("x-real-ip") || "local";
}
