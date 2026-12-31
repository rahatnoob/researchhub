// =============================================================
// GET /api/t/[slug]/attachments/<id> — download a task attachment.
// Strictly tenant-scoped via loadTenantTaskAccess.
// =============================================================

import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { taskAttachments } from "@/db/schema";
import { logSecurityEvent } from "@/lib/security-log";
import { readFile } from "@/lib/storage";
import { loadTenantTaskAccess } from "@/lib/tasks";
import { getTenantApiAccess } from "@/lib/tenant";

const SAFE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox",
  "Cache-Control": "private, no-store",
};

function message(status: number, text: string) {
  return new Response(text, { status, headers: { ...SAFE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(
  _req: NextRequest,
  routeCtx: RouteContext<"/api/t/[slug]/attachments/[id]">,
) {
  const { slug, id } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) {
    const status = apiAccess.response.status;
    const text = status === 401 ? "Please log in to download this file." : status === 404 ? "That file doesn't exist." : "You don't have permission to download this file.";
    return message(status, text);
  }
  const { ctx } = apiAccess;

  if (id.length > 100) return message(404, "That file doesn't exist.");
  const [file] = await db.select().from(taskAttachments).where(eq(taskAttachments.id, id));
  if (!file) return message(404, "That file doesn't exist.");
  const loaded = await loadTenantTaskAccess(ctx, file.taskId);
  if (!loaded) return message(404, "That file doesn't exist.");
  if (!loaded.canView) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: "download task attachment",
    });
    return message(403, "You don't have permission to download this file.");
  }
  const stored = await readFile(file.filePath);
  if (!stored) return message(404, "Sorry, this file is missing from the server.");

  const asciiName = file.fileName.replace(/[^\w.\- ]/g, "_");
  return new Response(stored.stream, {
    headers: {
      ...SAFE_HEADERS,
      "Content-Type": file.contentType,
      "Content-Length": String(stored.size),
      "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    },
  });
}
