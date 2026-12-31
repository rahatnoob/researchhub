// =============================================================
// MY TASKS — every task assigned to the current user inside
// the active tenant, grouped by status.
// =============================================================

import Link from "next/link";
import { and, eq, inArray, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { projects, tasks } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { viewableTenantGroupIds } from "@/lib/projects";
import { isOverdue } from "@/lib/dates";
import { contains } from "@/lib/search";
import { textParam, withParams } from "@/lib/url";
import { SearchBox } from "@/components/search-box";
import { STATUS_LABEL, STATUS_ORDER } from "@/lib/task-rules";
import { Card, EmptyState, PageHeader, PriorityBadge, cn, formatDate, secondaryLinkClass } from "@/components/ui";

export const metadata = { title: "My tasks" };

export default async function MyTasksPage(props: PageProps<"/t/[slug]/tasks">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const searchParams = await props.searchParams;
  const showDone = searchParams.done === "1";
  const q = textParam(searchParams.q);
  const groupIds = await viewableTenantGroupIds(ctx);

  const rows = groupIds.length
    ? await db
        .select({
          id: tasks.id,
          title: tasks.title,
          status: tasks.status,
          priority: tasks.priority,
          dueDate: tasks.dueDate,
          projectId: projects.id,
          projectTitle: projects.title,
        })
        .from(tasks)
        .innerJoin(projects, eq(tasks.projectId, projects.id))
        .where(
          and(
            eq(projects.tenantId, ctx.tenant.id),
            inArray(projects.groupId, groupIds),
            eq(tasks.assigneeId, ctx.user.id),
            showDone ? undefined : ne(tasks.status, "done"),
            q ? or(contains(tasks.title, q), contains(projects.title, q)) : undefined,
          ),
        )
    : [];

  const list = rows
    .map((t) => ({ ...t, overdue: isOverdue(t.dueDate, t.status) }))
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        (a.dueDate?.getTime() ?? Infinity) - (b.dueDate?.getTime() ?? Infinity),
    );
  const overdueCount = list.filter((t) => t.overdue).length;
  const statuses = STATUS_ORDER.filter((s) => showDone || s !== "done");

  return (
    <>
      <PageHeader
        title="My tasks"
        description={
          overdueCount > 0
            ? `${overdueCount} overdue task${overdueCount === 1 ? "" : "s"} need${overdueCount === 1 ? "s" : ""} your attention.`
            : `Everything assigned to you in ${ctx.tenant.name}.`
        }
        actions={
          <Link
            href={withParams(`${ctx.basePath}/tasks`, searchParams, { done: showDone ? undefined : "1" })}
            className={secondaryLinkClass}
          >
            {showDone ? "Hide done" : "Show done"}
          </Link>
        }
      />

      <div className="mb-6">
        <SearchBox label="Search my tasks" />
      </div>

      {list.length === 0 ? (
        <EmptyState>
          {q ? `No tasks match "${q}".` : showDone ? "No tasks are assigned to you." : "No open tasks assigned to you. Nice work!"}
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {statuses.map((status) => {
            const group = list.filter((t) => t.status === status);
            return (
              <section key={status} aria-labelledby={`tasks-${status}`}>
                <h2 id={`tasks-${status}`} className="mb-2 text-sm font-semibold text-slate-700">
                  {STATUS_LABEL[status]} ({group.length})
                </h2>
                {group.length === 0 ? (
                  <p className="text-sm text-slate-400">Nothing here.</p>
                ) : (
                  <Card padding="p-0">
                    <ul className="divide-y divide-slate-100">
                      {group.map((t) => (
                        <li key={t.id} className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-3", t.overdue && "bg-rose-50/60")}>
                          <div className="min-w-0">
                            <Link href={`${ctx.basePath}/tasks/${t.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-700">
                              {t.title}
                            </Link>
                            <div className="text-xs text-slate-500">{t.projectTitle}</div>
                          </div>
                          <div className="flex items-center gap-3">
                            <PriorityBadge priority={t.priority} />
                            {t.dueDate && (
                              <span className={cn("text-xs", t.overdue ? "font-medium text-rose-600" : "text-slate-500")}>
                                {t.overdue ? "Overdue · " : "Due "}
                                {formatDate(t.dueDate)}
                              </span>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
