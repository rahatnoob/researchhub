import { DraftForm } from "../draft";
// =============================================================
// SEARCHES, BATCH IMPORT & STUDY POOL (/t/[slug]/reviews/[id]/searches)
// Part III (§9–11) + Part V (§20–21).
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  projects,
  reviewImportBatches,
  reviewSearches,
  reviewStudySources,
  reviewStudies,
  users,
} from "@/db/schema";
import { fullDateTime } from "@/lib/dates";
import { parsePlannedDatabases } from "@/lib/dedup";
import { DISCOVERY_METHOD_LABELS } from "@/lib/prisma";
import { loadReviewPipelineProgress } from "@/lib/review-progress-server";
import { resolveReviewFeatures } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, FilterLinks, cn, formatDate } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import { StageFooter } from "../stage-footer";
import {
  confirmSearchesComplete,
  deleteReviewSearch,
  changePool,
  editSearch,
  promoteExploratoryToFormal,
  removeStudy,
  updateStudyCategories,
} from "./actions";
import { DraftImportQueueCard, type DraftBatchItem, type SearchRunOption } from "./draft-import-queue";
import { AddFromLibraryForm, BatchImportCard, OpenAlexDiscoveryPanel, SearchLogSection } from "./searches-workbench";

export const metadata = { title: "Searches & Import" };

