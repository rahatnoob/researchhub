// =============================================================
// ONE TASK — full details, status buttons, inline editing (title,
// assignee, priority, due date), the full edit form, and delete.
// Anyone who can view the project can open it.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { milestones, projectMembers, taskAttachments, taskChecklistItems, tasks, users } from "@/db/schema";
import { usesBlob } from "@/lib/storage";
import { formatBytes } from "@/lib/format-bytes";
import { SubmitButton } from "@/components/submit-button";
import { AttachmentForm } from "./attachment-form";
import { Checklist } from "./checklist";
import { deleteAttachment } from "./actions";
import { requireUser } from "@/lib/auth";
import { isOverdue, toDateInput } from "@/lib/dates";
import { getProjectAccess } from "@/lib/projects";
import { allowedMoves } from "@/lib/task-rules";
import { Card, PriorityBadge, TaskStatusBadge, cn, formatDate, textLinkClass } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { LiveRefresh } from "@/components/live";
import { CommentThread } from "@/components/comments/comment-thread";
import { deleteTask } from "../actions";
import { TaskForm } from "../task-form";
import { InlineAssignee, InlineDueDate, InlinePriority, InlineStartDate, InlineTitle } from "./inline-edit";
import { StatusButtons } from "./status-buttons";

export const metadata = { title: "Task" };

