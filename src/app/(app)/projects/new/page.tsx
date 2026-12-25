// =============================================================
// NEW PROJECT — for anyone who manages a group (admins, supervisors)
// =============================================================

import Link from "next/link";
import { redirect } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { managedGroups } from "@/lib/projects";
import { getSettings } from "@/lib/settings";
import { Card, PageHeader, textLinkClass } from "@/components/ui";
import { ProjectForm } from "../project-form";

export const metadata = { title: "New project" };

export default async function NewProjectPage() {
  const user = await requireUser();
  const groups = await managedGroups(user);
  if (groups.length === 0) redirect("/forbidden"); // researchers can't create projects

  // Members of every group this user manages, so the form can show the right checkboxes
  const members = await db
    .select({ groupId: groupMembers.groupId, id: users.id, name: users.name })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .where(
      inArray(
        groupMembers.groupId,
        groups.map((g) => g.id),
      ),
    )
    .orderBy(asc(users.name));

  const options = groups.map((g) => ({
    ...g,
    members: members.filter((m) => m.groupId === g.id).map(({ id, name }) => ({ id, name })),
  }));

  return (
    <>
      <PageHeader
        title="New project"
        description="Projects belong to a research group. You can add tasks and milestones next."
        actions={
          <Link href="/projects" className={textLinkClass}>
            ← All projects
          </Link>
        }
      />
      <Card className="max-w-xl">
        <ProjectForm mode="create" groups={options} currentUserId={user.id} areas={(await getSettings()).researchAreas} />
      </Card>
    </>
  );
}
