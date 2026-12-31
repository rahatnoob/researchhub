// =============================================================
// GET /api/t/[slug]/files/<versionId> — download a manuscript PDF.
// Strictly tenant-scoped: checks submissions.tenantId === ctx.tenant.id
// and canViewTenantSubmission before streaming with sandbox headers.
// =============================================================

import type { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { manuscriptVersions, submissions } from "@/db/schema";
import { logSecurityEvent } from "@/lib/security-log";
import { readFile } from "@/lib/storage";
import { canViewTenantSubmission } from "@/lib/submissions";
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
  routeCtx: RouteContext<"/api/t/[slug]/files/[versionId]">,
) {
  const { slug, versionId } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) {
    const status = apiAccess.response.status;
    const text = status === 401 ? "Please log in to download this file." : status === 404 ? "That file doesn't exist." : "You don't have permission to download this file.";
    return message(status, text);
  }
  const { ctx } = apiAccess;

  if (versionId.length > 100) return message(404, "That file doesn't exist.");
  const [row] = await db
    .select({
      fileName: manuscriptVersions.fileName,
      filePath: manuscriptVersions.filePath,
      groupId: submissions.groupId,
      tenantId: submissions.tenantId,
    })
    .from(manuscriptVersions)
    .innerJoin(submissions, eq(manuscriptVersions.submissionId, submissions.id))
    .where(and(eq(manuscriptVersions.id, versionId), eq(submissions.tenantId, ctx.tenant.id)));
  if (!row) return message(404, "That file doesn't exist.");
  if (!(await canViewTenantSubmission(ctx, row))) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: "download manuscript",
    });
    return message(403, "You don't have permission to download this file.");
  }

  const file = await readFile(row.filePath);
  if (!file) return message(404, "Sorry, this file is missing from the server. Ask the author to upload it again.");

  const asciiName = row.fileName.replace(/[^\w.\- ]/g, "_");
  return new Response(file.stream, {
    headers: {
      ...SAFE_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Length": String(file.size),
      "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
    },
  });
}
