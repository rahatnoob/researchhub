import Link from "next/link";
import type { ReviewFeatureKey } from "@/db/schema";
import { REVIEW_FEATURE_META } from "@/lib/review-templates";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { Card } from "@/components/ui";
import { enableReviewFeature } from "./actions";

export function DisabledModuleCard({
  tenantSlug,
  basePath,
  reviewId,
  featureKey,
  canManage,
}: {
  tenantSlug: string;
  basePath: string;
  reviewId: string;
  featureKey: ReviewFeatureKey;
  canManage: boolean;
}) {
  const meta = REVIEW_FEATURE_META[featureKey];
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold text-slate-900">{meta.label} is turned off for this review</h2>
      <p className="text-sm text-slate-600">{meta.summary}</p>
      <p className="text-xs text-slate-500">
        {canManage
          ? "Any previously saved records remain intact. Enable this module below or manage all modules from Overview."
          : "This review uses a streamlined SLR workflow. Ask your supervisor to enable this module if you need it for your task."}
      </p>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        {canManage && (
          <ActionForm action={enableReviewFeature} success={`${meta.label} enabled`}>
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="featureKey" value={featureKey} />
            <SubmitButton pendingText="Enabling...">Enable {meta.label}</SubmitButton>
          </ActionForm>
        )}
        <Link
          href={`${basePath}/reviews/${reviewId}`}
          className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          ← Back to Overview
        </Link>
      </div>
    </Card>
  );
}
