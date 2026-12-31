import { researchDestination } from "@/lib/drive-policy";
// =============================================================
// POST /api/t/[slug]/uploads/attachment — Blob mode only.
// Issues a short-lived upload token scoped strictly to
// tenants/<tenantId>/tasks/<taskId>/<name>.<ext>.
// =============================================================

import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, extensionOf, tenantAttachmentPrefix } from "@/lib/attachments";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { usesBlob } from "@/lib/storage";
import { loadTenantTaskAccess } from "@/lib/tasks";
import { getTenantApiAccess } from "@/lib/tenant";

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export async function POST(
  request: Request,
  routeCtx: RouteContext<"/api/t/[slug]/uploads/attachment">,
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
  const taskId = String(body.payload?.clientPayload ?? "").slice(0, 100);
  const pathname = String(body.payload?.pathname ?? "");

  const limit = await rateLimit("upload", `token:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return tooManyRequests(limit);

  const loaded = await loadTenantTaskAccess(ctx, taskId);
  if (!loaded?.canView) return error(404, "That task doesn't exist.");
  if (!loaded.canAttach) {
    await logSecurityEvent({
      tenantId: ctx.tenant.id,
      type: "permission_denied",
      userId: ctx.user.id,
      email: ctx.user.email,
      detail: "upload token for task attachment",
    });
    return error(403, "You can't attach files to this task.");
  }
  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, loaded.project.groupId);
  if (destination.type !== "legacy") return error(409, "This workspace uses Google Drive. Reload before uploading.");

  const prefix = tenantAttachmentPrefix(ctx.tenant.id, loaded.task.id);
  const ext = extensionOf(pathname);
  if (!ext || !pathname.startsWith(prefix) || !/^[a-z0-9-]{1,80}\.[a-z0-9]{2,5}$/.test(pathname.slice(prefix.length))) {
    return error(400, "Bad file name.");
  }

  try {
    const json = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: [ATTACHMENT_TYPES[ext].mime],
        maximumSizeInBytes: MAX_ATTACHMENT_BYTES,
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
