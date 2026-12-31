import { researchDestination } from "@/lib/drive-policy";
// =============================================================
// POST /api/t/[slug]/uploads/manuscript — Blob mode only.
// Issues a short-lived upload token scoped strictly to
// tenants/<tenantId>/submissions/<submissionId>/<name>.pdf.
// =============================================================

import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { usesBlob } from "@/lib/storage";
import { getTenantSubmissionAccess } from "@/lib/submissions";
import { getTenantApiAccess } from "@/lib/tenant";
import { MAX_PDF_BYTES, tenantUploadPrefix } from "@/lib/uploads";

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export async function POST(
  request: Request,
  routeCtx: RouteContext<"/api/t/[slug]/uploads/manuscript">,
) {
  if (!usesBlob()) return error(404, "Direct uploads are only used with cloud storage.");

  const { slug } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) return apiAccess.response;
  const { ctx } = apiAccess;

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return error(400, "Bad request.");
  }
  if (body?.type !== "blob.generate-client-token") return error(400, "Bad request.");

  const submissionId = String(body.payload?.clientPayload ?? "").slice(0, 100);
  const pathname = String(body.payload?.pathname ?? "");

  const limit = await rateLimit("upload", `token:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const access = await getTenantSubmissionAccess(ctx, submissionId);
  if (!access) return error(404, "That submission doesn't exist.");
  if (!access.canEdit) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: "upload token for submission",
    });
    return error(403, "You can't upload to this submission.");
  }
  if (access.submission.status === "published") return error(400, "This paper is published; no more versions can be added.");

  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, access.submission.groupId);
  if (destination.type !== "legacy") return error(409, "This workspace uses Google Drive. Reload before uploading.");

  const prefix = tenantUploadPrefix(ctx.tenant.id, submissionId);
  if (!pathname.startsWith(prefix) || !/^[a-z0-9-]{1,80}\.pdf$/.test(pathname.slice(prefix.length))) {
    return error(400, "Bad file name.");
  }

  try {
    const json = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ["application/pdf"],
        maximumSizeInBytes: MAX_PDF_BYTES,
        addRandomSuffix: true,
        allowOverwrite: false,
        validUntil: Date.now() + 10 * 60 * 1000,
      }),
    });
    return Response.json(json);
  } catch {
    return error(400, "Could not start the upload. Please try again.");
  }
}
