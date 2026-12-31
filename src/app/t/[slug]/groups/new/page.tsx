// =============================================================
// NEW GROUP (tenant admins only)
// =============================================================

import Link from "next/link";
import { listEligibleSupervisors } from "@/lib/rbac";
import { requireTenantPermission } from "@/lib/tenant";
import { Card, PageHeader } from "@/components/ui";
import { NewGroupForm } from "./new-group-form";

export const metadata = { title: "New group" };

export default async function NewGroupPage(props: PageProps<"/t/[slug]/groups/new">) {
  const { slug } = await props.params;
  const ctx = await requireTenantPermission(slug, "manage_groups");

  const supervisors = await listEligibleSupervisors(ctx.tenant.id);

  return (
    <>
      <PageHeader
        title="New research group"
        description="The supervisor you choose becomes the group's lead."
        actions={
          <Link href={`${ctx.basePath}/groups`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            ← All groups
          </Link>
        }
      />
      <Card className="max-w-xl">
        <NewGroupForm tenantSlug={ctx.tenant.slug} supervisors={supervisors} />
      </Card>
    </>
  );
}
