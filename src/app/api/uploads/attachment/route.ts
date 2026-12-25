// =============================================================
// POST /api/uploads/attachment — Blob mode only (the live site).
// Like /api/uploads/manuscript: the browser asks for a short-lived upload
// token for ONE task, then uploads straight to Vercel Blob. Checked here:
//   • logged in, and may attach files to that task
//   • the path is tasks/<taskId>/<simple name>.<allowed extension>
//   • at most 20 MB and an allowed type (written into the token)
// registerAttachment() then checks the file's real bytes.
// =============================================================

import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { getCurrentUser, gateError } from "@/lib/auth";
import { ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES, attachmentPrefix, extensionOf } from "@/lib/attachments";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { usesBlob } from "@/lib/storage";
import { loadTaskAccess } from "@/lib/tasks";

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  if (!usesBlob()) return error(404, "Direct uploads are only used with cloud storage.");
  const user = await getCurrentUser();
  if (!user) return error(401, "Please log in again.");
  const blocked = gateError(user);
  if (blocked) return error(403, blocked);

  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    return error(400, "Bad request.");
  }
  if (body?.type !== "blob.generate-client-token") return error(400, "Bad request.");
  const taskId = String(body.payload?.clientPayload ?? "").slice(0, 100);
  const pathname = String(body.payload?.pathname ?? "");

  const limit = await rateLimit("upload", `token:${user.id}`, user.id);
  if (!limit.ok) return tooManyRequests(limit);

  const loaded = await loadTaskAccess(user, taskId);
  if (!loaded?.canView) return error(404, "That task doesn't exist.");
  if (!loaded.canAttach) {
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "upload token for task attachment" });
    return error(403, "You can't attach files to this task.");
  }
  const prefix = attachmentPrefix(loaded.task.id);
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
