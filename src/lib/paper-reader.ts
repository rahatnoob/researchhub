import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { personalPapers, paperPdfs, readerGrants, studyPdfHistory, reviewStudies, zoteroFiles } from "@/db/schema";
import { getTenantReferenceAccess } from "./library";
import { getTenantReviewAccess } from "./reviews";
import type { TenantContext } from "./tenant-core";
import { storageScope } from "./zotero";
import { sha256 } from "./crypto";

export async function readerAccess(ctx: TenantContext, id: string, studyId: string) {
  const tenantId = ctx.tenant.id;
  const owner = ctx.user.id;
  const [personal] = await db
    .select()
    .from(personalPapers)
    .where(and(eq(personalPapers.id, id), eq(personalPapers.owner, owner), eq(personalPapers.tenantId, tenantId)));
  const group = personal ? null : await getTenantReferenceAccess(ctx, id);
  const ref = personal ?? group?.ref;
  if (!ref) return null;
  const [study] =
    studyId && group
      ? await db
          .select()
          .from(reviewStudies)
          .where(
            and(eq(reviewStudies.id, studyId), eq(reviewStudies.referenceId, id), eq(reviewStudies.tenantId, tenantId)),
          )
      : [];
  const review = study ? await getTenantReviewAccess(ctx, study.reviewId) : null;
  if (studyId && (!study || !review?.canView || review.group.id !== group?.group.id)) return null;
  const versions: {
    id: string;
    name: string;
    date: Date | null;
    path?: string;
    file?: typeof zoteroFiles.$inferSelect;
  }[] = [];
  if (study) {
    if (study.pdfFilePath)
      versions.push({
        id: sha256(study.pdfFilePath),
        name: study.pdfFileName ?? "Study PDF",
        date: study.pdfUploadedAt,
        path: study.pdfFilePath,
      });
    const history = await db
      .select()
      .from(studyPdfHistory)
      .where(eq(studyPdfHistory.studyId, study.id))
      .orderBy(desc(studyPdfHistory.createdAt));
    for (const item of history) versions.push({ id: item.id, name: item.name, date: item.createdAt, path: item.path });
  }
  if (personal || study) {
    const rows = await db
      .select({ file: zoteroFiles, id: paperPdfs.id, date: paperPdfs.createdAt, owner: personalPapers.owner })
      .from(paperPdfs)
      .innerJoin(personalPapers, eq(personalPapers.id, paperPdfs.paperId))
      .innerJoin(zoteroFiles, eq(zoteroFiles.id, paperPdfs.fileId))
      .where(
        and(
          eq(personalPapers.tenantId, tenantId),
          eq(zoteroFiles.owner, personalPapers.owner),
          isNull(zoteroFiles.groupId),
          eq(zoteroFiles.personalLibrary, true),
          eq(zoteroFiles.size, zoteroFiles.received),
          personal
            ? eq(paperPdfs.paperId, personal.id)
            : sql`exists (select 1 from ${readerGrants} where ${readerGrants.attachmentId}=${paperPdfs.id} and ${readerGrants.studyId}=${study!.id} and ${readerGrants.groupId}=${group!.group.id})`,
        ),
      )
      .orderBy(desc(paperPdfs.createdAt), desc(sql`paper_pdfs.rowid`));
    for (const row of rows) {
      if (study && !(await storageScope(row.owner, group!.group.id))?.canAdd) continue;
      versions.push({ id: row.id, name: row.file.name, date: row.date, file: row.file });
    }
  }
  return {
    ref,
    personal,
    group,
    study,
    review,
    versions,
    paper: study ? "study:" + study.id : (personal ? "private:" : "group:") + id,
  };
}
