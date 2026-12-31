import { ManagedDriveSettings } from "@/components/drive/settings";
// =============================================================
// ONE RESEARCH GROUP — tenant-scoped.
// Everyone who can view it: header, members, projects.
// Managers (tenant admin or the group's supervisor) also get: invite form,
// pending invites, remove buttons and "Edit group".
// Tenant admins also get "Delete group".
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  groupInvites,
  groupMembers,
  literatureReviews,
  milestones,
  projects,
  submissions,
  tenantMemberships,
  users,
} from "@/db/schema";
import { Timeline, type TimelineRow } from "@/components/timeline";
import { hasTenantPermission, requireTenantAccess, toTenantScope } from "@/lib/tenant";
import { getTenantGroup } from "@/lib/groups";
import {
  getEffectiveGroupPermissions,
  listEligibleSupervisors,
  listGroupOverridesWithTargets,
  listTenantRoles,
} from "@/lib/rbac";
import { Button, Card, PageHeader, ProjectStatusBadge, ReviewPhaseBadge, SubmissionStatusBadge, formatDate } from "@/components/ui";
import { ActivityFeed } from "@/components/activity-feed";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog } from "@/components/dialog";
import { LiveRefresh } from "@/components/live";
import { SubmitButton } from "@/components/submit-button";
import { cancelInvite, deleteGroup, leaveGroup, removeMember, updateGroupMemberRole } from "./actions";
import { AddMemberForm } from "./add-member-form";
import { EditGroupForm } from "./edit-group-form";
import { GroupPermissionsCard } from "./group-permissions-card";
import { InviteForm } from "./invite-form";

export const metadata = { title: "Research group" };

