// =============================================================
// GET /api/t/[slug]/reviews/[id]/studies/[studyId]/pdf
// Downloads a study's private PDF with tenant + group access checks
// and sandboxed headers matching /api/t/[slug]/files/[versionId].
// =============================================================

import type { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { reviewStudies } from "@/db/schema";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { getTenantReviewAccess } from "@/lib/reviews";
import { logSecurityEvent } from "@/lib/security-log";
import { readFile } from "@/lib/storage";
import { getTenantApiAccess } from "@/lib/tenant";
import { tenantStudyPdfPrefix } from "@/lib/uploads";

const SAFE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox",
  "Cache-Control": "private, no-store",
};

function message(status: number, text: string) {
  return new Response(text, { status, headers: { ...SAFE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(
  req: NextRequest,
  routeCtx: RouteContext<"/api/t/[slug]/reviews/[id]/studies/[studyId]/pdf">,
) {
  const { slug, id, studyId } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) {
    const status = apiAccess.response.status;
    const text =
      status === 401
        ? "Please log in to download this file."
        : status === 404
          ? "That file doesn't exist."
          : "You don't have permission to download this file.";
    return message(status, text);
  }
  const { ctx } = apiAccess;

  const access = await getTenantReviewAccess(ctx, id);
  if (!access) return message(404, "That file doesn't exist.");
  if (!access.canView) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: `download study pdf ${studyId}`,
    });
    return message(403, "You don't have permission to download this file.");
  }

  const limit = await rateLimit("reviewExport", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const [row] = await db
    .select({
      pdfFileName: reviewStudies.pdfFileName,
      pdfFilePath: reviewStudies.pdfFilePath,
    })
    .from(reviewStudies)
    .where(
      and(
        eq(reviewStudies.id, studyId.slice(0, 100)),
        eq(reviewStudies.tenantId, ctx.tenant.id),
        eq(reviewStudies.reviewId, access.review.id),
      ),
    );
  if (!row?.pdfFilePath || !row.pdfFileName) return message(404, "No PDF is attached to this study.");

  const expectedPrefix = tenantStudyPdfPrefix(ctx.tenant.id, access.review.id);
  if (!row.pdfFilePath.startsWith(expectedPrefix)) {
    return message(404, "That file doesn't exist.");
  }

  const file = await readFile(row.pdfFilePath);
  if (!file) return message(404, "Sorry, this PDF is missing from storage.");

  const asciiName = row.pdfFileName.replace(/[^\w.\- ]/g, "_");
  const isInline = req.nextUrl.searchParams.get("inline") === "1";
  const disposition = isInline ? "inline" : "attachment";
  return new Response(file.stream, {
    headers: {
      ...SAFE_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Length": String(file.size),
      "Content-Disposition": `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.pdfFileName)}`,
    },
  });
}
