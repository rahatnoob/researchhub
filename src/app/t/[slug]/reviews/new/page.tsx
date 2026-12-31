// =============================================================
// NEW SYSTEMATIC REVIEW — any member of a group in this tenant
// can start an exploratory review workspace.
// =============================================================

import Link from "next/link";
import { redirect } from "next/navigation";
import { getTenantGroupsWithPermission } from "@/lib/rbac";
import { requireTenantAccess } from "@/lib/tenant";
import { toTenantScope } from "@/lib/tenant-core";
import { reviewableTenantGroups } from "@/lib/reviews";
import { textParam } from "@/lib/url";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { ReviewCreateForm } from "./review-create-form";

export const metadata = { title: "New systematic review" };

export default async function NewReviewPage(props: PageProps<"/t/[slug]/reviews/new">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const [groups, manageableGroups] = await Promise.all([
    reviewableTenantGroups(ctx),
    getTenantGroupsWithPermission(toTenantScope(ctx), "manage_reviews"),
  ]);
  if (groups.length === 0) redirect(`${ctx.basePath}/forbidden`);

  const search = await props.searchParams;
  const requestedGroup = textParam(search.group);
  const defaultGroupId = groups.find((g) => g.id === requestedGroup)?.id;

  return (
    <>
      <PageHeader
        title="New systematic review"
        description="Start with a clean, focused SLR workspace. Supervisors can enable optional coaching checklists or advanced modules for the review."
        actions={
          <Link href={`${ctx.basePath}/reviews`} className={textLinkClass}>
            ← All reviews
          </Link>
        }
      />
      <Card className="max-w-2xl">
        <ReviewCreateForm
          tenantSlug={ctx.tenant.slug}
          groups={groups}
          manageableGroupIds={manageableGroups.map((g) => g.id)}
          areas={ctx.tenant.researchAreas}
          defaultGroupId={defaultGroupId}
        />
      </Card>
    </>
  );
}
