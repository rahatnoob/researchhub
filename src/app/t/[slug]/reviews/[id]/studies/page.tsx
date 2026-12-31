import { storagePolicyContext } from "@/lib/drive-policy";
// =============================================================
// 3-SHEET PAPER TRACKER & PROGRESSIVE 4-PASS READING
// (/t/[slug]/reviews/[id]/studies)
// Implements Guide Part IV (§12–§17, §24):
//   • Sheet 1: Paper Inventory (+ citation-chasing lineage, inline status/pass)
//   • Sheet 2: Technical Data Extraction (+ inline cell popover, NR/NA, Starter mode)
//   • Sheet 3: Research Gap Analysis (+ inline gap notes & relevance)
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  projects,
  reviewDirectionStudies,
  reviewDirections,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindingSources,
  reviewObservations,
  reviewOutcomes,
  reviewQuestions,
  reviewStudies,
  studyPdfHistory,
  users,
} from "@/db/schema";
import { DISCOVERY_METHOD_LABELS, READING_STATUS_LABELS, RELEVANCE_LABELS } from "@/lib/extraction-templates";
import {
  redactBlindedDualObservations,
  summarizeStudyExtractionVerification,
} from "@/lib/extraction-verification";
import { resolveReviewFeatures } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { comparePaperCodes } from "@/lib/slr-ux";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { CommentThread } from "@/components/comments/comment-thread";
import { removeStudy } from "../searches/actions";
import { Measurements } from "../synthesis/evidence";
import { ConfirmButton } from "@/components/confirm-button";
import { Button, Card, EmptyState, FilterLinks, ProgressBar, cn } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import { StageFooter } from "../stage-footer";
import { deleteExtractionField, updateExtractionField } from "./actions";
import { DualIndependentPanel, PilotCalibrationBar, SecondReviewerPanel } from "./extraction-verification";
import { InlineExtractionCell, InlineGapNoteCell, InlineStudySelect } from "./inline-sheet-editors";
import {
  AddExtractionFieldForm,
  ExtractionTemplateForm,
  SchemaManagerDetails,
  StudyFourPassReader,
} from "./studies-workbench";

export const metadata = { title: "Studies & Extraction" };

const RELEVANCE_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };

