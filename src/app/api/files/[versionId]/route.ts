// =============================================================
// FILE DOWNLOAD — /api/files/<versionId>
// Manuscripts are stored outside public/, so this is the only way
// to download one, and it checks permission first:
//   not logged in → 401, can't view the paper → 403,
//   file missing → a friendly 404.
// (The proxy skips /api, so this route checks the login itself.)
//
// The file is streamed through this route in both storage modes. On
// Vercel, streamed responses aren't held to the 4.5 MB response limit,
// so 20 MB PDFs work, and the file never gets a public or signed URL.
// The headers below make the browser always DOWNLOAD it, never show it
// as a page on our site (a crafted "PDF" can't run scripts here).
// =============================================================

import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { manuscriptVersions, submissions } from "@/db/schema";
import { getCurrentUser, gateError } from "@/lib/auth";
import { logSecurityEvent } from "@/lib/security-log";
import { readFile } from "@/lib/storage";
import { canViewSubmission } from "@/lib/submissions";

// Sent with every response from this route, including the error messages
const SAFE_HEADERS = {
  "X-Content-Type-Options": "nosniff", // never guess the type
  "Content-Security-Policy": "sandbox", // even if opened, it runs no scripts and gets no cookies
  "Cache-Control": "private, no-store",
};

function message(status: number, text: string) {
  return new Response(text, { status, headers: { ...SAFE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/files/[versionId]">) {
  const user = await getCurrentUser();
  if (!user) return message(401, "Please log in to download this file.");
  const blocked = gateError(user);
  if (blocked) return message(403, blocked);

  const { versionId } = await ctx.params;
  if (versionId.length > 100) return message(404, "That file doesn't exist.");
  const [row] = await db
    .select({ fileName: manuscriptVersions.fileName, filePath: manuscriptVersions.filePath, groupId: submissions.groupId })
    .from(manuscriptVersions)
    .innerJoin(submissions, eq(manuscriptVersions.submissionId, submissions.id))
    .where(eq(manuscriptVersions.id, versionId));
  if (!row) return message(404, "That file doesn't exist.");
  if (!(await canViewSubmission(user, row))) {
    await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "download manuscript" });
    return message(403, "You don't have permission to download this file.");
  }

  const file = await readFile(row.filePath);
  if (!file) return message(404, "Sorry, this file is missing from the server. Ask the author to upload it again.");

  // Only plain characters in the header's file name; the full name goes in filename*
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
