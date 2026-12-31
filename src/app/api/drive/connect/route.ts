import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { gateError, getCurrentUser } from "@/lib/auth";
import { appUrl } from "@/lib/config";
import { randomToken, sign } from "@/lib/crypto";
import { authorizedDriveTarget, driveTarget } from "@/lib/drive-oauth-state";
import { driveOAuth } from "@/lib/personal-drive";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || gateError(user) || request.headers.get("origin") !== appUrl()) {
    return new Response(null, { status: 403 });
  }
  const config = driveOAuth();
  if (!config) return new Response("Google Drive is unavailable.", { status: 503 });
  const form = await request.formData();
  const target = driveTarget.safeParse({
    scope: form.get("scope") ?? "individual", slug: form.get("slug"), groupId: form.get("groupId"),
  });
  if (!target.success || !(await authorizedDriveTarget(target.data, user.id))) return new Response(null, { status: 403 });
  const state = randomToken();
  const verifier = randomToken();
  const encodedTarget = Buffer.from(JSON.stringify(target.data)).toString("base64url");
  const payload = [state, verifier, encodedTarget, Date.now()].join(".");
  (await cookies()).set("rh_drive_oauth", payload + "." + sign(user.id + "." + user.sessionVersion + "." + payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: config.redirectUri.startsWith("https:"),
    path: "/api/drive/callback",
    maxAge: 600,
  });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "openid https://www.googleapis.com/auth/drive.file",
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  if (request.headers.get("accept") === "application/json") {
    return NextResponse.json({ authorizationUrl: url.href }, { headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.redirect(url, 303);
}
