import "server-only";
import { and, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { driveConnections } from "@/db/schema";
import { absoluteUrl } from "@/lib/config";
import { decrypt, encrypt, parseKey } from "@/lib/crypto";

export const driveFiles = "https://www.googleapis.com/drive/v3/files";

export function driveOAuth() {
  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  const redirectUri = absoluteUrl("/api/drive/callback");
  const key = process.env.DRIVE_TOKEN_KEY;
  if (!clientId || !clientSecret || !redirectUri || !key) return null;
  return { clientId, clientSecret, redirectUri, key: parseKey(key, "DRIVE_TOKEN_KEY") };
}

export type DriveScope = (typeof driveConnections.$inferSelect)["scope"];

export function scopedDrive(scope: DriveScope, scopeId: string, store: DbOrTx = db) {
  return store.query.driveConnections.findFirst({
    where: and(eq(driveConnections.scope, scope), eq(driveConnections.scopeId, scopeId)),
  });
}

export function personalDrive(userId: string) {
  return scopedDrive("individual", userId);
}

export function sealDriveToken(scope: DriveScope, scopeId: string, token: string) {
  const config = driveOAuth();
  if (!config) throw new Error("Drive OAuth is unavailable");
  return encrypt(JSON.stringify({ scope, scopeId, token }), config.key).toString("base64");
}

export async function googleToken(config: NonNullable<ReturnType<typeof driveOAuth>>, params: Record<string, string>) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...params,
    }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  return await response.json() as { access_token: string; refresh_token?: string };
}

export async function driveAccess(connection: typeof driveConnections.$inferSelect) {
  const config = driveOAuth();
  if (!config || !connection.sealedToken) return null;
  const saved = JSON.parse(decrypt(Buffer.from(connection.sealedToken, "base64"), config.key).toString());
  const matchingScope = saved.scope === connection.scope && saved.scopeId === connection.scopeId;
  const legacyPersonal = connection.scope === "individual" && saved.userId === connection.scopeId && saved.scope === undefined;
  if ((!matchingScope && !legacyPersonal) || typeof saved.token !== "string") return null;
  return (await googleToken(config, { grant_type: "refresh_token", refresh_token: saved.token }))?.access_token ?? null;
}

export function driveRequest(url: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + token);
  return fetch(url, { ...init, headers, cache: "no-store", redirect: "error", signal: init.signal ?? AbortSignal.timeout(15_000) });
}
