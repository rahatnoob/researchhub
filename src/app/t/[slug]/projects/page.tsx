// =============================================================
// PROJECTS — every project the user can view in this tenant, as cards.
//   admin  → all projects in this tenant
//   others → projects in groups they lead or belong to in this tenant
// Filters work through the URL, e.g. /t/default/projects?status=active&area=NLP&q=iot
// =============================================================

import Link from "next/link";
import { and, count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { PROJECT_STATUSES, projectMembers, projects, researchGroups, tasks } from "@/db/schema";
import { hasTenantPermission, requireTenantAccess } from "@/lib/tenant";
import { managedTenantGroups, viewableTenantGroupIds } from "@/lib/projects";
import {
  Card,
  EmptyState,
  PageHeader,
  ProgressBar,
  ProjectStatusBadge,
  FilterLinks,
  formatDate,
  primaryLinkClass,
} from "@/components/ui";
import { SearchBox } from "@/components/search-box";
import { contains } from "@/lib/search";
import { textParam, withParams } from "@/lib/url";

export const metadata = { title: "Projects" };

const FILTERS = [
  { value: "", label: "All" },
  { value: "planning", label: "Planning" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
  { value: "completed", label: "Completed" },
];

type Status = (typeof PROJECT_STATUSES)[number];

export default async function ProjectsPage(props: PageProps<"/t/[slug]/projects">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const searchParams = await props.searchParams;
  const status = PROJECT_STATUSES.find((s) => s === searchParams.status) as Status | undefined;
  const q = textParam(searchParams.q);
  const researchAreas = ctx.tenant.researchAreas;
  const area = researchAreas.find((a) => a === searchParams.area);

  const groupIds = await viewableTenantGroupIds(ctx);
  const list = groupIds.length
    ? await db
        .select({
          id: projects.id,
          title: projects.title,
          status: projects.status,
          endDate: projects.endDate,
          groupName: researchGroups.name,
        })
        .from(projects)
        .innerJoin(researchGroups, eq(projects.groupId, researchGroups.id))
        .where(
          and(
            eq(projects.tenantId, ctx.tenant.id),
            inArray(projects.groupId, groupIds),
            status ? eq(projects.status, status) : undefined,
            area ? eq(projects.researchArea, area) : undefined,
            q ? contains(projects.title, q) : undefined,
          ),
        )
        .orderBy(projects.title)
    : [];

  const ids = list.map((p) => p.id);
  const [memberCounts, taskCounts, canCreate] = await Promise.all([
    ids.length
      ? db
          .select({ projectId: projectMembers.projectId, n: count() })
          .from(projectMembers)
          .where(inArray(projectMembers.projectId, ids))
          .groupBy(projectMembers.projectId)
      : Promise.resolve([]),
    ids.length
      ? db
          .select({ projectId: tasks.projectId, status: tasks.status, n: count() })
          .from(tasks)
          .where(inArray(tasks.projectId, ids))
          .groupBy(tasks.projectId, tasks.status)
      : Promise.resolve([]),
    managedTenantGroups(ctx).then((g) => g.length > 0),
  ]);
  const membersOf = new Map(memberCounts.map((r) => [r.projectId, r.n]));
  const progressOf = (projectId: string) => {
    const rows = taskCounts.filter((r) => r.projectId === projectId);
    return {
      total: rows.reduce((sum, r) => sum + r.n, 0),
      done: rows.find((r) => r.status === "done")?.n ?? 0,
    };
  };

  return (
    <>
      <PageHeader
        title="Projects"
        description={
          hasTenantPermission(ctx, "view_all_groups")
            ? `All projects in ${ctx.tenant.name}.`
            : "Projects in the groups you belong to."
        }
        actions={
          canCreate && (
            <Link href={`${ctx.basePath}/projects/new`} className={primaryLinkClass}>
              New project
            </Link>
          )
        }
      />

      <div className="mb-6 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <FilterLinks
            label="Filter by status"
            items={FILTERS.map((f) => ({
              href: withParams(`${ctx.basePath}/projects`, searchParams, { status: f.value || undefined }),
              label: f.label,
              active: (status ?? "") === f.value,
            }))}
          />
          <SearchBox label="Search projects" />
        </div>
        {researchAreas.length > 0 && (
          <FilterLinks
            label="Filter by research area"
            items={[undefined, ...researchAreas].map((a) => ({
              href: withParams(`${ctx.basePath}/projects`, searchParams, { area: a }),
              label: a ?? "All areas",
              active: area === a,
            }))}
          />
        )}
      </div>

      {list.length === 0 ? (
        <EmptyState>
          {q
            ? `No projects match "${q}".`
            : status && !area
              ? "No projects with this status."
              : status || area
                ? "No projects match these filters."
                : "No projects yet. When your supervisor creates one for your group, it will appear here."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((p) => {
            const progress = progressOf(p.id);
            const members = membersOf.get(p.id) ?? 0;
            return (
              <Link
                key={p.id}
                href={`${ctx.basePath}/projects/${p.id}`}
                className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                <Card className="h-full transition-colors hover:border-indigo-300">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-semibold text-slate-900">{p.title}</h2>
                    <ProjectStatusBadge status={p.status} />
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{p.groupName}</p>
                  <div className="mt-4">
                    <ProgressBar done={progress.done} total={progress.total} label={`${p.title} progress`} />
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {members} member{members === 1 ? "" : "s"}
                    {p.endDate && ` · Ends ${formatDate(p.endDate)}`}
                  </p>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
