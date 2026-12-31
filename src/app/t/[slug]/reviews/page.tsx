import { getTenantGroupsWithPermission } from "@/lib/rbac";
import { toTenantScope } from "@/lib/tenant-core";
// =============================================================
// REVIEWS LIST — all systematic reviews viewable in this tenant.
//   admin  → all reviews in this tenant
//   others → reviews in groups they lead or belong to in this tenant
// =============================================================

import Link from "next/link";
import { and, count, inArray } from "drizzle-orm";
import { db } from "@/db";
import { REVIEW_PHASES, reviewChecklists, reviewQuestions } from "@/db/schema";
import { hasTenantPermission, requireTenantAccess } from "@/lib/tenant";
import { listViewableTenantReviews, reviewableTenantGroups } from "@/lib/reviews";
import { textParam, withParams } from "@/lib/url";
import { SearchBox } from "@/components/search-box";
import {
  Card,
  EmptyState,
  FilterLinks,
  PageHeader,
  ProgressBar,
  ReviewPhaseBadge,
  formatDate,
  primaryLinkClass,
} from "@/components/ui";

export const metadata = { title: "Reviews" };

const STAGE_FILTERS = [
  { value: "", label: "All" },
  { value: "exploratory", label: "Exploratory" },
  { value: "protocol", label: "Protocol" },
  { value: "formal", label: "Formal review" },
  { value: "completed", label: "Completed" },
] as const;

type PhaseGroup = "exploratory" | "protocol" | "formal" | "completed";