export default async function ReviewSearchesPage(props: PageProps<"/t/[slug]/reviews/[id]/searches">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  const searchParams = await props.searchParams;
  const poolFilter = textParam(searchParams.pool);
  const sectionParam = textParam(searchParams.section);
  const activeSection = ["all", "plan", "builder", "history", "imports"].includes(sectionParam) ? sectionParam : "all";

  const [searches, studies, importBatches, studySources, [linkedProject], [approver], [locker], pipeline] = await Promise.all([
    db
      .select({
        runNumber: reviewSearches.runNumber,
        automationRemoved: reviewSearches.automationRemoved,
        otherRemoved: reviewSearches.otherRemoved,
        sourceType: reviewSearches.sourceType,
        concepts: reviewSearches.concepts,
        platform: reviewSearches.platform,
        pressNote: reviewSearches.pressNote,
        coverageFrom: reviewSearches.coverageFrom,
        coverageTo: reviewSearches.coverageTo,
        parentSearchId: reviewSearches.parentSearchId,
        id: reviewSearches.id,
        phase: reviewSearches.phase,
        databaseName: reviewSearches.databaseName,
        queryString: reviewSearches.queryString,
        filtersNote: reviewSearches.filtersNote,
        searchedAt: reviewSearches.searchedAt,
        recordsRetrieved: reviewSearches.recordsRetrieved,
        duplicatesRemoved: reviewSearches.duplicatesRemoved,
        pilotCheckNote: reviewSearches.pilotCheckNote,
        actorName: users.name,
      })
      .from(reviewSearches)
      .leftJoin(users, eq(reviewSearches.createdById, users.id))
      .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, review.id)))
      .orderBy(asc(reviewSearches.position), desc(reviewSearches.searchedAt)),
    db
      .select({
        id: reviewStudies.id,
        referenceId: reviewStudies.referenceId,
        paperCode: reviewStudies.paperCode,
        reportGroup: reviewStudies.reportGroup,
        pool: reviewStudies.pool,
        discoveryMethod: reviewStudies.discoveryMethod,
        isReview: reviewStudies.isReview,
        isFoundational: reviewStudies.isFoundational,
        isPrimary: reviewStudies.isPrimary,
        finalDecision: reviewStudies.finalDecision,
        screeningStage: reviewStudies.screeningStage,
        title: libraryReferences.title,
        authors: libraryReferences.authors,
        year: libraryReferences.year,
        venue: libraryReferences.venue,
        doi: libraryReferences.doi,
        citationKey: libraryReferences.citationKey,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)))
      .orderBy(asc(reviewStudies.paperCode)),
    db
      .select()
      .from(reviewImportBatches)
      .where(and(eq(reviewImportBatches.tenantId, ctx.tenant.id), eq(reviewImportBatches.reviewId, review.id)))
      .orderBy(desc(reviewImportBatches.createdAt)),
    db
      .select({
        id: reviewStudySources.id,
        studyId: reviewStudySources.studyId,
        searchId: reviewStudySources.searchId,
        sourceLabel: reviewStudySources.sourceLabel,
        matchKind: reviewStudySources.matchKind,
        discoveryMethod: reviewStudySources.discoveryMethod,
      })
      .from(reviewStudySources)
      .where(and(eq(reviewStudySources.tenantId, ctx.tenant.id), eq(reviewStudySources.reviewId, review.id))),
    review.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
    loadReviewPipelineProgress(ctx.tenant.id, review.id, ctx.user.id),
  ]);

  const linkedRefIds = studies.map((s) => s.referenceId);
  const availableRefs = await db
    .select({
      id: libraryReferences.id,
      citationKey: libraryReferences.citationKey,
      title: libraryReferences.title,
      year: libraryReferences.year,
    })
    .from(libraryReferences)
    .where(
      and(
        eq(libraryReferences.tenantId, ctx.tenant.id),
        eq(libraryReferences.groupId, group.id),
        linkedRefIds.length ? notInArray(libraryReferences.id, linkedRefIds) : undefined,
      ),
    )
    .orderBy(asc(libraryReferences.citationKey));
  const formalSearches = searches.filter((s) => s.phase === "formal");
  const totalRetrieved = formalSearches.reduce((sum, s) => sum + s.recordsRetrieved, 0);
  const totalDuplicates = formalSearches.reduce((sum, s) => sum + s.duplicatesRemoved, 0);
  const formalStudiesCount = studies.filter((s) => s.pool === "formal").length;
  const exploratoryCount = studies.length - formalStudiesCount;

  const sourcesByStudy = new Map<string, typeof studySources>();
  const importedBySearch = new Map<string, number>();
  for (const src of studySources) {
    const list = sourcesByStudy.get(src.studyId) ?? [];
    list.push(src);
    sourcesByStudy.set(src.studyId, list);
    if (src.searchId) {
      importedBySearch.set(src.searchId, (importedBySearch.get(src.searchId) ?? 0) + 1);
    }
  }

  const draftBatches: DraftBatchItem[] = importBatches
    .filter((b) => b.status === "draft")
    .map((b) => ({
      id: b.id,
      searchId: b.searchId,
      format: b.format,
      fileName: b.fileName,
      pool: b.pool,
      discoveryMethod: b.discoveryMethod,
      status: b.status,
      records: b.records,
      totalCount: b.totalCount,
      releasedNewCount: b.releasedNewCount,
      releasedLinkedCount: b.releasedLinkedCount,
      releasedPromotedCount: b.releasedPromotedCount,
      createdAtIso: b.createdAt.toISOString(),
    }));
  const releasedBatches: DraftBatchItem[] = importBatches
    .filter((b) => b.status === "released")
    .slice(0, 10)
    .map((b) => ({
      id: b.id,
      searchId: b.searchId,
      format: b.format,
      fileName: b.fileName,
      pool: b.pool,
      discoveryMethod: b.discoveryMethod,
      status: b.status,
      records: b.records,
      totalCount: b.totalCount,
      releasedNewCount: b.releasedNewCount,
      releasedLinkedCount: b.releasedLinkedCount,
      releasedPromotedCount: b.releasedPromotedCount,
      createdAtIso: b.createdAt.toISOString(),
    }));

  const searchOptions: SearchRunOption[] = searches.map((s) => ({
    id: s.id,
    databaseName: s.databaseName,
    phase: s.phase,
    runNumber: s.runNumber,
    searchedDate: s.searchedAt.toISOString().slice(0, 10),
  }));

  // Build Search Plan table combining planned databases from protocol with logged formal runs.
  const plannedDbNames = parsePlannedDatabases(review.plannedDatabases);
  const planDbMap = new Map<
    string,
    {
      name: string;
      planned: boolean;
      runs: number;
      retrieved: number;
      imported: number;
      duplicates: number;
      status: "completed" | "in_progress" | "not_started";
    }
  >();
  for (const name of plannedDbNames) {
    planDbMap.set(name.toLowerCase(), {
      name,
      planned: true,
      runs: 0,
      retrieved: 0,
      imported: 0,
      duplicates: 0,
      status: "not_started",
    });
  }
  for (const s of formalSearches) {
    const key = s.databaseName.toLowerCase();
    const row = planDbMap.get(key) ?? {
      name: s.databaseName,
      planned: false,
      runs: 0,
      retrieved: 0,
      imported: 0,
      duplicates: 0,
      status: "not_started" as const,
    };
    row.runs += 1;
    row.retrieved += s.recordsRetrieved;
    row.duplicates += s.duplicatesRemoved;
    row.imported += importedBySearch.get(s.id) ?? 0;
    row.status = row.imported > 0 || (row.retrieved === 0 && row.runs > 0) ? "completed" : "in_progress";
    planDbMap.set(key, row);
  }
  const searchPlanRows = [...planDbMap.values()];
  const plannedCompletedCount = searchPlanRows.filter((r) => r.planned && r.status === "completed").length;

  const showPlan = activeSection === "all" || activeSection === "plan";
  const showBuilder = activeSection === "all" || activeSection === "builder";
  const showHistory = activeSection === "all" || activeSection === "history";
  const showImports = activeSection === "all" || activeSection === "imports";

  const query = textParam(searchParams.query).trim();
  const filteredStudies = studies.filter((s) => {
    if (
      query &&
      ![s.title, s.paperCode, s.authors, s.doi, s.venue, s.year].join(" ").toLowerCase().includes(query.toLowerCase())
    )
      return false;
    if (poolFilter === "formal") return s.pool === "formal";
    if (poolFilter === "exploratory") return s.pool === "exploratory";
    return true;
  });

  filteredStudies.sort((a, b) => a.paperCode.localeCompare(b.paperCode, "en", { numeric: true }));
  const pages = Math.max(1, Math.ceil(filteredStudies.length / 50));
  const page = Math.max(1, Math.min(pages, Math.floor(Number(searchParams.page)) || 1));
  const visibleStudies = filteredStudies.slice((page - 1) * 50, page * 50);
  const pageHref = (n: number) =>
    `?pool=${encodeURIComponent(poolFilter)}&query=${encodeURIComponent(query)}&page=${n}#study-pool`;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="searches"
      />

      <div className="space-y-6">
        {!review.protocolLockedAt && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <strong>Exploratory work only.</strong> You can collect studies now. For a formal PRISMA 2020 systematic review,
            finalize and lock your RQs and eligibility criteria on the{" "}
            <Link href={`${ctx.basePath}/reviews/${review.id}/protocol`} className="font-medium underline">
              Protocol
            </Link>{" "}
            tab before logging formal searches or promoting studies to screening.
          </div>
        )}

        {/* ---------- Sub-navigation tabs ---------- */}
        <FilterLinks
          label="Search workspace sections"
          items={[
            {
              href: `${ctx.basePath}/reviews/${review.id}/searches`,
              label: "All",
              active: activeSection === "all",
            },
            {
              href: `${ctx.basePath}/reviews/${review.id}/searches?section=plan`,
              label: `Search plan (${searchPlanRows.length})`,
              active: activeSection === "plan",
            },
            {
              href: `${ctx.basePath}/reviews/${review.id}/searches?section=builder`,
              label: "Query builder",
              active: activeSection === "builder",
            },
            {
              href: `${ctx.basePath}/reviews/${review.id}/searches?section=history`,
              label: `Search history (${searches.length})`,
              active: activeSection === "history",
            },
            {
              href: `${ctx.basePath}/reviews/${review.id}/searches?section=imports`,
              label: `Imports & drafts (${draftBatches.length})`,
              active: activeSection === "imports",
            },
          ]}
        />

        {/* ---------- Summary metrics ---------- */}
        <div className="grid gap-4 sm:grid-cols-4">
          <Card>
            <div className="text-xs font-medium text-slate-500">Formal searches</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{formalSearches.length}</div>
          </Card>
          <Card>
            <div className="text-xs font-medium text-slate-500">Records retrieved</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{totalRetrieved}</div>
          </Card>
          <Card>
            <div className="text-xs font-medium text-slate-500">Duplicates removed</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">{totalDuplicates}</div>
          </Card>
          <Card>
            <div className="text-xs font-medium text-slate-500">Studies in pool</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900">
              {formalStudiesCount}
              <span className="ml-2 text-xs font-normal text-slate-500">+{exploratoryCount} exploratory</span>
            </div>
          </Card>
        </div>

        {/* ---------- Search completion confirmation ---------- */}
        {review.protocolLockedAt && (
          <div id="search-confirmation" className="scroll-mt-4">
          <Card
            className={cn(
              "flex flex-wrap items-center justify-between gap-3",
              pipeline?.summary.stepMap.searches.status === "complete"
                ? "border-emerald-200 bg-emerald-50/40"
                : pipeline?.summary.searchesConfirmationInvalidated
                  ? "border-amber-300 bg-amber-50/60"
                  : "border-slate-200",
            )}
          >
            <div className="min-w-0 flex-1 text-xs">
              <div className="font-semibold text-slate-900">
                {pipeline?.summary.stepMap.searches.status === "complete"
                  ? "✓ Planned searches confirmed complete"
                  : pipeline?.summary.searchesConfirmationInvalidated
                    ? "⚠ Searches changed since last confirmation"
                    : "Confirm planned search completion"}
              </div>
              <p className="mt-0.5 text-slate-600">
                {pipeline?.summary.stepMap.searches.status === "complete" ? (
                  <>
                    Confirmed{pipeline.searchesConfirmedByName ? ` by ${pipeline.searchesConfirmedByName}` : ""}
                    {review.searchesConfirmedAt ? ` on ${formatDate(review.searchesConfirmedAt)}` : ""}.{" "}
                    {totalRetrieved === 0
                      ? "Legitimate 0-hit review documented across logged formal searches."
                      : pipeline.searchBalance.expectedDbScreened === 0
                        ? `${formalSearches.length} formal search run${formalSearches.length === 1 ? "" : "s"} (${totalRetrieved} retrieved, ${pipeline.searchBalance.dbRemovedPreScreening} removed pre-screening, 0 to screen).`
                        : `${formalSearches.length} formal search run${formalSearches.length === 1 ? "" : "s"} (${totalRetrieved} records retrieved).`}
                  </>
                ) : pipeline?.searchBalance && !pipeline.searchBalance.dbIdentificationBalanced ? (
                  pipeline.searchBalance.dbRecordsScreened === 0 && pipeline.searchBalance.expectedDbScreened > 0 ? (
                    <>
                      <strong>Import required:</strong> {pipeline.searchBalance.expectedDbScreened} formal database record
                      {pipeline.searchBalance.expectedDbScreened === 1 ? "" : "s"} expected for screening (
                      {pipeline.searchBalance.detail}), but 0 have been imported into the formal pool yet. Import search
                      results before confirming completion.
                    </>
                  ) : (
                    <>
                      <strong>Reconciliation required:</strong> {pipeline.searchBalance.detail}. Update search counts,
                      import remaining records, or reconcile pre-screening removals before confirming completion.
                    </>
                  )
                ) : pipeline?.searchBalance &&
                  pipeline.searchBalance.expectedDbScreened === 0 &&
                  totalRetrieved > 0 ? (
                  <>
                    All {totalRetrieved} retrieved record{totalRetrieved === 1 ? "" : "s"} were removed pre-screening (
                    {pipeline.searchBalance.dbRemovedPreScreening} removed, 0 to screen). Confirm below once all planned
                    sources are logged and draft import batches are released.
                  </>
                ) : (
                  <>
                    Because planned databases may use varying names, explicitly confirm once all planned sources are
                    searched (including legitimate 0-hit searches) and all draft import batches are released.
                  </>
                )}
              </p>
            </div>
            {canContribute && pipeline?.summary.stepMap.searches.status !== "complete" && (
              <ActionForm action={confirmSearchesComplete} success="Planned searches confirmed complete">
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <input type="hidden" name="reviewId" value={review.id} />
                <SubmitButton
                  variant={
                    formalSearches.length > 0 &&
                    draftBatches.length === 0 &&
                    (pipeline?.searchBalance.dbIdentificationBalanced ?? true)
                      ? "primary"
                      : "secondary"
                  }
                  disabled={
                    formalSearches.length === 0 ||
                    draftBatches.length > 0 ||
                    !(pipeline?.searchBalance.dbIdentificationBalanced ?? true)
                  }
                  className="px-3.5 py-2 text-xs"
                >
                  {pipeline?.summary.searchesConfirmationInvalidated
                    ? "Re-confirm all planned sources searched"
                    : "Confirm all planned sources searched"}
                </SubmitButton>
              </ActionForm>
            )}
          </Card>
          </div>
        )}

        {/* ---------- Search plan ---------- */}
        {showPlan && searchPlanRows.length > 0 && (
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">Search plan</h2>
                <p className="text-xs text-slate-500">
                  {plannedDbNames.length > 0
                    ? `${plannedCompletedCount} of ${plannedDbNames.length} planned databases searched`
                    : "Derived from logged formal search runs"}
                </p>
              </div>
              <Link
                href={`${ctx.basePath}/reviews/${review.id}/protocol`}
                className="text-xs font-medium text-indigo-700 hover:underline"
              >
                Edit planned databases →
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Database</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Runs</th>
                    <th className="py-2 pr-3 font-medium">Retrieved</th>
                    <th className="py-2 pr-3 font-medium">Source links</th>
                    <th className="py-2 font-medium">Duplicates</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {searchPlanRows.map((row) => (
                    <tr key={row.name}>
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        {row.name}
                        {!row.planned && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">
                            Extra
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 font-medium",
                            row.status === "completed" && "bg-emerald-50 text-emerald-800",
                            row.status === "in_progress" && "bg-amber-50 text-amber-800",
                            row.status === "not_started" && "bg-slate-100 text-slate-600",
                          )}
                        >
                          {row.status === "completed"
                            ? "Completed"
                            : row.status === "in_progress"
                              ? "In progress"
                              : "Not started"}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">{row.runs}</td>
                      <td className="py-2 pr-3 text-slate-700">{row.retrieved}</td>
                      <td className="py-2 pr-3 text-slate-700">{row.imported}</td>
                      <td className="py-2 text-slate-700">{row.duplicates}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* ---------- Boolean query builder + log search ---------- */}
        {canContribute && showBuilder && (
          <SearchLogSection
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            today={today}
            locked={!!review.protocolLockedAt}
            showAdvancedMeta={features.prismaChecklist || features.advancedExtraction}
            initial={Object.entries(review.frameworkData)
              .filter(([, v]) => typeof v === "string" && v.trim())
              .map(([concept, v]) => ({ concept, synonyms: String(v) }))}
          />
        )}

        {/* ---------- Search log history ---------- */}
        {showHistory && (
        <Card>
          <h2 className="font-semibold text-slate-900">Search log ({searches.length})</h2>
          {searches.length === 0 ? (
            <div className="mt-3">
              <EmptyState>No database searches logged yet.</EmptyState>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100" aria-label="Search log">
              {searches.map((s) => (
                <li key={s.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{s.databaseName}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                          Run #{s.runNumber}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            s.phase === "formal" ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-600",
                          )}
                        >
                          {s.phase}
                        </span>
                        <span className="text-xs text-slate-500">
                          {s.recordsRetrieved} retrieved · {s.duplicatesRemoved} duplicates removed
                        </span>
                      </div>
                      <pre className="mt-1.5 whitespace-pre-wrap rounded bg-slate-50 px-2 py-1 font-mono text-xs text-slate-700">
                        {s.queryString}
                      </pre>
                      <div className="text-xs text-slate-600">
                        {s.platform && <p>Interface · {s.platform}</p>}
                        {(s.coverageFrom || s.coverageTo) && (
                          <p>
                            Coverage · {s.coverageFrom || "Earliest"} – {s.coverageTo || "Latest"}
                          </p>
                        )}
                        {s.pressNote && <p>PRESS · {s.pressNote}</p>}
                        {s.parentSearchId && (
                          <p>
                            Update of{" "}
                            {searches.find((row) => row.id === s.parentSearchId)?.databaseName ?? "previous search"}
                          </p>
                        )}
                        {s.concepts.map((c, i) => (
                          <p key={i}>
                            {c.concept} · {c.synonyms.join(", ")}
                          </p>
                        ))}
                      </div>
                      {canContribute && (
                        <details className="mt-2 text-xs">
                          <summary className="cursor-pointer font-medium text-indigo-700">Edit or repeat search</summary>
                          <DraftForm name={`search:${s.id}`} action={editSearch} className="mt-2 grid gap-2 sm:grid-cols-2">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="searchId" value={s.id} />
                            <input type="hidden" name="phase" value={s.phase} />
                            <input type="hidden" name="conceptsJson" value={JSON.stringify(s.concepts)} />
                            {(
                              [
                                ["databaseName", "Database", "text"],
                                ["platform", "Platform", "text"],
                                ["automationRemoved", "Removed by automation", "number"],
                                ["otherRemoved", "Other pre-screen removals", "number"],
                                ["coverageFrom", "Coverage starts", "date"],
                                ["coverageTo", "Coverage ends", "date"],
                                ["recordsRetrieved", "Retrieved", "number"],
                                ["duplicatesRemoved", "Duplicates", "number"],
                                ["filtersNote", "Filters", "text"],
                                ["pilotCheckNote", "Pilot check", "text"],
                                ["pressNote", "PRESS peer review", "text"],
                              ] as const
                            ).map(([field, label, type]) => (
                              <label key={field}>
                                {label}
                                <input
                                  className="block w-full rounded border bg-surface p-2"
                                  name={field}
                                  type={type}
                                  min={type === "number" ? 0 : undefined}
                                  defaultValue={s[field] ?? ""}
                                />
                              </label>
                            ))}
                            <label>
                              Source type
                              <select
                                name="sourceType"
                                className="block rounded border bg-surface p-2"
                                defaultValue={s.sourceType ?? "database"}
                              >
                                <option value="database">Database</option>
                                <option value="register">Register</option>
                              </select>
                            </label>
                            <label>
                              Date searched
                              <input
                                className="block w-full rounded border bg-surface p-2"
                                name="searchedAt"
                                type="date"
                                defaultValue={s.searchedAt.toISOString().slice(0, 10)}
                              />
                            </label>
                            <label className="sm:col-span-2">
                              Query
                              <textarea
                                className="block w-full rounded border bg-surface p-2"
                                name="queryString"
                                required
                                defaultValue={s.queryString}
                              />
                            </label>
                            <button className="rounded border p-2" name="intent" value="edit">
                              Save search changes
                            </button>
                            <button className="rounded border p-2" name="intent" value="repeat">
                              Log as a new run
                            </button>
                          </DraftForm>
                        </details>
                      )}
                      {(s.filtersNote || s.pilotCheckNote) && (
                        <p className="mt-1 text-xs text-slate-500">
                          {s.filtersNote && <>Filters: {s.filtersNote}</>}
                          {s.filtersNote && s.pilotCheckNote && " · "}
                          {s.pilotCheckNote && <>Pilot: {s.pilotCheckNote}</>}
                        </p>
                      )}
                      <p className="mt-1 text-xs text-slate-400">
                        <time dateTime={s.searchedAt.toISOString()} title={fullDateTime(s.searchedAt)}>
                          {formatDate(s.searchedAt)}
                        </time>
                        {s.actorName && <> · {s.actorName}</>}
                      </p>
                    </div>
                    {canContribute && (
                      <ActionForm action={deleteReviewSearch} success="Search entry deleted">
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="searchId" value={s.id} />
                        <ConfirmButton
                          variant="ghost"
                          className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                          message={`Delete search log for ${s.databaseName}?`}
                        >
                          Delete
                        </ConfirmButton>
                      </ActionForm>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        )}

        {/* ---------- Batch Import ---------- */}
        {canContribute && showImports && (
          <BatchImportCard
            locked={!!review.protocolLockedAt}
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            searches={searchOptions}
          />
        )}

        {/* ---------- Draft Import Queue ---------- */}
        {canContribute && showImports && (
          <DraftImportQueueCard
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            protocolLocked={!!review.protocolLockedAt}
            searches={searchOptions}
            drafts={draftBatches}
            recentReleased={releasedBatches}
          />
        )}

        {/* ---------- OpenAlex Citation Snowballing (Phase 5) ---------- */}
        {canContribute && showImports && (
          <OpenAlexDiscoveryPanel
            locked={!!review.protocolLockedAt}
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            seedStudies={studies
              .filter((s): s is typeof s & { doi: string } => !!s.doi)
              .map((s) => ({ id: s.id, paperCode: s.paperCode, title: s.title, doi: s.doi }))}
          />
        )}

        {/* ---------- Pull from Group Library ---------- */}
        {canContribute && showImports && (
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-slate-900">Add from group reference library</h2>
                <p className="text-xs text-slate-500">Reuse papers already saved in {group.name}&apos;s library.</p>
              </div>
              <Link
                href={`${ctx.basePath}/groups/${group.id}/library`}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                Open group library →
              </Link>
            </div>
            <AddFromLibraryForm
              locked={!!review.protocolLockedAt}
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              availableRefs={availableRefs}
            />
          </Card>
        )}

        {/* ---------- Study Pool ---------- */}
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Study pool ({filteredStudies.length})</h2>
              <p className="text-xs text-slate-500">
                Categories can overlap (e.g. a foundational paper can also be primary research, §9).
              </p>
            </div>
            <FilterLinks
              label="Filter by pool"
              items={[
                {
                  href: `${ctx.basePath}/reviews/${review.id}/searches`,
                  label: `All (${studies.length})`,
                  active: !poolFilter,
                },
                {
                  href: `${ctx.basePath}/reviews/${review.id}/searches?pool=formal`,
                  label: `Formal (${formalStudiesCount})`,
                  active: poolFilter === "formal",
                },
                {
                  href: `${ctx.basePath}/reviews/${review.id}/searches?pool=exploratory`,
                  label: `Exploratory (${exploratoryCount})`,
                  active: poolFilter === "exploratory",
                },
              ]}
            />
          </div>

          <form id="study-pool" className="my-3 flex flex-wrap items-center gap-2 text-sm">
            <input type="hidden" name="pool" value={poolFilter} />
            <input
              type="search"
              name="query"
              aria-label="Find studies in pool"
              placeholder="Code, title, author, DOI or year"
              defaultValue={query}
              className="min-w-0 flex-1 rounded border bg-surface p-2"
            />
            <button className="rounded border p-2">Search pool</button>
            {query && (
              <Link className="underline" href={`?pool=${encodeURIComponent(poolFilter)}#study-pool`}>
                Clear search
              </Link>
            )}
            {page > 1 && <Link href={pageHref(page - 1)}>Previous page</Link>}
            {pages > 1 && (
              <span>
                Page {page} of {pages}
              </span>
            )}
            {page < pages && <Link href={pageHref(page + 1)}>Next page</Link>}
          </form>
          {access.canManage && visibleStudies.length > 0 && (
            <ActionForm id="change-pool" action={changePool} className="flex flex-wrap items-center gap-3 text-xs">
              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
              <input type="hidden" name="reviewId" value={review.id} />
              <select aria-label="Target pool" name="targetPool" className="rounded border bg-surface p-2">
                <option value="exploratory">Exploratory</option>
                <option value="formal">Formal</option>
              </select>
              <SubmitButton variant="secondary">Move selected studies</SubmitButton>
              <span>Only unscreened studies can move.</span>
            </ActionForm>
          )}
          {visibleStudies.length === 0 ? (
            <EmptyState>
              {query
                ? "No studies match this search."
                : "No studies in this pool yet. Import a batch or add from the group library."}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100" aria-label="Study pool">
              {visibleStudies.map((s) => (
                <li key={s.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {access.canManage && (
                          <input
                            form="change-pool"
                            type="checkbox"
                            name="poolStudy"
                            aria-label={`Move ${s.paperCode}`}
                            value={s.id}
                          />
                        )}
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                          {s.paperCode}
                        </code>
                        <span className="font-medium text-slate-900">{s.title}</span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            s.pool === "formal" ? "bg-indigo-50 text-indigo-700" : "bg-amber-50 text-amber-800",
                          )}
                        >
                          {s.pool}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                          {s.finalDecision.replace(/_/g, " ")}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        {[s.authors, s.venue, s.year].filter(Boolean).join(" · ") || s.citationKey}
                        {" · "}
                        {DISCOVERY_METHOD_LABELS[s.discoveryMethod]}
                        {s.doi && <> · doi:{s.doi}</>}
                      </p>
                      {(s.reportGroup || (sourcesByStudy.get(s.id)?.length ?? 0) > 0) && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                          {s.reportGroup && (
                            <span className="rounded bg-violet-50 px-1.5 py-0.5 font-medium text-violet-700">
                              Report group: {s.reportGroup}
                            </span>
                          )}
                          {(sourcesByStudy.get(s.id) ?? []).length > 0 && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                              {(sourcesByStudy.get(s.id) ?? []).length}{" "}
                              {(sourcesByStudy.get(s.id) ?? []).length === 1 ? "source" : "sources"}:{" "}
                              {(sourcesByStudy.get(s.id) ?? [])
                                .slice(0, 3)
                                .map((src) => src.sourceLabel || DISCOVERY_METHOD_LABELS[src.discoveryMethod])
                                .join(", ")}
                            </span>
                          )}
                        </div>
                      )}

                      {canContribute && (
                        <ActionForm
                          action={updateStudyCategories}
                          success="Categories updated"
                          className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-700"
                        >
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="studyId" value={s.id} />
                          <label className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              name="isPrimary"
                              defaultChecked={s.isPrimary}
                              className="size-3.5 accent-indigo-600"
                            />
                            Primary
                          </label>
                          <label className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              name="isReview"
                              defaultChecked={s.isReview}
                              className="size-3.5 accent-indigo-600"
                            />
                            Review
                          </label>
                          <label className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              name="isFoundational"
                              defaultChecked={s.isFoundational}
                              className="size-3.5 accent-indigo-600"
                            />
                            Foundational
                          </label>
                          <label>
                            Study group ID{" "}
                            <input
                              className="rounded border bg-surface p-1"
                              name="reportGroup"
                              maxLength={80}
                              defaultValue={s.reportGroup ?? ""}
                              placeholder="Shared by related reports"
                            />
                          </label>
                          <SubmitButton variant="ghost" className="px-2 py-0.5 text-xs text-indigo-600">
                            Save tags
                          </SubmitButton>
                        </ActionForm>
                      )}
                    </div>

                    {canContribute && (
                      <div className="flex flex-wrap items-center gap-2">
                        {review.protocolLockedAt && s.pool === "exploratory" && (
                          <ActionForm
                            action={promoteExploratoryToFormal}
                            success={`${s.paperCode} moved to formal pool (pending screening)`}
                          >
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="studyId" value={s.id} />
                            <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                              Promote to formal
                            </SubmitButton>
                          </ActionForm>
                        )}
                        <ActionForm action={removeStudy} success={`Removed ${s.paperCode}`}>
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="studyId" value={s.id} />
                          <ConfirmButton
                            variant="ghost"
                            className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            message={`Remove ${s.paperCode} from this review? It stays in the group library.`}
                          >
                            Remove
                          </ConfirmButton>
                        </ActionForm>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <StageFooter step="searches" />
      </div>
    </>
  );
}