export default async function TaskPage(props: PageProps<"/tasks/[id]">) {
  const user = await requireUser();
  const { id } = await props.params;

  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!task) notFound();
  const access = await getProjectAccess(user, task.projectId);
  if (!access?.canView) redirect("/forbidden");
  const { project, canManage } = access;

  const [people, milestoneRows, members, checklist, attachments] = await Promise.all([
    // assignee + creator names in one query
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: milestones.id, name: milestones.title }).from(milestones).where(eq(milestones.projectId, project.id)),
    db
      .select({ id: users.id, name: users.name })
      .from(projectMembers)
      .innerJoin(users, eq(projectMembers.userId, users.id))
      .where(eq(projectMembers.projectId, project.id))
      .orderBy(asc(users.name)),
    db
      .select({ id: taskChecklistItems.id, text: taskChecklistItems.text, done: taskChecklistItems.done })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, task.id))
      .orderBy(asc(taskChecklistItems.position), asc(taskChecklistItems.createdAt)),
    db.select().from(taskAttachments).where(eq(taskAttachments.taskId, task.id)).orderBy(asc(taskAttachments.createdAt)),
  ]);
  const nameOf = (userId: string | null) => people.find((p) => p.id === userId)?.name;
  const milestone = milestoneRows.find((m) => m.id === task.milestoneId);

  const canEdit = canManage || task.createdById === user.id;
  const allowed = allowedMoves({ isManager: canManage, isAssignee: task.assigneeId === user.id }, task.status);
  const overdue = isOverdue(task.dueDate, task.status);
  // Who may change the checklist / add files (the server checks again)
  const canEditChecklist = canManage || task.assigneeId === user.id || task.createdById === user.id;
  const canAttach = canManage || access.isMember || task.assigneeId === user.id;

  return (
    <>
      <Link href={`/projects/${project.id}`} className={textLinkClass}>
        ← {project.title}
      </Link>
      {/* Keeps this page in step when others comment or change the task */}
      <LiveRefresh scopes={[`task:${task.id}`]} />
      <div className="mt-3 mb-6 flex flex-wrap items-center gap-3">
        {canEdit ? (
          <InlineTitle taskId={task.id} title={task.title} />
        ) : (
          <h1 className="text-2xl font-semibold text-slate-900">{task.title}</h1>
        )}
        <TaskStatusBadge status={task.status} />
        <PriorityBadge priority={task.priority} />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <h2 className="font-semibold text-slate-900">Description</h2>
            <p className="mt-2 text-sm whitespace-pre-line text-slate-700">{task.description || "No description."}</p>
          </Card>

          <Card>
            <h2 className="mb-3 font-semibold text-slate-900">Status</h2>
            <StatusButtons taskId={task.id} current={task.status} allowed={allowed} />
          </Card>

          <Card>
            <Checklist taskId={task.id} items={checklist} canEdit={canEditChecklist} />
          </Card>

          <Card>
            <h2 className="font-semibold text-slate-900">Files ({attachments.length})</h2>
            {attachments.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No files attached.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100" aria-label="Attached files">
                {attachments.map((a) => (
                  <li key={a.id} aria-label={a.fileName} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <a href={`/api/attachments/${a.id}`} className="block truncate text-sm font-medium text-indigo-600 hover:text-indigo-700" download>
                        {a.fileName}
                      </a>
                      <span className="text-xs text-slate-500">
                        {formatBytes(a.size)} · {nameOf(a.uploadedById) ?? "Someone"} · {formatDate(a.createdAt)}
                      </span>
                    </div>
                    {(canManage || a.uploadedById === user.id) && (
                      <ActionForm action={deleteAttachment}>
                        <input type="hidden" name="attachmentId" value={a.id} />
                        <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50" pendingText="Deleting...">
                          Delete
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canAttach && <AttachmentForm taskId={task.id} directUpload={usesBlob()} />}
          </Card>

          {/* ===== COMMENTS ===== */}
          <CommentThread target={{ taskId: task.id }} />
        </div>

        <div className="space-y-6">
          <Card>
            <dl className="space-y-3 text-sm">
              <Detail label="Project">
                <Link href={`/projects/${project.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                  {project.title}
                </Link>
              </Detail>
              <Detail label="Assignee">
                {canEdit ? (
                  <InlineAssignee taskId={task.id} assigneeId={task.assigneeId ?? ""} members={members} />
                ) : (
                  (nameOf(task.assigneeId) ?? "Unassigned")
                )}
              </Detail>
              {canEdit && (
                <Detail label="Priority">
                  <InlinePriority taskId={task.id} priority={task.priority} />
                </Detail>
              )}
              <Detail label="Created by">{nameOf(task.createdById) ?? "—"}</Detail>
              <Detail label="Milestone">{milestone?.name ?? "None"}</Detail>
              <Detail label="Start date">
                {canEdit ? (
                  <InlineStartDate taskId={task.id} startDate={toDateInput(task.startDate)} />
                ) : task.startDate ? (
                  formatDate(task.startDate)
                ) : (
                  "Not set"
                )}
              </Detail>
              <Detail label="Due date">
                {canEdit ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <InlineDueDate taskId={task.id} dueDate={toDateInput(task.dueDate)} />
                    {overdue && <span className="text-xs font-medium text-rose-600">Overdue</span>}
                  </div>
                ) : task.dueDate ? (
                  <span className={cn(overdue && "font-medium text-rose-600")}>
                    {overdue && "Overdue · "}
                    {formatDate(task.dueDate)}
                  </span>
                ) : (
                  "No due date"
                )}
              </Detail>
              <Detail label="Created">{formatDate(task.createdAt)}</Detail>
              <Detail label="Last updated">{formatDate(task.updatedAt)}</Detail>
            </dl>
          </Card>

          {canEdit && (
            <Card>
              <details>
                <summary className="cursor-pointer font-semibold text-slate-900">Edit task</summary>
                <div className="mt-4">
                  <TaskForm projectId={project.id} members={members} milestones={milestoneRows} task={task} />
                </div>
              </details>
            </Card>
          )}

          {canManage && (
            <Card className="border-rose-200">
              <ActionForm action={deleteTask}>
                <input type="hidden" name="taskId" value={task.id} />
                <ConfirmButton variant="danger" message={`Delete "${task.title}"? This can't be undone.`}>
                  Delete task
                </ConfirmButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className="mt-0.5 text-slate-900">{children}</dd>
    </div>
  );
}
