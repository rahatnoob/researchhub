// =============================================================
// ONE PROJECT — header, kanban board, milestones and members (tenant-scoped).
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  groupMembers,
  milestones,
  projectMembers,
  researchGroups,
  submissions,
  taskChecklistItems,
  tasks,
  tenantMemberships,
  users,
} from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { isOverdue } from "@/lib/dates";
import { getTenantProjectAccess } from "@/lib/projects";
import { tenantCompletedPerWeek } from "@/lib/stats";
import { STATUS_LABEL, STATUS_ORDER, allowedMoves } from "@/lib/task-rules";
import {
  Button,
  Card,
  EmptyState,
  ProgressBar,
  ProjectStatusBadge,
  cn,
  formatDate,
  secondaryLinkClass,
  textLinkClass,
} from "@/components/ui";
import { ActivityFeed } from "@/components/activity-feed";
import { AttachedReferences } from "@/components/attached-references";
import { ActionForm } from "@/components/action-form";
import { DonutChart, LineChart } from "@/components/charts";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog } from "@/components/dialog";
import { LiveRefresh } from "@/components/live";
import { SubmitButton } from "@/components/submit-button";
import { deleteProject } from "../actions";
import { TaskForm } from "../../tasks/task-form";
import { addProjectMember, deleteMilestone, removeProjectMember, toggleMilestone } from "./actions";
import { KanbanBoard, type BoardTask } from "./kanban-board";
import { TASK_BAR_CLASS, Timeline, type TimelineGroup } from "@/components/timeline";
import { MilestoneForm } from "./milestone-form";

export const metadata = { title: "Project" };

