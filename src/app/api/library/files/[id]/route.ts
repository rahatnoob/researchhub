import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { groupPdfPublications, researchGroups, tenants, users, zoteroFiles } from "@/db/schema";
import { gateError, getCurrentUser } from "@/lib/auth";
import { pdfHeaders, pdfRange } from "@/lib/pdf-range";
import { readPublishedPdf } from "@/lib/pdf-publication";
import { isTenantEnabledByPlatform } from "@/lib/tenant";
import { getClientIp } from "@/lib/request-info";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";

const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request: Request, route: RouteContext<"/api/library/files/[id]">) {
  const { id } = await route.params;
  if (id.length > 100) return missing();
  const [row] = await db.select({ grant: groupPdfPublications, file: zoteroFiles, tenantId: tenants.id })
    .from(groupPdfPublications)
    .innerJoin(zoteroFiles, eq(zoteroFiles.id, groupPdfPublications.fileId))
    .innerJoin(users, and(eq(users.id, zoteroFiles.owner), eq(users.disabled, false)))
    .leftJoin(researchGroups, eq(researchGroups.id, zoteroFiles.groupId))
    .leftJoin(tenants, and(eq(tenants.id, researchGroups.tenantId), eq(tenants.status, "active")))
    .where(eq(groupPdfPublications.fileId, id));
  if (!row?.grant.audience) return missing();
  if (!row.file.personalLibrary && (!row.tenantId || !(await isTenantEnabledByPlatform(row.tenantId)))) return missing();

  const user = row.grant.audience === "registered" ? await getCurrentUser() : null;
  if (row.grant.audience === "registered" && (!user || gateError(user))) return missing();
  const limit = await rateLimit("zotero", `publication:${user?.id ?? await getClientIp()}`, user?.id, { tenantId: row.tenantId });
  if (!limit.ok) return tooManyRequests(limit);
  const range = pdfRange(request.headers.get("range"), row.file.size);
  if (!range) {
    return new Response(null, {
      status: 416, headers: { "Cache-Control": "private, no-store", "Content-Range": `bytes */${row.file.size}` },
    });
  }
  const pdf = await readPublishedPdf(row.file, row.grant, range.partial ? `bytes=${range.start}-${range.end}` : undefined)
    .catch(() => null);
  const status = range.partial ? 206 : 200;
  if (!pdf?.body || pdf.status !== status) {
    await pdf?.body?.cancel();
    return missing();
  }
  const current = await db.query.groupPdfPublications.findFirst({ where: eq(groupPdfPublications.fileId, id) });
  if (current?.audience !== row.grant.audience || current.driveRevisionId !== row.grant.driveRevisionId ||
      current.driveFileId !== row.grant.driveFileId) {
    await pdf.body.cancel();
    return missing();
  }
  return new Response(pdf.body, { status, headers: pdfHeaders(row.file.name, row.file.size, range) });
}