export default async function ReviewsPage(props: PageProps<"/t/[slug]/reviews">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const searchParams = await props.searchParams;
  const stage = STAGE_FILTERS.find((f) => f.value && f.value === searchParams.stage)?.value as PhaseGroup | undefined;
  const q = textParam(searchParams.q);
  const researchAreas = ctx.tenant.researchAreas;
  const area = researchAreas.find((a) => a === searchParams.area);

  const archived = searchParams.archived === "yes";
  const groupId = textParam(searchParams.group);
  const sort = textParam(searchParams.sort);
  const [list, groups, visibleGroups] = await Promise.all([
    listViewableTenantReviews(ctx, { phaseGroup: stage, area, archived, groupId: groupId || undefined, q: q || undefined }),
    reviewableTenantGroups(ctx),
    getTenantGroupsWithPermission(toTenantScope(ctx), "view_group"),
  ]);

  if (sort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
  if (sort === "created") list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const ids = list.map((r) => r.id);
  const [rqCounts, checklistCounts] = await Promise.all([
    ids.length
      ? db
          .select({ reviewId: reviewQuestions.reviewId, n: count() })
          .from(reviewQuestions)
          .where(inArray(reviewQuestions.reviewId, ids))
          .groupBy(reviewQuestions.reviewId)
      : Promise.resolve([]),
    ids.length
      ? db
          .select({ reviewId: reviewChecklists.reviewId, done: reviewChecklists.done, n: count() })
          .from(reviewChecklists)
          .where(
            and(inArray(reviewChecklists.reviewId, ids), inArray(reviewChecklists.kind, ["preliminary", "topic_selection"])),
          )
          .groupBy(reviewChecklists.reviewId, reviewChecklists.done)
      : Promise.resolve([]),
  ]);

  const rqsOf = new Map(rqCounts.map((r) => [r.reviewId, r.n]));
  const checklistOf = (reviewId: string) => {
    const rows = checklistCounts.filter((r) => r.reviewId === reviewId);
    return {
      total: rows.reduce((sum, r) => sum + r.n, 0),
      done: rows.find((r) => r.done)?.n ?? 0,
    };
  };

  return (
    <>
      <PageHeader
        title="Systematic reviews"
        description={
          hasTenantPermission(ctx, "view_all_groups")
            ? `All systematic literature reviews in ${ctx.tenant.name}.`
            : "Literature reviews in the research groups you belong to."
        }
        actions={
          groups.length > 0 && (
            <Link href={`${ctx.basePath}/reviews/new`} className={primaryLinkClass}>
              New review
            </Link>
          )
        }
      />

      <div className="mb-6 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <FilterLinks
            label="Filter by stage"
            items={STAGE_FILTERS.map((f) => ({
              href: withParams(`${ctx.basePath}/reviews`, searchParams, { stage: f.value || undefined }),
              label: f.label,
              active: (stage ?? "") === f.value,
            }))}
          />
          <SearchBox label="Search reviews" placeholder="Title or topic" />
        </div>
        {researchAreas.length > 0 && (
          <FilterLinks
            label="Filter by research area"
            items={[undefined, ...researchAreas].map((a) => ({
              href: withParams(`${ctx.basePath}/reviews`, searchParams, { area: a }),
              label: a ?? "All areas",
              active: area === a,
            }))}
          />
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterLinks
            label="Review visibility"
            items={[
              {
                label: "Active reviews",
                active: !archived,
                href: withParams(ctx.basePath + "/reviews", searchParams, { archived: undefined }),
              },
              {
                label: "Archived reviews",
                active: archived,
                href: withParams(ctx.basePath + "/reviews", searchParams, { archived: "yes" }),
              },
            ]}
          />
          <form className="flex flex-wrap items-center gap-2 text-sm" action={ctx.basePath + "/reviews"}>
            {Object.entries({ q, stage, area, archived: archived ? "yes" : undefined }).map(([name, value]) =>
              value ? <input key={name} type="hidden" name={name} value={value} /> : null,
            )}
            <select
              name="group"
              aria-label="Filter by research group"
              defaultValue={groupId}
              className="max-w-full rounded border border-slate-300 bg-surface p-2"
            >
              <option value="">All groups</option>
              {visibleGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <select
              name="sort"
              aria-label="Sort reviews"
              defaultValue={sort}
              className="rounded border border-slate-300 bg-surface p-2"
            >
              <option value="">Recently updated</option>
              <option value="created">Newest first</option>
              <option value="title">Title A–Z</option>
            </select>
            <button className="rounded bg-indigo-600 px-3 py-2 font-medium text-white">Apply</button>
          </form>
        </div>
        {(q || stage || area || archived || sort || groupId) && (
          <a href={`${ctx.basePath}/reviews`} className="inline-block text-sm font-medium text-indigo-700 underline">
            Clear search and filters
          </a>
        )}
      </div>

      {list.length === 0 ? (
        <EmptyState>
          {q
            ? `No reviews match "${q}".`
            : stage || area || groupId
              ? "No reviews match these filters."
              : archived
                ? "There are no archived reviews."
                : groups.length > 0
                  ? "No systematic reviews yet. Start one with “New review” to separate exploratory investigation from formal protocol."
                  : "No reviews are available. Ask your group manager for review access."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((r) => {
            const checklist = checklistOf(r.id);
            const rqs = rqsOf.get(r.id) ?? 0;
            return (
              <Link
                key={r.id}
                href={`${ctx.basePath}/reviews/${r.id}`}
                className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              >
                <Card className="h-full transition-colors hover:border-indigo-300">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-semibold text-slate-900">{r.title}</h2>
                    <ReviewPhaseBadge phase={r.phase} />
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-600">{r.topic}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-600">{r.groupName}</span>
                    {r.researchArea && (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                        {r.researchArea}
                      </span>
                    )}
                    {r.topicApprovedAt && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
                        Topic approved
                      </span>
                    )}
                    {r.protocolLockedAt && (
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
                        Protocol locked
                      </span>
                    )}
                  </div>
                  <div className="mt-4">
                    <ProgressBar
                      done={r.protocolLockedAt ? REVIEW_PHASES.indexOf(r.phase) : checklist.done}
                      total={r.protocolLockedAt ? REVIEW_PHASES.length - 1 : checklist.total}
                      label={r.protocolLockedAt ? "Review phase progress" : `${r.title} checklist progress`}
                    />
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {rqs} RQ{rqs === 1 ? "" : "s"} · {r.frameworkType.toUpperCase()} · Updated {formatDate(r.updatedAt)}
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
