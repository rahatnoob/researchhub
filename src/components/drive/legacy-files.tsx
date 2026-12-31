import Link from "next/link";
import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  literatureReviews, manuscriptVersions, projects, researchFileMigrations, reviewStudies, submissions, taskAttachments, tasks,
} from "@/db/schema";
import { Card } from "@/components/ui";
import { migrationTarget, type MigrationKind } from "@/lib/research-migration-target";
import { isResearchDriveKey } from "@/lib/storage-drive-key";
import type { TenantContext } from "@/lib/tenant";
import { CopyLegacyFile } from "./copy-legacy-file";

const PAGE_SIZE = 15;

type Candidate = { id: string; key: string | null; name: string | null };

async function candidates(ctx: TenantContext, kind: MigrationKind, cursor: string): Promise<Candidate[]> {
  const userId = ctx.user.id;
  const tenantId = ctx.tenant.id;
  if (kind === "manuscript") {
    return db.select({ id: manuscriptVersions.id, key: manuscriptVersions.filePath, name: manuscriptVersions.fileName })
      .from(manuscriptVersions).innerJoin(submissions, eq(submissions.id, manuscriptVersions.submissionId))
      .leftJoin(researchFileMigrations, eq(researchFileMigrations.key, manuscriptVersions.filePath))
      .where(and(eq(submissions.tenantId, tenantId), eq(manuscriptVersions.uploadedById, userId),
        gt(manuscriptVersions.id, cursor), isNull(researchFileMigrations.completedAt)))
      .orderBy(manuscriptVersions.id).limit(PAGE_SIZE + 1);
  }
  if (kind === "study") {
    return db.select({ id: reviewStudies.id, key: reviewStudies.pdfFilePath, name: reviewStudies.pdfFileName })
      .from(reviewStudies).innerJoin(literatureReviews, eq(literatureReviews.id, reviewStudies.reviewId))
      .leftJoin(researchFileMigrations, eq(researchFileMigrations.key, reviewStudies.pdfFilePath))
      .where(and(eq(literatureReviews.tenantId, tenantId), eq(reviewStudies.pdfUploadedById, userId), isNotNull(reviewStudies.pdfFilePath),
        gt(reviewStudies.id, cursor), isNull(researchFileMigrations.completedAt)))
      .orderBy(reviewStudies.id).limit(PAGE_SIZE + 1);
  }
  return db.select({ id: taskAttachments.id, key: taskAttachments.filePath, name: taskAttachments.fileName })
    .from(taskAttachments).innerJoin(tasks, eq(tasks.id, taskAttachments.taskId)).innerJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(researchFileMigrations, eq(researchFileMigrations.key, taskAttachments.filePath))
    .where(and(eq(projects.tenantId, tenantId), eq(taskAttachments.uploadedById, userId),
      gt(taskAttachments.id, cursor), isNull(researchFileMigrations.completedAt)))
    .orderBy(taskAttachments.id).limit(PAGE_SIZE + 1);
}

export async function LegacyResearchFiles({ ctx, kind, cursor }: { ctx: TenantContext; kind: MigrationKind; cursor: string }) {
  const files = await candidates(ctx, kind, cursor);
  const visible = await Promise.all(files.slice(0, PAGE_SIZE).map(async ({ id, key }) => {
    if (!key || isResearchDriveKey(key)) return null;
    const allowed = await migrationTarget(ctx, kind, id);
    return allowed ? { id, name: allowed.name } : null;
  }));
  const path = ctx.basePath + "/storage";
  const labels = { manuscript: "Manuscripts", attachment: "Task attachments", study: "Review PDFs" } as const;
  return (
    <Card className="mt-6 max-w-xl space-y-3">
      <h2 className="font-semibold">Move existing files to Drive</h2>
      <p className="text-sm">Copy your older files to the Drive selected by the current policy. ResearchHub will switch the link after verifying the copy.</p>
      <nav aria-label="File type" className="flex flex-wrap gap-3 text-sm">
        {(["manuscript", "attachment", "study"] as const).map((option) => (
          <Link key={option} href={path + "?migration=" + option} aria-current={kind === option ? "page" : undefined}
            className="underline">{labels[option]}</Link>
        ))}
      </nav>
      <ul className="divide-y">
        {visible.map((file) => file && (
          <li key={file.id} className="space-y-2 py-3">
            <p className="break-all text-sm">{file.name}</p>
            <CopyLegacyFile slug={ctx.tenant.slug} kind={kind} id={file.id} />
          </li>
        ))}
      </ul>
      {!visible.some(Boolean) && <p className="text-sm">No eligible files on this page.</p>}
      {files.length > PAGE_SIZE && (
        <Link className="underline" href={path + "?migration=" + kind + "&after=" + encodeURIComponent(files[PAGE_SIZE - 1].id)}>Next files</Link>
      )}
    </Card>
  );
}
