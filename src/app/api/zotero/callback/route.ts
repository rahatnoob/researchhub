import { NextResponse } from "next/server";
import { gateError, getCurrentUser } from "@/lib/auth";
import { absoluteUrl } from "@/lib/config";
import { getTenantApiAccess } from "@/lib/tenant";
import { consumeOAuth } from "@/lib/zotero-oauth";
import { saveConnection } from "@/lib/zotero-connection";
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || gateError(user) || !absoluteUrl("/")) return new Response(null, { status: 403 });
  const back = (path: string) =>
    NextResponse.redirect(absoluteUrl(path)!, {
      status: 303,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  let dest = "";
  try {
    const grant = await consumeOAuth(new URL(req.url).searchParams, user.id, user.sessionVersion);
    const access = await getTenantApiAccess(grant.slug);
    if (!access.ok || access.ctx.user.id !== user.id) return new Response(null, { status: 403 });
    dest = access.ctx.basePath + "/library/zotero";
    await saveConnection(access.ctx, grant.token, grant.account);
    return back(dest);
  } catch {
    if (dest) return back(dest + "?failed=1");
    return new Response(
      "Zotero authorization expired or was cancelled. Return to your ResearchHub library and try again.",
      { status: 400, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
    );
  }
}
