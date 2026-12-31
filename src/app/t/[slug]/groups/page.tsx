// =============================================================
// RESEARCH GROUPS — list of groups the user can see in this tenant,
// plus any invitations waiting for their answer.
//   admin      → every group in this tenant
//   supervisor → groups they lead or belong to in this tenant
//   researcher → groups they belong to in this tenant
// =============================================================

import Link from "next/link";
import { and, count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { groupMembers, projects, researchGroups, users } from "@/db/schema";
import { hasTenantPermission, requireTenantAccess } from "@/lib/tenant";
import { getTenantPendingGroupInvites } from "@/lib/groups";
import { viewableTenantGroupIds } from "@/lib/projects";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { acceptInvite, declineInvite } from "./actions";

export const metadata = { title: "Research groups" };

export default async function GroupsPage(props: PageProps<"/t/[slug]/groups">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);

  const viewableIds = await viewableTenantGroupIds(ctx);
  const canManageGroups = hasTenantPermission(ctx, "manage_groups");
  const canViewAll = hasTenantPermission(ctx, "view_all_groups");

  const groups = viewableIds.length
    ? await db
        .select({
          id: researchGroups.id,
          name: researchGroups.name,
          description: researchGroups.description,
          supervisorName: users.name,
        })
        .from(researchGroups)
        .innerJoin(users, eq(researchGroups.supervisorId, users.id))
        .where(and(eq(researchGroups.tenantId, ctx.tenant.id), inArray(researchGroups.id, viewableIds)))
        .orderBy(researchGroups.name)
    : [];

  // Count members and projects per group in two small queries,
  // then look them up by group id when drawing each card.
  const ids = groups.map((g) => g.id);
  const [memberCounts, projectCounts, invites] = await Promise.all([
    ids.length
      ? db
          .select({ groupId: groupMembers.groupId, n: count() })
          .from(groupMembers)
          .where(inArray(groupMembers.groupId, ids))
          .groupBy(groupMembers.groupId)
      : Promise.resolve([]),
    ids.length
      ? db
          .select({ groupId: projects.groupId, n: count() })
          .from(projects)
          .where(and(eq(projects.tenantId, ctx.tenant.id), inArray(projects.groupId, ids)))
          .groupBy(projects.groupId)
      : Promise.resolve([]),
    getTenantPendingGroupInvites(ctx.tenant.id, ctx.user.email),
  ]);
  const membersOf = new Map(memberCounts.map((r) => [r.groupId, r.n]));
  const projectsOf = new Map(projectCounts.map((r) => [r.groupId, r.n]));

  return (
    <>
      <PageHeader
        title="Research groups"
        description={
          canViewAll
            ? `All research groups in ${ctx.tenant.name}.`
            : "Groups you lead or belong to."
        }
        actions={
          canManageGroups && (
            <Link
              href={`${ctx.basePath}/groups/new`}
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
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                    <input type="hidden" name="inviteId" value={inv.id} />
                    <SubmitButton className="px-3 py-1.5" pendingText="Joining...">
                      Accept
                    </SubmitButton>
                  </ActionForm>
                  <ActionForm action={declineInvite} success="Invitation declined">
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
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
              href={`${ctx.basePath}/groups/${g.id}`}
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
