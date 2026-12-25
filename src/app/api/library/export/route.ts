// =============================================================
// GET /api/library/export — download references as a .bib file
//   ?group=<id>[&id=<refId>&id=…]  a library (all, or the ticked ones)
//   ?submission=<id>               a paper's attached references
//   ?project=<id>                  a project's attached references
// Only for people who can view that group / paper / project.
// =============================================================

import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { libraryReferences, projectReferences, submissionReferences } from "@/db/schema";
import { getCurrentUser, gateError } from "@/lib/auth";
import { toBibtexFile } from "@/lib/bibtex";
import { getLibraryAccess } from "@/lib/library";
import { getProjectAccess } from "@/lib/projects";
import { logSecurityEvent } from "@/lib/security-log";
import { getSubmissionAccess } from "@/lib/submissions";

const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Log in first" }, { status: 401 });
  const blocked = gateError(user);
  if (blocked) return Response.json({ error: blocked }, { status: 403 });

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
    const access = await getLibraryAccess(user, groupId);
    if (!access) return notFound();
    if (!access.canView) return refuse(user);
    const ids = params.getAll("id").slice(0, 2000);
    refs = await db
      .select(columns)
      .from(libraryReferences)
      .where(and(eq(libraryReferences.groupId, access.group.id), ids.length ? inArray(libraryReferences.id, ids) : undefined))
      .orderBy(asc(libraryReferences.citationKey));
    name = "library";
  } else if (submissionId) {
    const access = await getSubmissionAccess(user, submissionId);
    if (!access) return notFound();
    if (!access.canView) return refuse(user);
    refs = await db
      .select(columns)
      .from(submissionReferences)
      .innerJoin(libraryReferences, eq(submissionReferences.referenceId, libraryReferences.id))
      .where(eq(submissionReferences.submissionId, submissionId))
      .orderBy(asc(libraryReferences.citationKey));
    name = "paper-references";
  } else if (projectId) {
    const access = await getProjectAccess(user, projectId);
    if (!access) return notFound();
    if (!access.canView) return refuse(user);
    refs = await db
      .select(columns)
      .from(projectReferences)
      .innerJoin(libraryReferences, eq(projectReferences.referenceId, libraryReferences.id))
      .where(eq(projectReferences.projectId, projectId))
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

async function refuse(user: { id: string; email: string }) {
  await logSecurityEvent({ type: "permission_denied", userId: user.id, email: user.email, detail: "export references" });
  return Response.json({ error: "Forbidden" }, { status: 403 });
}
