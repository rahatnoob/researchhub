"use server";
import { eq, and } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { zoteroConnections as links } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { saveConnection, connectionScope } from "@/lib/zotero-connection";
import { startOAuth } from "@/lib/zotero-oauth";
import { rateLimit } from "@/lib/rate-limit";
export async function authorize(
  slug: string,
  actor: string,
  fd: FormData,
): Promise<{ message?: string; url?: string }> {
  const ctx = await requireTenantAccess(slug);
  if (actor !== ctx.user.id) return { message: "Reload to continue with your current account." };
  if (!(await rateLimit("zoteroItem", actor, actor, { tenantId: ctx.tenant.id })).ok)
    return { message: "Too many attempts. Try again later." };
  try {
    if (fd.get("method") === "oauth") return { url: await startOAuth(slug, actor, ctx.user.sessionVersion) };
    const key = String(fd.get("key") ?? "").trim();
    if (!/^[a-zA-Z0-9]{16,64}$/.test(key)) return { message: "Enter the key from your Zotero API settings." };
    await saveConnection(ctx, key);
  } catch {
    return {
      message: "Could not connect. Check library permissions or try again. Disconnect before switching accounts.",
    };
  }
  revalidatePath(ctx.basePath + "/library", "layout");
  return {};
}
export async function manage(slug: string, actor: string, account: string, op: string) {
  const ctx = await requireTenantAccess(slug);
  if (ctx.user.id !== actor) return;
  const where = and(connectionScope(ctx), eq(links.account, account));
  if (op === "disconnect") await db.delete(links).where(where);
  else if (op === "pause" || op === "resume")
    await db
      .update(links)
      .set({ automatic: op === "resume" })
      .where(where);
  revalidatePath(ctx.basePath + "/library", "layout");
}
