import "server-only";
import { and, eq } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { manuscriptVersions, reviewStudies, taskAttachments } from "@/db/schema";
import { getTenantReviewAccess } from "@/lib/reviews";
import { isResearchDriveKey, isResearchWorkflowKey } from "@/lib/storage-drive-key";
import { getTenantSubmissionAccess } from "@/lib/submissions";
import { loadTenantTaskAccess } from "@/lib/tasks";
import type { TenantContext } from "@/lib/tenant";

export type MigrationKind = "manuscript" | "study" | "attachment";

export function legacyFileRecord(kind: MigrationKind, id: string, userId: string, store: DbOrTx = db) {
  if (kind === "manuscript") {
    return store.select({
      key: manuscriptVersions.filePath, contextId: manuscriptVersions.submissionId,
      name: manuscriptVersions.fileName,
    }).from(manuscriptVersions).where(and(eq(manuscriptVersions.id, id), eq(manuscriptVersions.uploadedById, userId)));
  }
  if (kind === "study") {
    return store.select({
      key: reviewStudies.pdfFilePath, contextId: reviewStudies.reviewId, name: reviewStudies.pdfFileName,
    }).from(reviewStudies).where(and(eq(reviewStudies.id, id), eq(reviewStudies.pdfUploadedById, userId)));
  }
  return store.select({
    key: taskAttachments.filePath, contextId: taskAttachments.taskId, name: taskAttachments.fileName,
  }).from(taskAttachments).where(and(eq(taskAttachments.id, id), eq(taskAttachments.uploadedById, userId)));
}

export async function migrationTarget(ctx: TenantContext, kind: MigrationKind, id: string) {
  const [record] = await legacyFileRecord(kind, id, ctx.user.id);
  if (!record?.key || !record.name || isResearchDriveKey(record.key) || !isResearchWorkflowKey(record.key) ||
      !record.key.startsWith(`tenants/${ctx.tenant.id}/`)) return null;
  if (kind === "manuscript") {
    const access = await getTenantSubmissionAccess(ctx, record.contextId);
    return access?.canView ? { key: record.key, name: record.name, groupId: access.submission.groupId, contentType: "application/pdf" } : null;
  }
  if (kind === "study") {
    const access = await getTenantReviewAccess(ctx, record.contextId);
    return access?.canView ? { key: record.key, name: record.name, groupId: access.review.groupId, contentType: "application/pdf" } : null;
  }
  const access = await loadTenantTaskAccess(ctx, record.contextId);
  if (!access?.canView) return null;
  const [file] = await db.select({ contentType: taskAttachments.contentType }).from(taskAttachments).where(eq(taskAttachments.id, id));
  return file ? { key: record.key, name: record.name, groupId: access.project.groupId, contentType: file.contentType } : null;
}
