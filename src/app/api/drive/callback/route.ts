import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { driveConnections } from "@/db/schema";
import { gateError, getCurrentUser } from "@/lib/auth";
import { absoluteUrl } from "@/lib/config";
import { safeEqual, sign } from "@/lib/crypto";
import { authorizedDriveTarget, driveTarget } from "@/lib/drive-oauth-state";
import { driveFiles, driveOAuth, driveRequest, googleToken, scopedDrive, sealDriveToken } from "@/lib/personal-drive";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  const config = driveOAuth();
  const account = absoluteUrl("/account/zotero");
  if (!user || gateError(user) || !config || !account) return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const jar = await cookies();
  const [state, verifier, encodedTarget, started, signature] = (jar.get("rh_drive_oauth")?.value ?? "").split(".");
  jar.set("rh_drive_oauth", "", { path: "/api/drive/callback", maxAge: 0 });
  let returnUrl = account;
  const result = (status: string) => NextResponse.redirect(returnUrl + "?drive=" + status, 303);
  const code = params.get("code");
  if (!state || !verifier || !encodedTarget || !/^\d+$/.test(started ?? "") || Date.now() - Number(started) > 600_000 || !signature || params.get("state") !== state || !code ||
      !safeEqual(signature, sign([user.id, user.sessionVersion, state, verifier, encodedTarget, started].join(".")))) {
    return result("failed");
  }
  try {
    const target = driveTarget.parse(JSON.parse(Buffer.from(encodedTarget, "base64url").toString()));
    const destination = await authorizedDriveTarget(target, user.id);
    if (!destination) return result("failed");
    returnUrl = absoluteUrl(destination.path) ?? account;
    const tokens = await googleToken(config, {
      grant_type: "authorization_code", code, redirect_uri: config.redirectUri, code_verifier: verifier,
    });
    if (!tokens?.access_token || !tokens.refresh_token) return result("failed");
    const identity = await driveRequest("https://openidconnect.googleapis.com/v1/userinfo", tokens.access_token);
    if (!identity.ok) return result("failed");
    const { sub } = await identity.json();
    if (typeof sub !== "string" || !sub) return result("failed");
    const existing = await scopedDrive(destination.scope, destination.id);
    if (existing && existing.googleSubject !== sub) return result("different-account");
    const sealedToken = sealDriveToken(destination.scope, destination.id, tokens.refresh_token);
    if (existing) {
      await db.update(driveConnections).set({ sealedToken }).where(and(
        eq(driveConnections.id, existing.id), eq(driveConnections.googleSubject, sub),
      ));
    } else {
      const folder = await driveRequest(driveFiles + "?fields=id", tokens.access_token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `ResearchHub (${destination.scope})`, mimeType: "application/vnd.google-apps.folder" }),
      });
      if (!folder.ok) return result("failed");
      const { id } = await folder.json();
      if (typeof id !== "string" || !id) return result("failed");
      await db.insert(driveConnections).values({
        scope: destination.scope, scopeId: destination.id, connectedBy: user.id, googleSubject: sub, folderId: id, sealedToken,
      });
    }
    return result("connected");
  } catch {
    return result("failed");
  }
}
