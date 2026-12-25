// =============================================================
// EDIT PROJECT — managers only (admin or the group's supervisor)
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getProjectAccess } from "@/lib/projects";
import { getSettings } from "@/lib/settings";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { ProjectForm } from "../../project-form";

export const metadata = { title: "Edit project" };

export default async function EditProjectPage(props: PageProps<"/projects/[id]/edit">) {
  const user = await requireUser();
  const { id } = await props.params;
  const access = await getProjectAccess(user, id);
  if (!access) notFound();
  if (!access.canManage) redirect("/forbidden");
  const { project } = access;

  return (
    <>
      <PageHeader
        title="Edit project"
        description={project.title}
        actions={
          <Link href={`/projects/${project.id}`} className={textLinkClass}>
            ← Back to project
          </Link>
        }
      />
      <Card className="max-w-xl">
        <ProjectForm mode="edit" project={project} areas={(await getSettings()).researchAreas} />
      </Card>
    </>
  );
}
