// =============================================================
// RESEARCH GROUPS — list of groups the user can see,
// plus any invitations waiting for their answer.
//   admin      → every group
//   supervisor → groups they lead or belong to
//   researcher → groups they belong to
// =============================================================

import Link from "next/link";
import { count, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, projects, researchGroups, users } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { getPendingInvites } from "@/lib/groups";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { acceptInvite, declineInvite } from "./actions";

export const metadata = { title: "Research groups" };

export default async function GroupsPage() {
  const user = await requireUser();

  // Ids of the groups this user is a member of (used to filter for non-admins)
  const myGroupIds = db
    .select({ id: groupMembers.groupId })
    .from(groupMembers)
    .where(eq(groupMembers.userId, user.id));

  const groups = await db
    .select({
      id: researchGroups.id,
      name: researchGroups.name,
      description: researchGroups.description,
      supervisorName: users.name,
    })
    .from(researchGroups)
    .innerJoin(users, eq(researchGroups.supervisorId, users.id))
    .where(
      user.role === "admin"
        ? undefined // no filter: admins see everything
        : or(user.role === "supervisor" ? eq(researchGroups.supervisorId, user.id) : undefined, inArray(researchGroups.id, myGroupIds)),
    )
    .orderBy(researchGroups.name);

  // Count members and projects per group in two small queries,
  // then look them up by group id when drawing each card.
  const ids = groups.map((g) => g.id);
  const [memberCounts, projectCounts, invites] = await Promise.all([
    db
      .select({ groupId: groupMembers.groupId, n: count() })
      .from(groupMembers)
      .where(inArray(groupMembers.groupId, ids))
      .groupBy(groupMembers.groupId),
    db
      .select({ groupId: projects.groupId, n: count() })
      .from(projects)
      .where(inArray(projects.groupId, ids))
      .groupBy(projects.groupId),
    getPendingInvites(user.email),
  ]);
  const membersOf = new Map(memberCounts.map((r) => [r.groupId, r.n]));
  const projectsOf = new Map(projectCounts.map((r) => [r.groupId, r.n]));

  return (
    <>
      <PageHeader
        title="Research groups"
        description={
          user.role === "admin" ? "All research groups in the department." : "Groups you lead or belong to."
        }
        actions={
          user.role === "admin" && (
            <Link
              href="/groups/new"
              className="inline-flex items-center rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
            >
              New group
            </Link>
          )
        }
      />

      {/* Only shown when there is something to answer */}
      {invites.length > 0 && (
        <Card className="mb-6 border-indigo-200 bg-indigo-50/50">
          <h2 className="font-semibold text-slate-900">Pending invitations</h2>
          <ul className="mt-2 divide-y divide-indigo-100">
            {invites.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="text-sm">
                  <span className="font-medium text-slate-900">{inv.group.name}</span>
                  <span className="text-slate-600"> · invited by {inv.invitedBy.name}</span>
                </div>
                <div className="flex gap-2">
                  <ActionForm action={acceptInvite} success={`You joined ${inv.group.name}`}>
                    <input type="hidden" name="inviteId" value={inv.id} />
                    <SubmitButton className="px-3 py-1.5" pendingText="Joining...">
                      Accept
                    </SubmitButton>
                  </ActionForm>
                  <ActionForm action={declineInvite} success="Invitation declined">
                    <input type="hidden" name="inviteId" value={inv.id} />
                    <SubmitButton variant="secondary" className="px-3 py-1.5">
                      Decline
                    </SubmitButton>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {groups.length === 0 ? (
        <Card className="text-center text-sm text-slate-600">
          You&apos;re not in any research group yet. When a supervisor invites you, it will appear here.
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {groups.map((g) => (
            <Link
              key={g.id}
              href={`/groups/${g.id}`}
              className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
            >
              <Card className="h-full transition-colors hover:border-indigo-300">
                <h2 className="font-semibold text-slate-900">{g.name}</h2>
                {g.description && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{g.description}</p>}
                <p className="mt-3 text-sm text-slate-700">Supervisor: {g.supervisorName}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {membersOf.get(g.id) ?? 0} members · {projectsOf.get(g.id) ?? 0} projects
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
