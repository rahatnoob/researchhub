// =============================================================
// ONE RESEARCH GROUP
// Everyone who can view it: header, members, projects.
// Managers (admin or the group's supervisor) also get: invite form,
// pending invites, remove buttons and "Edit group".
// Admins also get "Delete group".
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { groupInvites, groupMembers, milestones, projects, submissions, users } from "@/db/schema";
import { Timeline, type TimelineRow } from "@/components/timeline";
import { requireUser } from "@/lib/auth";
import { canManageGroup, canViewGroup, getGroup } from "@/lib/groups";
import { Button, Card, PageHeader, ProjectStatusBadge, formatDate } from "@/components/ui";
import { ActivityFeed } from "@/components/activity-feed";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog } from "@/components/dialog";
import { LiveRefresh } from "@/components/live";
import { SubmitButton } from "@/components/submit-button";
import { cancelInvite, deleteGroup, removeMember } from "./actions";
import { EditGroupForm } from "./edit-group-form";
import { InviteForm } from "./invite-form";

export const metadata = { title: "Research group" };

export default async function GroupPage(props: PageProps<"/groups/[id]">) {
  const user = await requireUser();
  const { id } = await props.params;

  // Unknown id → 404 page. Known but not yours → /forbidden.
  const group = await getGroup(id);
  if (!group) notFound();
  if (!(await canViewGroup(user, group.id))) redirect("/forbidden");

  const canManage = canManageGroup(user, group);
  const isAdmin = user.role === "admin";

  const [supervisor] = await db.select({ name: users.name }).from(users).where(eq(users.id, group.supervisorId));

  const members = await db
    .select({
      userId: groupMembers.userId,
      role: groupMembers.role,
      joinedAt: groupMembers.joinedAt,
      name: users.name,
      email: users.email,
      designation: users.designation,
    })
    .from(groupMembers)
    .innerJoin(users, eq(groupMembers.userId, users.id))
    .where(eq(groupMembers.groupId, group.id))
    .orderBy(asc(groupMembers.role), asc(users.name)); // "lead" sorts before "member"

  const groupProjects = await db
    .select({ id: projects.id, title: projects.title, status: projects.status, startDate: projects.startDate, endDate: projects.endDate, createdAt: projects.createdAt })
    .from(projects)
    .where(eq(projects.groupId, group.id))
    .orderBy(asc(projects.title));

  // Group timeline: each project as a bar from its start to its end,
  // with its milestones as diamonds
  const projectMilestones = groupProjects.length
    ? await db
        .select({ projectId: milestones.projectId, title: milestones.title, dueDate: milestones.dueDate, completed: milestones.completed })
        .from(milestones)
        .where(inArray(milestones.projectId, groupProjects.map((p) => p.id)))
    : [];
  const PROJECT_BAR: Record<string, string> = { planning: "bg-slate-400", active: "bg-indigo-500", on_hold: "bg-amber-500", completed: "bg-emerald-500" };
  const projectRows: TimelineRow[] = groupProjects.map((p) => {
    const ms = projectMilestones.filter((m) => m.projectId === p.id && m.dueDate);
    const start = p.startDate ?? p.createdAt;
    const latest = Math.max(start.getTime(), ...ms.map((m) => m.dueDate!.getTime()));
    const end = p.endDate && p.endDate >= start ? p.endDate : new Date(latest);
    return {
      id: p.id,
      label: p.title,
      href: `/projects/${p.id}`,
      start,
      end,
      barClass: PROJECT_BAR[p.status] ?? "bg-slate-400",
      note: `${p.status.replace("_", " ")}${p.endDate ? "" : ", no end date"}`,
      diamonds: ms.map((m) => ({ date: m.dueDate!, label: m.title, done: m.completed })),
    };
  });

  // Manager-only data: don't even load it for other users
  const pendingInvites = canManage
    ? await db
        .select({ id: groupInvites.id, email: groupInvites.email, createdAt: groupInvites.createdAt })
        .from(groupInvites)
        .where(and(eq(groupInvites.groupId, group.id), eq(groupInvites.status, "pending")))
        .orderBy(asc(groupInvites.createdAt))
    : [];

  // Admin-only data: supervisor choices + whether deleting is allowed
  const supervisors = isAdmin
    ? await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.role, "supervisor")).orderBy(asc(users.name))
    : undefined;
  const [submissionCount] = isAdmin
    ? await db.select({ n: count() }).from(submissions).where(eq(submissions.groupId, group.id))
    : [{ n: 0 }];
  const deleteBlockedReason =
    groupProjects.length > 0
      ? `This group has ${groupProjects.length} project${groupProjects.length === 1 ? "" : "s"}. Delete or move them first.`
      : submissionCount.n > 0
        ? `This group has ${submissionCount.n} paper submission${submissionCount.n === 1 ? "" : "s"}. They would be lost.`
        : null;

  return (
    <>
      <LiveRefresh scopes={[`group:${group.id}`]} />
      <PageHeader
        title={group.name}
        description={group.description ?? undefined}
        actions={
          <Link href="/groups" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            ← All groups
          </Link>
        }
      />
      <p className="-mt-4 mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-700">
        <span>
          Supervisor: <span className="font-medium">{supervisor?.name ?? "—"}</span>
        </span>
        <Link href={`/groups/${group.id}/library`} className="font-medium text-indigo-600 hover:text-indigo-700">
          Reference library
        </Link>
        {canManage && (
          <Link href={`/groups/${group.id}/report`} className="font-medium text-indigo-600 hover:text-indigo-700">
            Report
          </Link>
        )}
      </p>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left, wide column: members and projects */}
        <div className="min-w-0 space-y-6 lg:col-span-2">
        <Card className="relative overflow-x-auto" padding="p-0">
          {/* "relative" keeps the hidden "Actions" header inside this scroll box on phones */}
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
                    <td className="px-4 py-3 text-slate-600">{m.designation ?? "—"}</td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          m.role === "lead"
                            ? "inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 capitalize ring-1 ring-emerald-200 ring-inset"
                            : "inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 capitalize ring-1 ring-slate-200 ring-inset"
                        }
                      >
                        {m.role}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDate(m.joinedAt)}</td>
                    {canManage && (
                      <td className="px-4 py-3 text-right">
                        {/* The lead can't be removed; change the supervisor instead */}
                        {m.role !== "lead" && (
                          <ActionForm action={removeMember} success="Member removed">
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
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card>
            <h2 className="font-semibold text-slate-900">Projects ({groupProjects.length})</h2>
            {groupProjects.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No projects yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {groupProjects.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-4 py-3">
                    <Link href={`/projects/${p.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                      {p.title}
                    </Link>
                    <ProjectStatusBadge status={p.status} />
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

          <ActivityFeed groupId={group.id} />
        </div>

        {/* Right column: management tools (only for managers) */}
        {canManage && (
          <div className="space-y-6">
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-slate-900">Pending invites ({pendingInvites.length})</h2>
                <Dialog trigger="Invite member" title="Invite a member" triggerClassName="px-3 py-1.5">
                  <InviteForm groupId={group.id} />
                </Dialog>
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

            {/* <details> opens and closes without any JavaScript */}
            <Card>
              <details>
                <summary className="cursor-pointer font-semibold text-slate-900">Edit group</summary>
                <div className="mt-4">
                  <EditGroupForm group={group} supervisors={supervisors} />
                </div>
              </details>
            </Card>

            {isAdmin && (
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
