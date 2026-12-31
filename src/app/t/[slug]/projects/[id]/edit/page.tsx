// =============================================================
// EDIT PROJECT — managers only (tenant admin or the group's supervisor)
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { researchGroups } from "@/db/schema";
import { hasTenantPermission, requireTenantAccess } from "@/lib/tenant";
import { getTenantProjectAccess } from "@/lib/projects";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { ProjectForm } from "../../project-form";
import { MoveProjectForm } from "./move-project-form";

export const metadata = { title: "Edit project" };

export default async function EditProjectPage(props: PageProps<"/t/[slug]/projects/[id]/edit">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantProjectAccess(ctx, id);
  if (!access) notFound();
  if (!access.canManage) redirect(`${ctx.basePath}/forbidden`);
  const { project } = access;
  const otherGroups =
    hasTenantPermission(ctx, "manage_groups")
      ? await db
          .select({ id: researchGroups.id, name: researchGroups.name })
          .from(researchGroups)
          .where(and(eq(researchGroups.tenantId, ctx.tenant.id), ne(researchGroups.id, project.groupId)))
          .orderBy(asc(researchGroups.name))
      : [];

  return (
    <>
      <PageHeader
        title="Edit project"
        description={project.title}
        actions={
          <Link href={`${ctx.basePath}/projects/${project.id}`} className={textLinkClass}>
            ← Back to project
          </Link>
        }
      />
      <div className="max-w-xl space-y-6">
        <Card>
          <ProjectForm
            mode="edit"
            tenantSlug={ctx.tenant.slug}
            project={project}
            areas={ctx.tenant.researchAreas}
          />
        </Card>
        {otherGroups.length > 0 && (
          <Card>
            <h2 className="font-semibold text-slate-900">Move to another group</h2>
            <p className="mt-1 text-sm text-slate-600">
              Existing project members will be added to the destination group so no one loses access. Projects with linked submissions must be unlinked first.
            </p>
            <MoveProjectForm tenantSlug={ctx.tenant.slug} projectId={project.id} groups={otherGroups} />
          </Card>
        )}
      </div>
    </>
  );
}