export default async function ReviewStudiesPage(props: PageProps<"/t/[slug]/reviews/[id]/studies">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  const sp = await props.searchParams;
  const sheetParam = textParam(sp.sheet);
  const allowedSheets = features.landscapeGaps ? ["inventory", "extraction", "gaps"] : ["inventory", "extraction"];
  const activeSheet = allowedSheets.includes(sheetParam) ? sheetParam : "inventory";
  const poolParam = textParam(sp.pool);
  const activePool = ["all", "included", "formal", "exploratory"].includes(poolParam) ? poolParam : "all";
  const modeParam = textParam(sp.mode);
  const isStarterMode = features.advancedExtraction && modeParam === "starter";
  const selectedStudyId = textParam(sp.study);
  const queryParam = textParam(sp.q).trim();
  const readingParam = textParam(sp.reading);
  const relevanceParam = textParam(sp.relevance);
  const directionParam = textParam(sp.direction);
  const sortParam = textParam(sp.sort);
  const activeSort = ["code", "year_desc", "year_asc", "pass_desc", "relevance"].includes(sortParam) ? sortParam : "code";

  const [
    rawStudies,
    fields,
    values,
    observations,
    outcomes,
    findingSourceLinks,
    rqs,
    directions,
    directionLinks,
    [linkedProject],
    [approver],
    [locker],
  ] = await Promise.all([
    db
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        discoveryMethod: reviewStudies.discoveryMethod,
        studyDesign: reviewStudies.studyDesign,
        seededFromStudyId: reviewStudies.seededFromStudyId,
        isReview: reviewStudies.isReview,
        isFoundational: reviewStudies.isFoundational,
        isPrimary: reviewStudies.isPrimary,
        abstract: reviewStudies.abstract,
        readingStatus: reviewStudies.readingStatus,
        finalDecision: reviewStudies.finalDecision,
        passCompleted: reviewStudies.passCompleted,
        relevance: reviewStudies.relevance,
        relevanceReason: reviewStudies.relevanceReason,
        authorsLimitations: reviewStudies.authorsLimitations,
        futureWork: reviewStudies.futureWork,
        criticalObservation: reviewStudies.criticalObservation,
        debateEvidence: reviewStudies.debateEvidence,
        potentialGap: reviewStudies.potentialGap,
        supportingPapersNote: reviewStudies.supportingPapersNote,
        rqIds: reviewStudies.rqIds,
        pdfFileName: reviewStudies.pdfFileName,
        pdfUploadedById: reviewStudies.pdfUploadedById,
        referenceId: reviewStudies.referenceId,
        title: libraryReferences.title,
        citationKey: libraryReferences.citationKey,
        authors: libraryReferences.authors,
        year: libraryReferences.year,
        venue: libraryReferences.venue,
        doi: libraryReferences.doi,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)))
      .orderBy(asc(reviewStudies.paperCode)),
    db
      .select()
      .from(reviewExtractionFields)
      .where(and(eq(reviewExtractionFields.tenantId, ctx.tenant.id), eq(reviewExtractionFields.reviewId, review.id)))
      .orderBy(asc(reviewExtractionFields.position)),
    db
      .select()
      .from(reviewExtractionValues)
      .where(and(eq(reviewExtractionValues.tenantId, ctx.tenant.id), eq(reviewExtractionValues.reviewId, review.id))),
    db.select().from(reviewObservations).where(eq(reviewObservations.reviewId, review.id)),
    db
      .select({
        id: reviewOutcomes.id,
        studyId: reviewOutcomes.studyId,
        replacesExtractionValueId: reviewOutcomes.replacesExtractionValueId,
      })
      .from(reviewOutcomes)
      .where(eq(reviewOutcomes.reviewId, review.id)),
    db
      .select({ extractionValueId: reviewFindingSources.extractionValueId })
      .from(reviewFindingSources)
      .where(and(eq(reviewFindingSources.tenantId, ctx.tenant.id), eq(reviewFindingSources.reviewId, review.id))),
    db.select().from(reviewQuestions).where(eq(reviewQuestions.reviewId, review.id)).orderBy(asc(reviewQuestions.position)),
    db
      .select({ id: reviewDirections.id, title: reviewDirections.title, status: reviewDirections.status })
      .from(reviewDirections)
      .where(and(eq(reviewDirections.tenantId, ctx.tenant.id), eq(reviewDirections.reviewId, review.id)))
      .orderBy(asc(reviewDirections.position)),
    db
      .select({
        directionId: reviewDirectionStudies.directionId,
        studyId: reviewDirectionStudies.studyId,
        relevance: reviewDirectionStudies.relevance,
      })
      .from(reviewDirectionStudies)
      .where(and(eq(reviewDirectionStudies.tenantId, ctx.tenant.id), eq(reviewDirectionStudies.reviewId, review.id))),
    review.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
  ]);

  const citedValueIds = [...new Set(findingSourceLinks.map((l) => l.extractionValueId).filter((v): v is string => Boolean(v)))];
  const pilotValuesAll = values.filter((v) => v.isPilot && v.status !== "empty");
  const pilotObsAll = observations.filter((o) => o.isPilot);
  const pilotTotalCount = pilotValuesAll.length + pilotObsAll.length;
  const pilotStudyCount = new Set([
    ...pilotValuesAll.map((v) => v.studyId),
    ...pilotObsAll.map((o) => o.studyId),
  ]).size;
  const fieldLabelById = new Map(fields.map((f) => [f.id, f.label]));
  const involvedUserIds = [
    ...new Set([
      ...values.flatMap((v) => [v.updatedById, v.verifiedById]),
      ...observations.map((o) => o.reviewerId),
    ].filter((uid): uid is string => Boolean(uid))),
  ];
  const involvedUsers = involvedUserIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users)
    : [];
  const userNamesById: Record<string, string> = Object.fromEntries(
    involvedUsers.filter((u) => involvedUserIds.includes(u.id)).map((u) => [u.id, u.name]),
  );

  // Natural paperCode ordering (P2 before P10)
  const studies = [...rawStudies].sort((a, b) => comparePaperCodes(a.paperCode, b.paperCode));
  const codeById = new Map(studies.map((s) => [s.id, s.paperCode]));
  const valueMap = new Map(values.map((v) => [`${v.studyId}:${v.fieldId}`, v]));
  const rqById = new Map(rqs.map((q) => [q.id, q.code]));
  const dirById = new Map(directions.map((d) => [d.id, d]));
  const dirLinksByStudy = new Map<string, { directionId: string; relevance: string | null }[]>();
  for (const dl of directionLinks) {
    const arr = dirLinksByStudy.get(dl.studyId) ?? [];
    arr.push({ directionId: dl.directionId, relevance: dl.relevance });
    dirLinksByStudy.set(dl.studyId, arr);
  }

  const qLower = queryParam.toLowerCase();
  const filteredStudies = studies
    .filter((s) => {
      if (activePool === "included" && !(s.pool === "formal" && s.finalDecision === "included")) return false;
      if (activePool === "formal" && s.pool !== "formal") return false;
      if (activePool === "exploratory" && s.pool !== "exploratory") return false;
      if (directionParam && !(dirLinksByStudy.get(s.id) ?? []).some((l) => l.directionId === directionParam)) return false;
      if (readingParam && s.readingStatus !== readingParam) return false;
      if (relevanceParam === "unrated" && s.relevance !== null) return false;
      if (relevanceParam && relevanceParam !== "unrated" && s.relevance !== relevanceParam) return false;
      if (qLower) {
        const hay = `${s.paperCode} ${s.title} ${s.authors ?? ""} ${s.venue ?? ""} ${s.doi ?? ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (activeSort === "year_desc") return (b.year ?? -1) - (a.year ?? -1) || comparePaperCodes(a.paperCode, b.paperCode);
      if (activeSort === "year_asc")
        return (a.year ?? 9999) - (b.year ?? 9999) || comparePaperCodes(a.paperCode, b.paperCode);
      if (activeSort === "pass_desc")
        return b.passCompleted - a.passCompleted || comparePaperCodes(a.paperCode, b.paperCode);
      if (activeSort === "relevance") {
        return (
          (RELEVANCE_RANK[b.relevance ?? ""] ?? 0) - (RELEVANCE_RANK[a.relevance ?? ""] ?? 0) ||
          comparePaperCodes(a.paperCode, b.paperCode)
        );
      }
      return comparePaperCodes(a.paperCode, b.paperCode);
    });

  const pageCount = Math.max(1, Math.ceil(filteredStudies.length / 50));
  const page = Math.max(1, Math.min(pageCount, Number.parseInt(textParam(sp.page), 10) || 1));
  const pageStudies = filteredStudies.slice((page - 1) * 50, page * 50);
  const visibleFields = isStarterMode ? fields.filter((f) => f.isStarter) : fields;
  const selectedStudy = selectedStudyId ? (studies.find((s) => s.id === selectedStudyId) ?? null) : null;
  const selectedStudyHasOutcomes = selectedStudy ? outcomes.some((o) => o.studyId === selectedStudy.id) : false;
  const selectedStudySupersededLabels = selectedStudy
    ? [
        ...new Set(
          values
            .filter((v) => v.studyId === selectedStudy.id && Boolean(v.supersededAt))
            .map((v) => fieldLabelById.get(v.fieldId))
            .filter((lbl): lbl is string => Boolean(lbl)),
        ),
      ]
    : [];
  const selectedStudyHasSuperseded = selectedStudySupersededLabels.length > 0;
  const selectedPdfVersions = selectedStudy
    ? (
        await db
          .select({ id: studyPdfHistory.id, name: studyPdfHistory.name, createdAt: studyPdfHistory.createdAt })
          .from(studyPdfHistory)
          .where(eq(studyPdfHistory.studyId, selectedStudy.id))
          .orderBy(asc(studyPdfHistory.createdAt))
      ).map((pv) => ({ id: pv.id, name: pv.name, createdAt: pv.createdAt.toISOString() }))
    : [];

  const baseStudiesUrl = `${ctx.basePath}/reviews/${review.id}/studies`;
  const buildHref = (overrides: {
    sheet?: string;
    pool?: string;
    mode?: string;
    study?: string | null;
    q?: string;
    reading?: string;
    relevance?: string;
    direction?: string;
    sort?: string;
  }) => {
    const q = new URLSearchParams();
    q.set("sheet", overrides.sheet ?? activeSheet);
    if ((overrides.pool ?? activePool) !== "all") q.set("pool", overrides.pool ?? activePool);
    if ((overrides.mode ?? (isStarterMode ? "starter" : "full")) === "starter") q.set("mode", "starter");
    const st = overrides.study === undefined ? selectedStudyId : (overrides.study ?? "");
    if (st) q.set("study", st);
    const searchVal = overrides.q !== undefined ? overrides.q : queryParam;
    if (searchVal) q.set("q", searchVal);
    const readVal = overrides.reading !== undefined ? overrides.reading : readingParam;
    if (readVal) q.set("reading", readVal);
    const relVal = overrides.relevance !== undefined ? overrides.relevance : relevanceParam;
    if (relVal) q.set("relevance", relVal);
    const dirVal = overrides.direction !== undefined ? overrides.direction : directionParam;
    if (dirVal) q.set("direction", dirVal);
    const sortVal = overrides.sort !== undefined ? overrides.sort : activeSort;
    if (sortVal && sortVal !== "code") q.set("sort", sortVal);
    return `${baseStudiesUrl}?${q.toString()}`;
  };

  // Prev / Next navigation within the currently filtered study order (falling back to all studies)
  const navList = filteredStudies.some((s) => s.id === selectedStudyId) ? filteredStudies : studies;
  const selectedIdx = selectedStudy ? navList.findIndex((s) => s.id === selectedStudy.id) : -1;
  const prevStudyRow = selectedIdx > 0 ? navList[selectedIdx - 1] : null;
  const nextStudyRow = selectedIdx >= 0 && selectedIdx < navList.length - 1 ? navList[selectedIdx + 1] : null;

  // Extraction completion progress across currently visible studies & fields
  const totalCells = filteredStudies.length * visibleFields.length;
  let filledCells = 0;
  if (totalCells > 0) {
    for (const s of filteredStudies) {
      for (const f of visibleFields) {
        const cell = valueMap.get(`${s.id}:${f.id}`);
        if (cell && cell.status !== "empty") filledCells += 1;
      }
    }
  }

  const csvFormat = activeSheet === "extraction" ? "csv-extraction" : activeSheet === "gaps" ? "csv-gaps" : "csv-inventory";
  const csvHref = `/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=${csvFormat}&pool=${activePool}${activeSheet === "extraction" && isStarterMode ? "&starter=1" : ""}`;

  const readingOptions = Object.entries(READING_STATUS_LABELS).map(([value, label]) => ({ value, label }));
  const passOptions = [0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n}/4` }));
  const relevanceOptions = [
    { value: "", label: "Unrated" },
    ...Object.entries(RELEVANCE_LABELS).map(([value, label]) => ({ value, label })),
  ];
  const hasActiveFilters = Boolean(queryParam || readingParam || relevanceParam || directionParam || activeSort !== "code");

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="studies"
      />

      <div className="space-y-5">
        {/* Toolbar: Sheet selector (keeps ?study= open when switching!), CSV export */}
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <FilterLinks
            label="Tracker sheets"
            items={[
              {
                href: buildHref({ sheet: "inventory" }),
                label: `${features.landscapeGaps ? "Sheet 1: " : ""}Paper Inventory (${filteredStudies.length})`,
                active: activeSheet === "inventory",
              },
              {
                href: buildHref({ sheet: "extraction" }),
                label: `${features.landscapeGaps ? "Sheet 2: " : ""}Technical Extraction`,
                active: activeSheet === "extraction",
              },
              ...(features.landscapeGaps
                ? [
                    {
                      href: buildHref({ sheet: "gaps" }),
                      label: `Sheet 3: Research Gap Analysis`,
                      active: activeSheet === "gaps",
                    },
                  ]
                : []),
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={csvHref}
              download
              className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Export CSV
            </a>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <FilterLinks
            label="Pool filter"
            items={[
              { href: buildHref({ pool: "all" }), label: `All (${studies.length})`, active: activePool === "all" },
              {
                href: buildHref({ pool: "included" }),
                label: `Included (${studies.filter((s) => s.pool === "formal" && s.finalDecision === "included").length})`,
                active: activePool === "included",
              },
              {
                href: buildHref({ pool: "formal" }),
                label: `Formal (${studies.filter((s) => s.pool === "formal").length})`,
                active: activePool === "formal",
              },
              {
                href: buildHref({ pool: "exploratory" }),
                label: `Exploratory (${studies.filter((s) => s.pool === "exploratory").length})`,
                active: activePool === "exploratory",
              },
            ]}
          />
          {activeSheet === "extraction" && features.advancedExtraction && (
            <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-surface p-0.5 text-xs">
              <Link
                href={buildHref({ mode: "full" })}
                className={cn(
                  "rounded px-2.5 py-1 font-medium",
                  !isStarterMode ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:text-slate-900",
                )}
              >
                Full schema ({fields.length})
              </Link>
              <Link
                href={buildHref({ mode: "starter" })}
                className={cn(
                  "rounded px-2.5 py-1 font-medium",
                  isStarterMode ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:text-slate-900",
                )}
              >
                Starter mode ({fields.filter((f) => f.isStarter).length})
              </Link>
            </div>
          )}
        </div>

        {/* Search, Filter & Sort Bar */}
        {studies.length > 0 && (
          <form
            method="get"
            action={baseStudiesUrl}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-surface p-3 text-xs print:hidden"
          >
            <input type="hidden" name="sheet" value={activeSheet} />
            {activePool !== "all" && <input type="hidden" name="pool" value={activePool} />}
            {isStarterMode && <input type="hidden" name="mode" value="starter" />}
            {selectedStudyId && <input type="hidden" name="study" value={selectedStudyId} />}
            <input
              type="search"
              name="q"
              defaultValue={queryParam}
              placeholder="Search paper ID, title, author, venue, DOI…"
              aria-label="Search studies"
              className="min-w-48 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
            <select
              name="reading"
              defaultValue={readingParam}
              aria-label="Filter by reading status"
              className="rounded-md border border-slate-300 bg-surface px-2 py-1.5 text-xs text-slate-700"
            >
              <option value="">All reading statuses</option>
              {readingOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <select
              name="relevance"
              defaultValue={relevanceParam}
              aria-label="Filter by relevance"
              className="rounded-md border border-slate-300 bg-surface px-2 py-1.5 text-xs text-slate-700"
            >
              <option value="">All relevance</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="unrated">Unrated</option>
            </select>
            {directions.length > 0 && (
              <select
                name="direction"
                defaultValue={directionParam}
                aria-label="Filter by direction"
                className="rounded-md border border-slate-300 bg-surface px-2 py-1.5 text-xs text-slate-700"
              >
                <option value="">All directions</option>
                {directions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            )}
            <select
              name="sort"
              defaultValue={activeSort}
              aria-label="Sort studies"
              className="rounded-md border border-slate-300 bg-surface px-2 py-1.5 text-xs text-slate-700"
            >
              <option value="code">Sort: Paper ID</option>
              <option value="year_desc">Sort: Year (newest)</option>
              <option value="year_asc">Sort: Year (oldest)</option>
              <option value="pass_desc">Sort: Pass progress</option>
              <option value="relevance">Sort: Relevance</option>
            </select>
            <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">
              Apply
            </Button>
            {hasActiveFilters && (
              <Link
                href={buildHref({ q: "", reading: "", relevance: "", direction: "", sort: "code" })}
                className="text-xs text-slate-500 underline hover:text-slate-900"
              >
                Reset
              </Link>
            )}
          </form>
        )}

        {/* Extraction Completion Progress Bar & Pilot Calibration */}
        {(activeSheet === "extraction" || Boolean(selectedStudy)) && (
          <div className="space-y-2.5">
            {activeSheet === "extraction" && totalCells > 0 && (
              <Card className="p-3.5">
                <ProgressBar
                  done={filledCells}
                  total={totalCells}
                  label={`Extraction completion (${filledCells}/${totalCells} cells filled across ${filteredStudies.length} studies — verification mode: ${review.extractionVerificationMode.replace(/_/g, " ")})`}
                />
              </Card>
            )}
            <PilotCalibrationBar
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              pilotValueCount={pilotTotalCount}
              pilotObservationCount={pilotObsAll.length}
              pilotStudyCount={pilotStudyCount}
              canContribute={canContribute}
            />
          </div>
        )}

        {pageCount > 1 && (
          <nav aria-label="Study pages" className="flex gap-4 text-sm">
            {page > 1 && <Link href={buildHref({}) + "&page=" + (page - 1)}>Previous page</Link>}Page {page} of {pageCount}
            {page < pageCount && <Link href={buildHref({}) + "&page=" + (page + 1)}>Next page</Link>}
          </nav>
        )}
        {/* Progressive 4-Pass Reading & Extraction Drawer (inline when ?study= selected) */}
        {selectedStudy && (
          <div className="space-y-4">
            <Link className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white" href={`${ctx.basePath}/library/${selectedStudy.referenceId}?study=${selectedStudy.id}`}>Open research reader</Link>
            <StudyFourPassReader
              key={selectedStudy.id}
              driveUpload={!!(await storagePolicyContext(ctx.tenant.id, review.groupId, ctx.user.id)).workspace}
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              currentUserId={ctx.user.id}
              canManage={canManage}
              canContribute={canContribute}
              closeHref={buildHref({ study: null })}
              prevStudy={
                prevStudyRow
                  ? { id: prevStudyRow.id, paperCode: prevStudyRow.paperCode, href: buildHref({ study: prevStudyRow.id }) }
                  : null
              }
              nextStudy={
                nextStudyRow
                  ? { id: nextStudyRow.id, paperCode: nextStudyRow.paperCode, href: buildHref({ study: nextStudyRow.id }) }
                  : null
              }
              initialStarterOnly={isStarterMode}
              advancedExtraction={features.advancedExtraction}
              extractionTemplate={review.extractionTemplate}
              extractionVerificationMode={review.extractionVerificationMode}
              pdfVersions={selectedPdfVersions}
              citedValueIds={citedValueIds}
              study={selectedStudy}
              otherStudies={studies
                .filter((s) => s.id !== selectedStudy.id)
                .map((s) => ({ id: s.id, paperCode: s.paperCode, title: s.title }))}
              researchQuestions={rqs.map((q) => ({ id: q.id, code: q.code, question: q.question }))}
              fields={fields}
              values={values
                .filter((v) => v.studyId === selectedStudy.id)
                .map((v) => ({
                  id: v.id,
                  fieldId: v.fieldId,
                  revision: v.revision,
                  status: v.status,
                  value: v.value,
                  unit: v.unit,
                  conditionNote: v.conditionNote,
                  sourceLocation: v.sourceLocation,
                  pdfVersionId: v.pdfVersionId,
                  isPilot: v.isPilot,
                  verificationStatus: v.verificationStatus,
                  verifiedById: v.verifiedById,
                  verificationNote: v.verificationNote,
                  updatedById: v.updatedById,
                  supersededAt: v.supersededAt ? v.supersededAt.toISOString() : null,
                }))}
            />
            {review.extractionVerificationMode === "second_reviewer" && (
              <SecondReviewerPanel
                tenantSlug={ctx.tenant.slug}
                reviewId={review.id}
                studyId={selectedStudy.id}
                paperCode={selectedStudy.paperCode}
                currentUserId={ctx.user.id}
                canContribute={canContribute}
                userNamesById={userNamesById}
                items={values
                  .filter((v) => v.studyId === selectedStudy.id && !v.supersededAt && fieldLabelById.has(v.fieldId))
                  .map((v) => ({
                    id: v.id,
                    fieldId: v.fieldId,
                    fieldLabel: fieldLabelById.get(v.fieldId) ?? "Field",
                    status: v.status,
                    value: v.value,
                    unit: v.unit,
                    conditionNote: v.conditionNote,
                    sourceLocation: v.sourceLocation,
                    revision: v.revision,
                    isPilot: v.isPilot,
                    verificationStatus: v.verificationStatus,
                    verifiedById: v.verifiedById,
                    verificationNote: v.verificationNote,
                    updatedById: v.updatedById,
                    supersededAt: v.supersededAt ? v.supersededAt.toISOString() : null,
                  }))}
              />
            )}
            {review.extractionVerificationMode === "dual_independent" && (() => {
              const rawObs = observations
                .filter((o) => o.studyId === selectedStudy.id && o.fieldId)
                .map((o) => ({
                  id: o.id,
                  fieldId: o.fieldId!,
                  reviewerId: o.reviewerId,
                  value: o.value,
                  unit: o.unit,
                  conditionNote: o.conditionNote,
                  sourceLocation: o.sourceLocation,
                  note: o.note,
                  isPilot: o.isPilot,
                  reconciledAt: o.reconciledAt ? o.reconciledAt.toISOString() : null,
                  reconciliationDisposition: o.reconciliationDisposition,
                }));
              const blindedResult = redactBlindedDualObservations(rawObs, ctx.user.id);
              const visibleNames: Record<string, string> = Object.fromEntries(
                blindedResult.visibleReviewerIds
                  .filter((uid) => Object.hasOwn(userNamesById, uid))
                  .map((uid) => [uid, userNamesById[uid]]),
              );
              return (
                <DualIndependentPanel
                  tenantSlug={ctx.tenant.slug}
                  reviewId={review.id}
                  studyId={selectedStudy.id}
                  paperCode={selectedStudy.paperCode}
                  currentUserId={ctx.user.id}
                  canContribute={canContribute}
                  userNamesById={visibleNames}
                  pdfVersions={selectedPdfVersions}
                  fields={fields.map((f) => ({ id: f.id, label: f.label }))}
                  observations={blindedResult.observations}
                />
              );
            })()}
            {(features.advancedExtraction || selectedStudyHasOutcomes || selectedStudyHasSuperseded) && (
              <Measurements
                tenantSlug={slug}
                reviewId={review.id}
                userId={ctx.user.id}
                studyId={selectedStudy.id}
                canContribute={canContribute}
                showIndependentPanel={features.advancedExtraction}
                supersededFieldLabels={selectedStudySupersededLabels}
              />
            )}

            <div className="flex flex-wrap items-center gap-4 text-sm">
              <Link
                href={`${ctx.basePath}/groups/${group.id}/library?q=${encodeURIComponent(selectedStudy.citationKey)}`}
                className="text-indigo-700 underline"
              >
                Open shared reference metadata in the group library
              </Link>
              {canManage && (
                <ActionForm action={removeStudy}>
                  <input type="hidden" name="tenantSlug" value={slug} />
                  <input type="hidden" name="reviewId" value={review.id} />
                  <input type="hidden" name="studyId" value={selectedStudy.id} />
                  <ConfirmButton
                    variant="danger"
                    message={`Remove ${selectedStudy.paperCode} and its PDF, votes, appraisals and ${values.filter((v) => v.studyId === selectedStudy.id).length} extraction cells? The shared reference stays in the library.`}
                  >
                    Remove study from review
                  </ConfirmButton>
                </ActionForm>
              )}
            </div>
            <CommentThread ctx={ctx} target={{ reviewStudyId: selectedStudy.id }} />
          </div>
        )}

        {/* Extraction Schema Manager on Sheet 2 */}
        {activeSheet === "extraction" && canContribute && (
          <SchemaManagerDetails fieldCount={fields.length} initialOpen={fields.length === 0}>
            <ExtractionTemplateForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              currentTemplate={review.extractionTemplate}
            />
            <AddExtractionFieldForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              researchQuestions={rqs.map((q) => ({ id: q.id, code: q.code, question: q.question }))}
            />
            {fields.length > 0 && (
              <div className="border-t border-slate-200 pt-3">
                <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Active columns</h3>
                <ul className="space-y-1.5">
                  {fields.map((f) => (
                    <li
                      key={f.id}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-900">{f.label}</span>
                          <span className="text-[10px] text-slate-500">P{f.readingPass} · {f.fieldType}</span>
                          {f.isStarter && <span className="rounded bg-emerald-100 px-1 text-[10px] text-emerald-800">S</span>}
                          {f.isComparisonContext && (
                            <span className="rounded bg-sky-100 px-1 text-[10px] text-sky-800">Context</span>
                          )}
                        </div>
                        {(!review.protocolLockedAt || canManage) && (
                          <ActionForm action={deleteExtractionField} success="Field removed">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="fieldId" value={f.id} />
                            <ConfirmButton
                              variant="ghost"
                              aria-label={`Remove field ${f.label}`}
                              message={`Remove column "${f.label}"? All extracted values in this column across every study will be permanently deleted.`}
                              className="size-5 rounded-full p-0 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              ×
                            </ConfirmButton>
                          </ActionForm>
                        )}
                      </div>
                      {(!review.protocolLockedAt || canManage) && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-[11px] font-medium text-indigo-700">
                            Edit field
                          </summary>
                          <ActionForm action={updateExtractionField} className="mt-2 grid gap-2 sm:grid-cols-3">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="fieldId" value={f.id} />
                            <input
                              name="label"
                              required
                              defaultValue={f.label}
                              aria-label={`Edit label for field ${f.label}`}
                              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            />
                            <select
                              name="readingPass"
                              defaultValue={String(f.readingPass)}
                              aria-label={`Edit pass for field ${f.label}`}
                              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            >
                              <option value="1">Pass 1</option>
                              <option value="2">Pass 2</option>
                              <option value="3">Pass 3</option>
                              <option value="4">Pass 4</option>
                            </select>
                            <select
                              name="fieldType"
                              defaultValue={f.fieldType}
                              aria-label={`Edit type for field ${f.label}`}
                              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            >
                              <option value="text">Text</option>
                              <option value="number">Number</option>
                              <option value="select">Select</option>
                              <option value="multi_select">Multi-select</option>
                              <option value="boolean">Boolean</option>
                              <option value="url">URL</option>
                            </select>
                            <input
                              name="optionsRaw"
                              defaultValue={(f.options ?? []).join(", ")}
                              placeholder="Options (comma-separated for select)"
                              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900 sm:col-span-2"
                            />
                            <select
                              name="rqId"
                              defaultValue={f.rqId ?? ""}
                              aria-label={`Edit RQ for field ${f.label}`}
                              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            >
                              <option value="">No RQ linked</option>
                              {rqs.map((q) => (
                                <option key={q.id} value={q.id}>
                                  {q.code}
                                </option>
                              ))}
                            </select>
                            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                              <label className="flex items-center gap-1 text-[11px]">
                                <input type="checkbox" name="isStarter" value="1" defaultChecked={f.isStarter} className="accent-indigo-600" />
                                Starter
                              </label>
                              <label className="flex items-center gap-1 text-[11px]">
                                <input
                                  type="checkbox"
                                  name="isComparisonContext"
                                  value="1"
                                  defaultChecked={f.isComparisonContext}
                                  className="accent-indigo-600"
                                />
                                Comparison context
                              </label>
                            </div>
                            <div className="flex justify-end">
                              <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">
                                Save field
                              </Button>
                            </div>
                          </ActionForm>
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </SchemaManagerDetails>
        )}

        {/* ---------- Sheet 1: Paper Inventory ---------- */}
        {activeSheet === "inventory" && (
          <Card className="overflow-x-auto p-0">
            {filteredStudies.length === 0 ? (
              <div className="p-6">
                <EmptyState>
                  No studies match this filter. Import papers on{" "}
                  <Link href={`${ctx.basePath}/reviews/${review.id}/searches`} className="text-indigo-600 underline">
                    Searches &amp; Import
                  </Link>
                  .
                </EmptyState>
              </div>
            ) : (
              <table className="w-full min-w-[820px] divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Paper ID</th>
                    <th className="px-3 py-2.5 font-semibold">Title &amp; Venue</th>
                    <th className="px-3 py-2.5 font-semibold">Year</th>
                    <th className="px-3 py-2.5 font-semibold">Types</th>
                    <th className="px-3 py-2.5 font-semibold">Pool &amp; Provenance</th>
                    <th className="px-3 py-2.5 font-semibold">Reading</th>
                    {features.advancedExtraction && <th className="px-3 py-2.5 font-semibold">Pass</th>}
                    <th className="px-3 py-2.5 font-semibold">Decision</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-surface">
                  {pageStudies.map((s) => (
                    <tr key={s.id} className={selectedStudyId === s.id ? "bg-indigo-50/40" : "hover:bg-slate-50/60"}>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                            {s.paperCode}
                          </code>
                          {s.pdfFileName && (
                            <a
                              href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/studies/${s.id}/pdf`}
                              download
                              title={`Download ${s.pdfFileName}`}
                              className="rounded bg-indigo-50 px-1 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                            >
                              PDF
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="max-w-xs px-3 py-2.5">
                        <div className="font-medium text-slate-900">{s.title}</div>
                        <Link className="text-xs text-indigo-700 hover:underline" href={`${ctx.basePath}/library/${s.referenceId}?study=${s.id}`}>Read &amp; annotate</Link>
                        <div className="mt-0.5 text-slate-500">{[s.authors, s.venue].filter(Boolean).join(" · ")}</div>
                        {((dirLinksByStudy.get(s.id) ?? []).length > 0 || s.rqIds.length > 0) && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {s.rqIds.map((qid) =>
                              rqById.has(qid) ? (
                                <span
                                  key={qid}
                                  className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
                                >
                                  {rqById.get(qid)}
                                </span>
                              ) : null,
                            )}
                            {(dirLinksByStudy.get(s.id) ?? []).map((dl) => {
                              const d = dirById.get(dl.directionId);
                              if (!d) return null;
                              return (
                                <span
                                  key={dl.directionId}
                                  className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800"
                                >
                                  {d.title.slice(0, 24)}
                                  {dl.relevance ? ` · ${dl.relevance}` : ""}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">{s.year ?? "—"}</td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {s.isPrimary && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                              Primary
                            </span>
                          )}
                          {s.isReview && (
                            <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-700">
                              Review
                            </span>
                          )}
                          {s.isFoundational && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              Foundational
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        <div className="capitalize">{s.pool}</div>
                        <div className="text-[11px] text-slate-500">
                          {DISCOVERY_METHOD_LABELS[s.discoveryMethod] ?? s.discoveryMethod}
                        </div>
                        {s.seededFromStudyId && codeById.has(s.seededFromStudyId) && (
                          <div className="mt-0.5 text-[11px] font-medium text-indigo-700">
                            Seeded from {codeById.get(s.seededFromStudyId)}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                        {canContribute ? (
                          <InlineStudySelect
                            tenantSlug={ctx.tenant.slug}
                            reviewId={review.id}
                            studyId={s.id}
                            field="readingStatus"
                            value={s.readingStatus}
                            options={readingOptions}
                            ariaLabel={`Reading status for ${s.paperCode}`}
                          />
                        ) : (
                          (READING_STATUS_LABELS[s.readingStatus] ?? s.readingStatus)
                        )}
                      </td>
                      {features.advancedExtraction && (
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {canContribute ? (
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                                {s.passCompleted}/4
                              </span>
                              <InlineStudySelect
                                tenantSlug={ctx.tenant.slug}
                                reviewId={review.id}
                                studyId={s.id}
                                field="passCompleted"
                                value={String(s.passCompleted)}
                                options={passOptions}
                                ariaLabel={`Pass completed for ${s.paperCode}`}
                                className="text-[11px]"
                              />
                            </div>
                          ) : (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                              {s.passCompleted}/4
                            </span>
                          )}
                        </td>
                      )}
                      <td className="px-3 py-2.5 whitespace-nowrap capitalize text-slate-600">
                        {s.finalDecision.replace(/_/g, " ")}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <Link
                          href={buildHref({ study: s.id })}
                          className="font-medium text-indigo-600 hover:text-indigo-700"
                        >
                          {features.advancedExtraction ? "4-Pass Read" : "Open"}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}

        {/* ---------- Sheet 2: Technical Data Extraction ---------- */}
        {activeSheet === "extraction" && (
          <div className="space-y-3">
            {isStarterMode && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                <strong>Starter mode (§17):</strong> Showing core starter fields only so you can map your first 10 papers
                quickly without extracting every metric prematurely.
              </div>
            )}
            <Card className="overflow-x-auto p-0">
              {filteredStudies.length === 0 ? (
                <div className="p-6">
                  <EmptyState>No studies match this filter.</EmptyState>
                </div>
              ) : visibleFields.length === 0 ? (
                <div className="p-6">
                  <EmptyState>
                    {isStarterMode
                      ? "No fields are flagged as Starter yet. Switch to Full schema or flag fields as Starter."
                      : "Apply a domain extraction template or add a custom field above to start extracting data."}
                  </EmptyState>
                </div>
              ) : (
                <table className="w-full min-w-[780px] divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="sticky left-0 z-10 border-r border-slate-200 bg-slate-50 px-3 py-2.5 font-semibold">
                        Paper ID
                      </th>
                      <th className="min-w-44 px-3 py-2.5 font-semibold">Title</th>
                      <th className="px-3 py-2.5 font-semibold">Year</th>
                      {review.extractionVerificationMode !== "single" && (
                        <th className="px-3 py-2.5 font-semibold">Verification</th>
                      )}
                      {visibleFields.map((f) => (
                        <th key={f.id} className="min-w-36 px-3 py-2.5 font-semibold">
                          <div>{f.label}</div>
                          <div className="mt-0.5 flex gap-1 text-[10px] font-normal text-slate-500">
                            <span>Pass {f.readingPass}</span>
                            {f.isComparisonContext && <span className="text-amber-700">· Context</span>}
                          </div>
                        </th>
                      ))}
                      <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-surface">
                    {pageStudies.map((s) => (
                      <tr key={s.id} className={selectedStudyId === s.id ? "bg-indigo-50/40" : "hover:bg-slate-50/60"}>
                        <td
                          className={cn(
                            "sticky left-0 z-10 border-r border-slate-100 px-3 py-2.5 whitespace-nowrap",
                            selectedStudyId === s.id ? "bg-indigo-50" : "bg-surface",
                          )}
                        >
                          <code className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                            {s.paperCode}
                          </code>
                        </td>
                        <td className="max-w-xs px-3 py-2.5 font-medium text-slate-900">{s.title}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{s.year ?? "—"}</td>
                        {review.extractionVerificationMode !== "single" && (() => {
                          const sValues = values.filter((v) => v.studyId === s.id);
                          const sObs = observations.filter((o) => o.studyId === s.id && o.fieldId);
                          const vs = summarizeStudyExtractionVerification(
                            review.extractionVerificationMode,
                            sValues,
                            sObs,
                          );
                          return (
                            <td className="px-3 py-2.5 whitespace-nowrap text-[11px]">
                              {review.extractionVerificationMode === "second_reviewer" ? (
                                vs.nonEmptyCount === 0 ? (
                                  <span className="text-slate-400">—</span>
                                ) : vs.outstandingCount === 0 ? (
                                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">
                                    Verified {vs.verifiedCount}/{vs.nonEmptyCount}
                                  </span>
                                ) : (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
                                    {vs.outstandingCount} pending
                                  </span>
                                )
                              ) : sObs.length === 0 ? (
                                <span className="text-slate-400">Dual: 0</span>
                              ) : vs.dualDiscrepancyCount > 0 ? (
                                <span className="rounded-full bg-rose-100 px-2 py-0.5 font-medium text-rose-800">
                                  {vs.dualDiscrepancyCount} conflict{vs.dualDiscrepancyCount === 1 ? "" : "s"}
                                </span>
                              ) : vs.dualDistinctConditionsCount > 0 ? (
                                <span className="rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-900">
                                  {vs.dualDistinctConditionsCount} cond. diff
                                </span>
                              ) : vs.dualAwaitingSecondCount > 0 ? (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900">
                                  {vs.dualAwaitingSecondCount} awaiting 2nd
                                </span>
                              ) : (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">
                                  Reconciled
                                </span>
                              )}
                            </td>
                          );
                        })()}
                        {visibleFields.map((f) => {
                          const cell = valueMap.get(`${s.id}:${f.id}`);
                          return (
                            <td key={f.id} className="max-w-52 px-2.5 py-2 align-top text-slate-700">
                              <InlineExtractionCell
                                tenantSlug={ctx.tenant.slug}
                                reviewId={review.id}
                                studyId={s.id}
                                paperCode={s.paperCode}
                                field={f}
                                cell={
                                  cell
                                    ? {
                                        id: cell.id,
                                        fieldId: cell.fieldId,
                                        revision: cell.revision,
                                        status: cell.status,
                                        value: cell.value,
                                        unit: cell.unit,
                                        conditionNote: cell.conditionNote,
                                        sourceLocation: cell.sourceLocation,
                                        isPilot: cell.isPilot,
                                        supersededAt: cell.supersededAt ? cell.supersededAt.toISOString() : null,
                                      }
                                    : undefined
                                }
                                outcomesHref={`${buildHref({ study: s.id })}#repeated-outcomes`}
                                replacementCount={
                                  cell ? outcomes.filter((o) => o.replacesExtractionValueId === cell.id).length : 0
                                }
                                canContribute={canContribute}
                              />
                            </td>
                          );
                        })}
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <Link
                            href={buildHref({ study: s.id })}
                            className="font-medium text-indigo-600 hover:text-indigo-700"
                          >
                            Extract
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        )}

        {/* ---------- Sheet 3: Research Gap Analysis ---------- */}
        {activeSheet === "gaps" && (
          <Card className="overflow-x-auto p-0">
            {filteredStudies.length === 0 ? (
              <div className="p-6">
                <EmptyState>No studies match this filter.</EmptyState>
              </div>
            ) : (
              <table className="w-full min-w-[920px] divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Paper ID</th>
                    <th className="min-w-40 px-3 py-2.5 font-semibold">Title</th>
                    <th className="min-w-40 px-3 py-2.5 font-semibold">Authors&apos; Limitations</th>
                    <th className="min-w-36 px-3 py-2.5 font-semibold">Future Work</th>
                    <th className="min-w-40 px-3 py-2.5 font-semibold">Critical Observation</th>
                    <th className="min-w-36 px-3 py-2.5 font-semibold">Debate Evidence</th>
                    <th className="min-w-40 px-3 py-2.5 font-semibold">Potential Gap</th>
                    <th className="min-w-32 px-3 py-2.5 font-semibold">Supporting Papers</th>
                    <th className="px-3 py-2.5 font-semibold">Relevance</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-surface">
                  {pageStudies.map((s) => (
                    <tr key={s.id} className={selectedStudyId === s.id ? "bg-indigo-50/40" : "hover:bg-slate-50/60"}>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                          {s.paperCode}
                        </code>
                      </td>
                      <td className="px-3 py-2.5 align-top font-medium text-slate-900">{s.title}</td>
                      <td className="px-2.5 py-2 align-top text-slate-700">
                        <InlineGapNoteCell
                          tenantSlug={ctx.tenant.slug}
                          reviewId={review.id}
                          studyId={s.id}
                          paperCode={s.paperCode}
                          field="authorsLimitations"
                          label="Authors' limitations"
                          value={s.authorsLimitations}
                          canContribute={canContribute}
                        />
                      </td>
                      <td className="px-2.5 py-2 align-top text-slate-700">
                        <InlineGapNoteCell
                          tenantSlug={ctx.tenant.slug}
                          reviewId={review.id}
                          studyId={s.id}
                          paperCode={s.paperCode}
                          field="futureWork"
                          label="Future work"
                          value={s.futureWork}
                          canContribute={canContribute}
                        />
                      </td>
                      <td className="px-2.5 py-2 align-top text-slate-700">
                        <InlineGapNoteCell
                          tenantSlug={ctx.tenant.slug}
                          reviewId={review.id}
                          studyId={s.id}
                          paperCode={s.paperCode}
                          field="criticalObservation"
                          label="Critical observation"
                          value={s.criticalObservation}
                          canContribute={canContribute}
                        />
                      </td>
                      <td className="px-2.5 py-2 align-top text-slate-700">
                        <InlineGapNoteCell
                          tenantSlug={ctx.tenant.slug}
                          reviewId={review.id}
                          studyId={s.id}
                          paperCode={s.paperCode}
                          field="debateEvidence"
                          label="Debate evidence"
                          value={s.debateEvidence}
                          canContribute={canContribute}
                        />
                      </td>
                      <td className="px-2.5 py-2 align-top text-slate-700">
                        <InlineGapNoteCell
                          tenantSlug={ctx.tenant.slug}
                          reviewId={review.id}
                          studyId={s.id}
                          paperCode={s.paperCode}
                          field="potentialGap"
                          label="Potential gap"
                          value={s.potentialGap}
                          canContribute={canContribute}
                        />
                      </td>
                      <td className="px-2.5 py-2 align-top text-slate-700">
                        <InlineGapNoteCell
                          tenantSlug={ctx.tenant.slug}
                          reviewId={review.id}
                          studyId={s.id}
                          paperCode={s.paperCode}
                          field="supportingPapersNote"
                          label="Supporting papers"
                          value={s.supportingPapersNote}
                          canContribute={canContribute}
                        />
                      </td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        {canContribute ? (
                          <div>
                            <InlineStudySelect
                              tenantSlug={ctx.tenant.slug}
                              reviewId={review.id}
                              studyId={s.id}
                              field="relevance"
                              value={s.relevance ?? ""}
                              options={relevanceOptions}
                              ariaLabel={`Relevance for ${s.paperCode}`}
                            />
                            {s.relevanceReason && (
                              <div className="mt-1 max-w-36 text-[11px] text-slate-500">{s.relevanceReason}</div>
                            )}
                          </div>
                        ) : s.relevance ? (
                          <div>
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[11px] font-medium",
                                s.relevance === "high" && "bg-emerald-50 text-emerald-800",
                                s.relevance === "medium" && "bg-amber-50 text-amber-800",
                                s.relevance === "low" && "bg-slate-100 text-slate-600",
                              )}
                            >
                              {RELEVANCE_LABELS[s.relevance]}
                            </span>
                            {s.relevanceReason && (
                              <div className="mt-1 max-w-36 text-[11px] text-slate-500">{s.relevanceReason}</div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                        <Link
                          href={buildHref({ study: s.id })}
                          className="font-medium text-indigo-600 hover:text-indigo-700"
                        >
                          Edit notes
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}
        <StageFooter step="extraction" />
      </div>
    </>
  );
}
