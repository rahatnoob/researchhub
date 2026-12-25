// =============================================================
// ONE-CLICK UNSUBSCRIBE links in emails.
// The token is "<userId>.<kind>.<signature>", signed with SESSION_SECRET,
// so nobody can make a link that switches off someone else's emails.
// =============================================================

import "server-only";
import { NOTIFY_KINDS } from "@/db/schema";
import { safeEqual, sign } from "./crypto";

export type EmailType = (typeof NOTIFY_KINDS)[number] | "digest";
const TYPES: readonly string[] = [...NOTIFY_KINDS, "digest"];

export function unsubscribePath(userId: string, type: EmailType) {
  const payload = Buffer.from(`${userId}.${type}`).toString("base64url");
  return `/unsubscribe/${payload}.${sign(`unsubscribe:${userId}.${type}`)}`;
}

export function readUnsubscribeToken(token: string): { userId: string; type: EmailType } | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature || token.length > 400) return null;
  const decoded = Buffer.from(payload, "base64url").toString("utf8");
  const dot = decoded.lastIndexOf(".");
  const userId = decoded.slice(0, dot);
  const type = decoded.slice(dot + 1);
  if (!userId || !TYPES.includes(type)) return null;
  if (!safeEqual(signature, sign(`unsubscribe:${userId}.${type}`))) return null;
  return { userId, type: type as EmailType };
}
