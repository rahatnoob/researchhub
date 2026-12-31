// =============================================================
// GET /api/t/[slug]/library/export — download references as .bib
//   ?group=<id>[&id=<refId>&id=…]  a group library in this tenant
//   ?submission=<id>               a paper's attached references
//   ?project=<id>                  a project's attached references
// =============================================================

import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { libraryReferences, projectReferences, submissionReferences } from "@/db/schema";
import { toBibtexFile } from "@/lib/bibtex";
import { getTenantLibraryAccess } from "@/lib/library";
import { getTenantProjectAccess } from "@/lib/projects";
import { logSecurityEvent } from "@/lib/security-log";
import { getTenantSubmissionAccess } from "@/lib/submissions";
import { getTenantApiAccess } from "@/lib/tenant";

const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

export async function GET(req: Request, routeCtx: RouteContext<"/api/t/[slug]/library/export">) {
  const { slug } = await routeCtx.params;
  const apiAccess = await getTenantApiAccess(slug);
  if (!apiAccess.ok) return apiAccess.response;
  const { ctx } = apiAccess;

  const params = new URL(req.url).searchParams;
  const groupId = params.get("group")?.slice(0, 100);
  const submissionId = params.get("submission")?.slice(0, 100);
  const projectId = params.get("project")?.slice(0, 100);
  const columns = {
    citationKey: libraryReferences.citationKey,
    entryType: libraryReferences.entryType,
    title: libraryReferences.title,
    authors: libraryReferences.authors,
    year: libraryReferences.year,
    venue: libraryReferences.venue,
    volume: libraryReferences.volume,
    pages: libraryReferences.pages,
    doi: libraryReferences.doi,
    url: libraryReferences.url,
  };

  let refs;
  let name: string;
  if (groupId) {
    const access = await getTenantLibraryAccess(ctx, groupId);
    if (!access) return notFound();
    if (!access.canView) return refuse(ctx.tenant.id, ctx.user);
    const ids = params.getAll("id").slice(0, 2000);
    refs = await db
      .select(columns)
      .from(libraryReferences)
      .where(
        and(
          eq(libraryReferences.tenantId, ctx.tenant.id),
          eq(libraryReferences.groupId, access.group.id),
          ids.length ? inArray(libraryReferences.id, ids) : undefined,
        ),
      )
      .orderBy(asc(libraryReferences.citationKey));
    name = "library";
  } else if (submissionId) {
    const access = await getTenantSubmissionAccess(ctx, submissionId);
    if (!access) return notFound();
    if (!access.canView) return refuse(ctx.tenant.id, ctx.user);
    refs = await db
      .select(columns)
      .from(submissionReferences)
      .innerJoin(libraryReferences, eq(submissionReferences.referenceId, libraryReferences.id))
      .where(and(eq(submissionReferences.submissionId, submissionId), eq(libraryReferences.tenantId, ctx.tenant.id)))
      .orderBy(asc(libraryReferences.citationKey));
    name = "paper-references";
  } else if (projectId) {
    const access = await getTenantProjectAccess(ctx, projectId);
    if (!access) return notFound();
    if (!access.canView) return refuse(ctx.tenant.id, ctx.user);
    refs = await db
      .select(columns)
      .from(projectReferences)
      .innerJoin(libraryReferences, eq(projectReferences.referenceId, libraryReferences.id))
      .where(and(eq(projectReferences.projectId, projectId), eq(libraryReferences.tenantId, ctx.tenant.id)))
      .orderBy(asc(libraryReferences.citationKey));
    name = "project-references";
  } else {
    return notFound();
  }

  return new Response(toBibtexFile(refs), {
    headers: {
      "Content-Type": "application/x-bibtex; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.bib"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function refuse(tenantId: string, user: { id: string; email: string }) {
  await logSecurityEvent({ tenantId, type: "permission_denied", userId: user.id, email: user.email, detail: "export references" });
  return Response.json({ error: "Forbidden" }, { status: 403 });
}
