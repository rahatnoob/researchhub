import type { LiteratureReview } from "@/db/schema";
import { loadReviewPipelineProgress } from "@/lib/review-progress-server";
import { NextStep } from "./next-step";

export async function Dashboard({
  review,
  userId,
  canManage,
  canContribute,
}: {
  review: LiteratureReview;
  userId: string;
  canManage: boolean;
  canContribute: boolean;
}) {
  const loaded = await loadReviewPipelineProgress(review.tenantId, review.id, userId);
  if (!loaded) return null;

  const { summary, screeningQueue, extraCounts, linkedSubmission } = loaded;
  const locked = Boolean(review.protocolLockedAt);

  const priority = !canContribute
    ? ["Browse review progress", "/screening?view=prisma"]
    : locked && screeningQueue.conflicts > 0 && canManage
      ? ["Resolve screening conflicts", "/screening?view=conflicts"]
      : locked && screeningQueue.assignedToUser > 0
        ? ["Screen assigned papers", screeningQueue.nextAssignedUrl]
        : null;

  const guided = [summary.recommendedNext.label, summary.recommendedNext.href];

  return (
    <NextStep
      priority={priority}
      guided={guided}
      guidedDetail={summary.recommendedNext.detail}
      summary={summary}
      total={screeningQueue.totalFormal}
      done={screeningQueue.decidedFormal}
      conflicts={screeningQueue.conflicts}
      assigned={screeningQueue.assignedToUser}
      draftImportBatches={extraCounts.draftImportBatches}
      openEscalations={screeningQueue.openEscalations}
      missingFullText={screeningQueue.missingFullTextCount}
      unresolvedImpactCount={extraCounts.unresolvedImpactCount}
      pendingVerificationCount={extraCounts.pendingVerificationCount}
      evidencePackagesCount={extraCounts.evidencePackagesCount}
      finalExportBlockersCount={extraCounts.finalExportBlockersCount}
      finalExportCanExport={extraCounts.finalExportCanExport}
      linkedSubmission={linkedSubmission}
    />
  );
}
