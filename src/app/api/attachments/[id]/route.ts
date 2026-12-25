// =============================================================
// GET /api/attachments/<id> — download a task attachment.
// Anyone who can view the task's project may download; others get 403.
// Always a download ("attachment"), never shown as a page on our site:
// nosniff + "CSP: sandbox" mean even an HTML file in disguise can't run.
// =============================================================

import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { taskAttachments } from "@/db/schema";
import { getCurrentUser, gateError } from "@/lib/auth";
import { logSecurityEvent } from "@/lib/security-log";
import { readFile } from "@/lib/storage";
import { loadTaskAccess } from "@/lib/tasks";

const SAFE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox",
  "Cache-Control": "private, no-store",
};

function message(status: number, text: string) {
  return new Response(text, { status, headers: { ...SAFE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/attachments/[id]">) {
  const user = await getCurrentUser();
  if (!user) return message(401, "Please log in to download this file.");
  const blocked = gateError(user);
  if (blocked) return message(403, blocked);

  const { id } = await ctx.params;
  if (id.length > 100) return message(404, "That file doesn't exist.");
  const [file] = await db.select().from(taskAttachments).where(eq(taskAttachments.id, id));
  if (!file) return message(404, "That file doesn't exist.");
  const loaded = await loadTaskAccess(user, file.taskId);
  if (!loaded?.canView) {
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "download task attachment" });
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