export default async function GroupPage(props: PageProps<"/t/[slug]/groups/[id]">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);

  // Unknown id (or wrong tenant) → 404. Known in this tenant but not yours → /forbidden.
  const group = await getTenantGroup(ctx.tenant.id, id);
  if (!group) notFound();

  const effective = await getEffectiveGroupPermissions(toTenantScope(ctx), group.id, {
    supervisorId: group.supervisorId,
  });
  if (!effective.permissions.has("view_group")) redirect(`${ctx.basePath}/forbidden`);

  const canManage = effective.permissions.has("manage_group");
  const { drive } = await props.searchParams;
  const canManageProjects = effective.permissions.has("manage_projects");
  const canCreateSubmissions = effective.permissions.has("create_submissions");
  const canContributeReviews = effective.permissions.has("contribute_reviews");
  const canManageGroups = hasTenantPermission(ctx, "manage_groups");

  const [supervisor] = await db.select({ name: users.name }).from(users).where(eq(users.id, group.supervisorId));

  const members = await db
    .select({
      userId: groupMembers.userId,
      role: groupMembers.role,
      joinedAt: groupMembers.joinedAt,
      name: users.name,
      email: users.email,
      tenantDesignation: tenantMemberships.designation,
      userDesignation: users.designation,
    })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .leftJoin(
      tenantMemberships,
      and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, groupMembers.userId)),
    )
    .where(eq(groupMembers.groupId, group.id))
    .orderBy(asc(groupMembers.role), asc(users.name));
  const isSelfMember = members.some((m) => m.userId === ctx.user.id);
  const canLeaveGroup = isSelfMember && ctx.user.id !== group.supervisorId;

  const groupProjects = await db
    .select({
      id: projects.id,
      title: projects.title,
      status: projects.status,
      startDate: projects.startDate,
      endDate: projects.endDate,
      createdAt: projects.createdAt,
    })
    .from(projects)
    .where(and(eq(projects.tenantId, ctx.tenant.id), eq(projects.groupId, group.id)))
    .orderBy(asc(projects.title));

  const groupReviews = await db
    .select({
      id: literatureReviews.id,
      title: literatureReviews.title,
      phase: literatureReviews.phase,
    })
    .from(literatureReviews)
    .where(and(eq(literatureReviews.tenantId, ctx.tenant.id), eq(literatureReviews.groupId, group.id)))
    .orderBy(asc(literatureReviews.title));

  // Group timeline: each project as a bar from its start to its end,
  // with its milestones as diamonds
  const projectMilestones = groupProjects.length
    ? await db
        .select({
          projectId: milestones.projectId,
          title: milestones.title,
          dueDate: milestones.dueDate,
          completed: milestones.completed,
        })
        .from(milestones)
        .where(inArray(milestones.projectId, groupProjects.map((p) => p.id)))
    : [];
  const PROJECT_BAR: Record<string, string> = {
    planning: "bg-slate-400",
    active: "bg-indigo-500",
    on_hold: "bg-amber-500",
    completed: "bg-emerald-500",
  };
  const projectRows: TimelineRow[] = groupProjects.map((p) => {
    const ms = projectMilestones.filter((m) => m.projectId === p.id && m.dueDate);
    const start = p.startDate ?? p.createdAt;
    const latest = Math.max(start.getTime(), ...ms.map((m) => m.dueDate!.getTime()));
    const end = p.endDate && p.endDate >= start ? p.endDate : new Date(latest);
    return {
      id: p.id,
      label: p.title,
      href: `${ctx.basePath}/projects/${p.id}`,
      start,
      end,
      barClass: PROJECT_BAR[p.status] ?? "bg-slate-400",
      note: `${p.status.replace("_", " ")}${p.endDate ? "" : ", no end date"}`,
      diamonds: ms.map((m) => ({ date: m.dueDate!, label: m.title, done: m.completed })),
    };
  });

  const groupSubmissions = await db
    .select({
      id: submissions.id,
      title: submissions.title,
      status: submissions.status,
    })
    .from(submissions)
    .where(and(eq(submissions.tenantId, ctx.tenant.id), eq(submissions.groupId, group.id)))
    .orderBy(desc(submissions.updatedAt));

  // Manager-only data: don't even load it for other users
  const [pendingInvites, addableMembers, groupOverrides, workspaceRoles] = canManage
    ? await Promise.all([
        db
          .select({ id: groupInvites.id, email: groupInvites.email, createdAt: groupInvites.createdAt })
          .from(groupInvites)
          .where(
            and(
              eq(groupInvites.tenantId, ctx.tenant.id),
              eq(groupInvites.groupId, group.id),
              eq(groupInvites.status, "pending"),
            ),
          )
          .orderBy(asc(groupInvites.createdAt)),
        db
          .select({ id: users.id, name: users.name, email: users.email })
          .from(tenantMemberships)
          .innerJoin(users, eq(tenantMemberships.userId, users.id))
          .where(
            and(
              eq(tenantMemberships.tenantId, ctx.tenant.id),
              eq(tenantMemberships.disabled, false),
              eq(users.disabled, false),
            ),
          )
          .orderBy(asc(users.name)),
        listGroupOverridesWithTargets(ctx.tenant.id, group.id),
        listTenantRoles(ctx.tenant.id),
      ])
    : [[], [], [], []];
  const memberIds = new Set(members.map((m) => m.userId));
  const addableCandidates = addableMembers.filter((m) => !memberIds.has(m.id));

  // Eligible supervisor choices when user holds `manage_groups`
  const supervisors = canManageGroups ? await listEligibleSupervisors(ctx.tenant.id) : undefined;
  const submissionCount = { n: groupSubmissions.length };
  const deleteBlockedReason =
    groupProjects.length > 0
      ? `This group has ${groupProjects.length} project${groupProjects.length === 1 ? "" : "s"}. Delete or move them first.`
      : submissionCount.n > 0
        ? `This group has ${submissionCount.n} paper submission${submissionCount.n === 1 ? "" : "s"}. They would be lost.`
        : groupReviews.length > 0
          ? `This group has ${groupReviews.length} systematic review${groupReviews.length === 1 ? "" : "s"}. Delete them first.`
          : null;

  return (
    <>
      <LiveRefresh scopes={[`group:${group.id}`]} />
      <PageHeader
        title={group.name}
        description={group.description ?? undefined}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {canLeaveGroup && (
              <ActionForm action={leaveGroup}>
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <input type="hidden" name="groupId" value={group.id} />
                <ConfirmButton
                  variant="secondary"
                  className="px-3 py-1.5"
                  message={`Leave ${group.name}? You'll also be removed from its projects.`}
                >
                  Leave group
                </ConfirmButton>
              </ActionForm>
            )}
            <Link href={`${ctx.basePath}/groups`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
              ← All groups
            </Link>
          </div>
        }
      />
      <p className="-mt-4 mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-700">
        <span>
          Supervisor: <span className="font-medium">{supervisor?.name ?? "—"}</span>
        </span>
        <Link href={`${ctx.basePath}/groups/${group.id}/library`} className="font-medium text-indigo-600 hover:text-indigo-700">
          Reference library
        </Link>
        {canManage && (
          <Link href={`${ctx.basePath}/groups/${group.id}/report`} className="font-medium text-indigo-600 hover:text-indigo-700">
            Report
          </Link>
        )}
      </p>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left, wide column: members and projects */}
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card className="relative overflow-x-auto" padding="p-0">
            <h2 className="px-4 pt-4 pb-2 font-semibold text-slate-900">Members ({members.length})</h2>
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">Designation</th>
                  <th className="px-4 py-3 font-medium">Group role</th>
                  <th className="px-4 py-3 font-medium">Joined</th>
                  {canManage && <th className="px-4 py-3 font-medium sr-only">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((m) => (
                  <tr key={m.userId}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{m.name}</div>
                      <div className="text-xs text-slate-500">{m.email}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{m.tenantDesignation ?? m.userDesignation ?? "—"}</td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          m.role === "lead"
                            ? "inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 capitalize ring-1 ring-emerald-200 ring-inset"
                            : "inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 capitalize ring-1 ring-slate-200 ring-inset"
                        }
                      >
                        {m.userId === group.supervisorId ? "lead" : m.role === "lead" ? "co-lead" : "member"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(m.joinedAt)}</td>
                    {canManage && (
                      <td className="px-4 py-3 text-right">
                        {m.userId !== group.supervisorId && (
                          <div className="flex items-center justify-end gap-1">
                            <ActionForm action={updateGroupMemberRole}>
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="groupId" value={group.id} />
                              <input type="hidden" name="userId" value={m.userId} />
                              <input type="hidden" name="role" value={m.role === "lead" ? "member" : "lead"} />
                              <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-indigo-600 hover:bg-indigo-50">
                                {m.role === "lead" ? "Set member" : "Make co-lead"}
                              </SubmitButton>
                            </ActionForm>
                            <ActionForm action={removeMember} success="Member removed">
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="groupId" value={group.id} />
                              <input type="hidden" name="userId" value={m.userId} />
                              <ConfirmButton
                                variant="ghost"
                                className="px-2 py-1 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                                message={`Remove ${m.name} from ${group.name}?`}
                              >
                                Remove
                              </ConfirmButton>
                            </ActionForm>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900">Projects ({groupProjects.length})</h2>
              {canManageProjects && (
                <Link
                  href={`${ctx.basePath}/projects/new?group=${group.id}`}
                  className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
                >
                  New project
                </Link>
              )}
            </div>
            {groupProjects.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No projects yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {groupProjects.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-4 py-3">
                    <Link href={`${ctx.basePath}/projects/${p.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                      {p.title}
                    </Link>
                    <ProjectStatusBadge status={p.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900">Submissions ({groupSubmissions.length})</h2>
              {canCreateSubmissions && (
                <Link
                  href={`${ctx.basePath}/submissions/new`}
                  className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
                >
                  New submission
                </Link>
              )}
            </div>
            {groupSubmissions.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No submissions yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {groupSubmissions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-4 py-3">
                    <Link href={`${ctx.basePath}/submissions/${s.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                      {s.title}
                    </Link>
                    <SubmissionStatusBadge status={s.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900">Systematic reviews ({groupReviews.length})</h2>
              {canContributeReviews && (
                <Link
                  href={`${ctx.basePath}/reviews/new?group=${group.id}`}
                  className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
                >
                  New review
                </Link>
              )}
            </div>
            {groupReviews.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No systematic reviews yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {groupReviews.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-4 py-3">
                    <Link href={`${ctx.basePath}/reviews/${r.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                      {r.title}
                    </Link>
                    <ReviewPhaseBadge phase={r.phase} />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {projectRows.length > 0 && (
            <div>
              <h2 className="mb-2 font-semibold text-slate-900">Timeline</h2>
              <Timeline label="Group timeline" zoom="month" groups={[{ title: "", rows: projectRows }]} />
            </div>
          )}

          <ActivityFeed tenantId={ctx.tenant.id} groupId={group.id} />
        </div>

        {/* Right column: management tools (only for managers) */}
        {canManage && (
          <div className="space-y-6">
            <ManagedDriveSettings slug={slug} tenantId={ctx.tenant.id} groupId={group.id} userId={ctx.user.id}
              status={typeof drive === "string" ? drive : undefined} />
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-slate-900">Pending invites ({pendingInvites.length})</h2>
                <div className="flex flex-wrap gap-2">
                  <Dialog trigger="Add member" title="Add workspace member" variant="secondary" triggerClassName="px-3 py-1.5">
                    <AddMemberForm tenantSlug={ctx.tenant.slug} groupId={group.id} candidates={addableCandidates} />
                  </Dialog>
                  <Dialog trigger="Invite member" title="Invite a member" triggerClassName="px-3 py-1.5">
                    <InviteForm tenantSlug={ctx.tenant.slug} groupId={group.id} />
                  </Dialog>
                </div>
              </div>
              {pendingInvites.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No pending invites.</p>
              ) : (
                <ul className="mt-1 divide-y divide-slate-100">
                  {pendingInvites.map((inv) => (
                    <li key={inv.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm text-slate-900">{inv.email}</div>
                        <div className="text-xs text-slate-500">Sent {formatDate(inv.createdAt)}</div>
                      </div>
                      <ActionForm action={cancelInvite} success={`Invite to ${inv.email} cancelled`}>
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="groupId" value={group.id} />
                        <input type="hidden" name="inviteId" value={inv.id} />
                        <SubmitButton variant="secondary" className="px-3 py-1.5">
                          Cancel
                        </SubmitButton>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <details>
                <summary className="cursor-pointer font-semibold text-slate-900">Edit group</summary>
                <div className="mt-4">
                  <EditGroupForm tenantSlug={ctx.tenant.slug} group={group} supervisors={supervisors} />
                </div>
              </details>
            </Card>

            <GroupPermissionsCard
              tenantSlug={ctx.tenant.slug}
              groupId={group.id}
              overrides={groupOverrides}
              roles={workspaceRoles.map((r) => ({
                id: r.id,
                name: r.name,
                color: r.color,
                isDefault: r.isDefault,
              }))}
              members={addableMembers}
            />

            {canManageGroups && (
              <Card className="border-rose-200">
                <h2 className="font-semibold text-slate-900">Delete group</h2>
                {deleteBlockedReason ? (
                  <>
                    <p className="mt-1 text-sm text-slate-600">{deleteBlockedReason}</p>
                    <Button type="button" variant="danger" disabled className="mt-3 opacity-50">
                      Delete group
                    </Button>
                  </>
                ) : (
                  <ActionForm action={deleteGroup} className="mt-3">
                    <p className="mb-3 text-sm text-slate-600">Removes the group, its members list and invites.</p>
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                    <input type="hidden" name="groupId" value={group.id} />
                    <ConfirmButton variant="danger" message={`Delete ${group.name}? This can't be undone.`}>
                      Delete group
                    </ConfirmButton>
                  </ActionForm>
                )}
              </Card>
            )}
          </div>
        )}
      </div>
    </>
  );
}