export default async function ProjectPage(props: PageProps<"/t/[slug]/projects/[id]">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const search = await props.searchParams;
  const view = search.view === "timeline" ? "timeline" : "board";
  const zoom = search.zoom === "month" ? "month" : "week";

  const access = await getTenantProjectAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);
  const { project, canManage, isMember } = access;

  const [[group], members, milestoneRows, taskRows, [linked], completed] = await Promise.all([
    db
      .select({ id: researchGroups.id, name: researchGroups.name, supervisorId: researchGroups.supervisorId })
      .from(researchGroups)
      .where(and(eq(researchGroups.id, project.groupId), eq(researchGroups.tenantId, ctx.tenant.id))),
    db
      .select({ id: users.id, name: users.name, designation: users.designation })
      .from(projectMembers)
      .innerJoin(users, eq(projectMembers.userId, users.id))
      .where(eq(projectMembers.projectId, project.id))
      .orderBy(asc(users.name)),
    db.select().from(milestones).where(eq(milestones.projectId, project.id)).orderBy(asc(milestones.dueDate)),
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        priority: tasks.priority,
        startDate: tasks.startDate,
        dueDate: tasks.dueDate,
        createdAt: tasks.createdAt,
        assigneeId: tasks.assigneeId,
        milestoneId: tasks.milestoneId,
        assigneeName: users.name,
        checklistTotal: sql<number>`(select count(*) from ${taskChecklistItems} where ${taskChecklistItems.taskId} = ${tasks.id})`,
        checklistDone: sql<number>`(select count(*) from ${taskChecklistItems} where ${taskChecklistItems.taskId} = ${tasks.id} and ${taskChecklistItems.done} = 1)`,
      })
      .from(tasks)
      .leftJoin(users, eq(tasks.assigneeId, users.id))
      .where(eq(tasks.projectId, project.id))
      .orderBy(asc(tasks.position), asc(tasks.createdAt)),
    db
      .select({ n: count() })
      .from(submissions)
      .where(and(eq(submissions.tenantId, ctx.tenant.id), eq(submissions.projectId, project.id))),
    tenantCompletedPerWeek(ctx.tenant.id, { projectId: project.id }),
  ]);

  const addable = canManage
    ? (
        await db
          .select({ id: users.id, name: users.name })
          .from(groupMembers)
          .innerJoin(
            tenantMemberships,
            and(
              eq(tenantMemberships.tenantId, ctx.tenant.id),
              eq(tenantMemberships.userId, groupMembers.userId),
              eq(tenantMemberships.disabled, false),
            ),
          )
          .innerJoin(users, and(eq(groupMembers.userId, users.id), eq(users.disabled, false)))
          .where(eq(groupMembers.groupId, group.id))
          .orderBy(asc(users.name))
      ).filter((u) => !members.some((m) => m.id === u.id))
    : [];

  const milestoneName = new Map(milestoneRows.map((m) => [m.id, m.title]));
  const boardTasks: BoardTask[] = taskRows.map((t) => ({
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate,
    overdue: isOverdue(t.dueDate, t.status),
    assigneeName: t.assigneeName,
    milestoneTitle: t.milestoneId ? (milestoneName.get(t.milestoneId) ?? null) : null,
    allowed: allowedMoves({ isManager: canManage, isAssignee: t.assigneeId === ctx.user.id }, t.status),
    canReorder: canManage || t.assigneeId === ctx.user.id,
    checklistDone: Number(t.checklistDone),
    checklistTotal: Number(t.checklistTotal),
  }));
  const doneCount = taskRows.filter((t) => t.status === "done").length;
  const canAddTask = canManage || isMember;

  const statusCount = (st: string) => taskRows.filter((t) => t.status === st).length;

  const bar = (t: (typeof taskRows)[number]) => {
    const start = t.startDate ?? (t.dueDate && t.dueDate < t.createdAt ? t.dueDate : t.createdAt);
    return {
      id: t.id,
      label: t.title,
      href: `${ctx.basePath}/tasks/${t.id}`,
      start,
      end: t.dueDate && t.dueDate >= start ? t.dueDate : start,
      barClass: TASK_BAR_CLASS[t.status],
      note: `${STATUS_LABEL[t.status]}${t.dueDate ? "" : ", no due date"}`,
    };
  };
  const timelineGroups: TimelineGroup[] = [
    ...milestoneRows.map((m) => ({
      title: m.title,
      diamond: m.dueDate ? { date: m.dueDate, label: m.title, done: m.completed } : undefined,
      rows: taskRows.filter((t) => t.milestoneId === m.id).map(bar),
    })),
    ...(taskRows.some((t) => !t.milestoneId) ? [{ title: "No milestone", rows: taskRows.filter((t) => !t.milestoneId).map(bar) }] : []),
  ];
  const tabClass = (active: boolean) =>
    cn("rounded-md px-3 py-1.5 text-sm font-medium", active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100");

  return (
    <>
      <LiveRefresh scopes={[`project:${project.id}`]} />
      <div className="mb-6">
        <Link href={`${ctx.basePath}/projects`} className={textLinkClass}>
          ← All projects
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold text-slate-900">{project.title}</h1>
              <ProjectStatusBadge status={project.status} />
              {project.researchArea && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{project.researchArea}</span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-600">
              <Link href={`${ctx.basePath}/groups/${group.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                {group.name}
              </Link>
              {(project.startDate || project.endDate) && (
                <>
                  {" · "}
                  {project.startDate ? formatDate(project.startDate) : "?"} → {project.endDate ? formatDate(project.endDate) : "?"}
                </>
              )}
            </p>
            {project.description && <p className="mt-2 max-w-3xl text-sm text-slate-700">{project.description}</p>}
          </div>
          {canManage && (
            <Link href={`${ctx.basePath}/projects/${project.id}/edit`} className={secondaryLinkClass}>
              Edit project
            </Link>
          )}
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Card>
            <DonutChart
              title="Progress"
              description={`${doneCount} of ${taskRows.length} tasks are done.`}
              slices={STATUS_ORDER.map((st) => ({ label: STATUS_LABEL[st], value: statusCount(st) }))}
              center={taskRows.length ? `${Math.round((doneCount / taskRows.length) * 100)}%` : "0%"}
              centerLabel="done"
              size="sm"
            />
          </Card>
          <Card>
            <LineChart
              title="Tasks completed per week"
              description={`${completed.values.reduce((a, b) => a + b, 0)} tasks of this project were moved to Done in the last 8 weeks.`}
              labels={completed.labels.map((l) => `Wk of ${l}`)}
              series={[{ name: "Completed", values: completed.values }]}
            />
          </Card>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Project views" className="flex items-center gap-1">
          <Link href={`${ctx.basePath}/projects/${project.id}`} aria-current={view === "board" ? "page" : undefined} className={tabClass(view === "board")}>
            Board
          </Link>
          <Link href={`${ctx.basePath}/projects/${project.id}?view=timeline`} aria-current={view === "timeline" ? "page" : undefined} className={tabClass(view === "timeline")}>
            Timeline
          </Link>
        </nav>
        {canAddTask && (
          <Dialog trigger="Add task" title="Add a task">
            <TaskForm
              tenantSlug={ctx.tenant.slug}
              projectId={project.id}
              members={members}
              milestones={milestoneRows.map((m) => ({ id: m.id, name: m.title }))}
            />
          </Dialog>
        )}
      </div>
      {taskRows.length === 0 && (
        <div className="mb-3">
          <EmptyState>No tasks yet. {canAddTask ? "Use “Add task” to create the first one." : ""}</EmptyState>
        </div>
      )}
      {view === "board" ? (
        <KanbanBoard tenantSlug={ctx.tenant.slug} tasks={boardTasks} />
      ) : (
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <span className="font-medium">Zoom:</span>
            <Link href={`${ctx.basePath}/projects/${project.id}?view=timeline`} aria-current={zoom === "week" ? "true" : undefined} className={tabClass(zoom === "week")}>
              Weeks
            </Link>
            <Link href={`${ctx.basePath}/projects/${project.id}?view=timeline&zoom=month`} aria-current={zoom === "month" ? "true" : undefined} className={tabClass(zoom === "month")}>
              Months
            </Link>
            <span className="ml-auto flex flex-wrap gap-3">
              {STATUS_ORDER.map((st) => (
                <span key={st} className="flex items-center gap-1">
                  <span className={cn("size-2.5 rounded-sm", TASK_BAR_CLASS[st])} aria-hidden />
                  {STATUS_LABEL[st]}
                </span>
              ))}
              <span className="flex items-center gap-1">
                <span className="size-2.5 rotate-45 bg-indigo-600" aria-hidden />
                Milestone
              </span>
            </span>
          </div>
          {timelineGroups.length > 0 && <Timeline label="Project timeline" groups={timelineGroups} zoom={zoom} />}
        </div>
      )}

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Milestones ({milestoneRows.length})</h2>
            {canManage && (
              <Dialog trigger="New milestone" title="New milestone" variant="secondary" triggerClassName="px-3 py-1.5">
                <MilestoneForm tenantSlug={ctx.tenant.slug} projectId={project.id} />
              </Dialog>
            )}
          </div>
          {milestoneRows.length === 0 ? (
            <div className="mt-3">
              <EmptyState>No milestones yet.</EmptyState>
            </div>
          ) : (
            <ul className="mt-1 divide-y divide-slate-100">
              {milestoneRows.map((m) => {
                const inMilestone = taskRows.filter((t) => t.milestoneId === m.id);
                const done = inMilestone.filter((t) => t.status === "done").length;
                return (
                  <li key={m.id} className="py-3" aria-label={`Milestone ${m.title}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className={cn("text-sm font-medium", m.completed ? "text-slate-500" : "text-slate-900")}>
                          {m.completed && (
                            <span className="mr-1 text-emerald-600" aria-hidden>
                              ✓
                            </span>
                          )}
                          {m.title}
                          {m.completed && <span className="ml-2 text-xs font-normal text-emerald-700">Completed</span>}
                        </div>
                        {m.dueDate && <div className="text-xs text-slate-500">Due {formatDate(m.dueDate)}</div>}
                      </div>
                      {canManage && (
                        <div className="flex gap-2">
                          <ActionForm action={toggleMilestone} success={m.completed ? "Milestone reopened" : "Milestone completed"}>
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="projectId" value={project.id} />
                            <input type="hidden" name="milestoneId" value={m.id} />
                            <SubmitButton variant="secondary" className="px-2 py-1 text-xs">
                              {m.completed ? "Reopen" : "Mark complete"}
                            </SubmitButton>
                          </ActionForm>
                          <ActionForm action={deleteMilestone} success="Milestone deleted">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="projectId" value={project.id} />
                            <input type="hidden" name="milestoneId" value={m.id} />
                            <ConfirmButton
                              variant="ghost"
                              className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                              message={`Delete milestone "${m.title}"? Its tasks stay, with no milestone.`}
                            >
                              Delete
                            </ConfirmButton>
                          </ActionForm>
                        </div>
                      )}
                    </div>
                    <div className="mt-2 max-w-xs">
                      <ProgressBar done={done} total={inMilestone.length} label={`${m.title} progress`} />
                    </div>
                    {canManage && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs font-medium text-indigo-600">Edit milestone</summary>
                        <div className="mt-2">
                          <MilestoneForm tenantSlug={ctx.tenant.slug} projectId={project.id} milestone={m} />
                        </div>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card>
          <h2 className="font-semibold text-slate-900">Members ({members.length})</h2>
          {members.length === 0 ? (
            <div className="mt-3">
              <EmptyState>No members yet.</EmptyState>
            </div>
          ) : (
            <ul className="mt-1 divide-y divide-slate-100">
              {members.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-3" aria-label={`Member ${m.name}`}>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900">
                      {m.name}
                      {m.id === group.supervisorId && <span className="ml-2 text-xs font-normal text-emerald-700">Supervisor</span>}
                    </div>
                    {m.designation && <div className="text-xs text-slate-500">{m.designation}</div>}
                  </div>
                  {canManage && m.id !== group.supervisorId && (
                    <ActionForm action={removeProjectMember} success={`${m.name} removed from the project`}>
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="projectId" value={project.id} />
                      <input type="hidden" name="userId" value={m.id} />
                      <ConfirmButton
                        variant="ghost"
                        className="px-2 py-1 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                        message={`Remove ${m.name} from this project? Their unfinished tasks become unassigned.`}
                      >
                        Remove
                      </ConfirmButton>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canManage && (
            <div className="mt-4 border-t border-slate-100 pt-4">
              {addable.length === 0 ? (
                <p className="text-sm text-slate-500">Everyone in {group.name} is already on this project.</p>
              ) : (
                <ActionForm action={addProjectMember} success="Member added" className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                  <input type="hidden" name="projectId" value={project.id} />
                  <div className="min-w-0 flex-1">
                    <label htmlFor="add-member" className="block text-sm font-medium text-slate-700">
                      Add a group member
                    </label>
                    <select
                      id="add-member"
                      name="userId"
                      required
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
                    >
                      {addable.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <SubmitButton pendingText="Adding...">Add</SubmitButton>
                </ActionForm>
              )}
            </div>
          )}
        </Card>
      </div>

      <div className="mt-6">
        <AttachedReferences
          target={{ projectId: project.id }}
          tenantId={ctx.tenant.id}
          tenantSlug={ctx.tenant.slug}
          groupId={project.groupId}
          canEdit={canManage || isMember}
        />
      </div>

      <div className="mt-6">
        <ActivityFeed tenantId={ctx.tenant.id} projectId={project.id} />
      </div>

      {canManage && (
        <Card className="mt-6 border-rose-200">
          <h2 className="font-semibold text-slate-900">Delete project</h2>
          {linked.n > 0 ? (
            <>
              <p className="mt-1 text-sm text-slate-600">
                {linked.n} paper submission{linked.n === 1 ? " is" : "s are"} linked to this project, so it can&apos;t be
                deleted.
              </p>
              <Button type="button" variant="danger" disabled className="mt-3 opacity-50">
                Delete project
              </Button>
            </>
          ) : (
            <ActionForm action={deleteProject} className="mt-3">
              <p className="mb-3 text-sm text-slate-600">Removes the project with all its tasks and milestones.</p>
              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
              <input type="hidden" name="projectId" value={project.id} />
              <ConfirmButton variant="danger" message={`Delete "${project.title}"? This can't be undone.`}>
                Delete project
              </ConfirmButton>
            </ActionForm>
          )}
        </Card>
      )}
    </>
  );
}
