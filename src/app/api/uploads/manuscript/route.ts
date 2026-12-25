// =============================================================
// POST /api/uploads/manuscript — Blob mode only (the live site).
// Vercel Functions can't receive a 20 MB request body, so the browser
// uploads the PDF straight to Vercel Blob. Before it may, it asks THIS
// route for a short-lived upload token, and we check on the server:
//   • the user is logged in and may upload to that submission
//     (an author or manager, and the paper isn't Published)
//   • the file goes under submissions/<submissionId>/
//   • it's a PDF of at most 20 MB (Blob itself enforces these two
//     limits, because they are written into the token)
// After the upload, the browser calls registerUploadedVersion()
// (src/app/(app)/submissions/actions.ts), which checks the file itself.
// =============================================================

import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { getCurrentUser, gateError } from "@/lib/auth";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { logSecurityEvent } from "@/lib/security-log";
import { usesBlob } from "@/lib/storage";
import { getSubmissionAccess } from "@/lib/submissions";
import { MAX_PDF_BYTES, uploadPrefix } from "@/lib/uploads";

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
  // We never ask Blob to call us back (onUploadCompleted doesn't fire on
  // localhost anyway), so only token requests are accepted here.
  if (body?.type !== "blob.generate-client-token") return error(400, "Bad request.");

  const submissionId = String(body.payload?.clientPayload ?? "").slice(0, 100);
  const pathname = String(body.payload?.pathname ?? "");

  const limit = await rateLimit("upload", `token:${user.id}`, user.id);
  if (!limit.ok) return tooManyRequests(limit);

  const access = await getSubmissionAccess(user, submissionId);
  if (!access) return error(404, "That submission doesn't exist.");
  if (!access.canEdit) {
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "upload token for submission" });
    return error(403, "You can't upload to this submission.");
  }
  if (access.submission.status === "published") return error(400, "This paper is published; no more versions can be added.");

  // The path must sit directly in this submission's folder, with a simple name
  const prefix = uploadPrefix(submissionId);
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
        addRandomSuffix: true, // nobody can guess or overwrite another file's name
        allowOverwrite: false,
        validUntil: Date.now() + 10 * 60 * 1000, // the token works for 10 minutes
      }),
    });
    return Response.json(json);
  } catch {
    return error(400, "Could not start the upload. Please try again.");
  }
}
