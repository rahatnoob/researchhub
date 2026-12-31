// =============================================================
// QUALITY APPRAISAL, TAXONOMY & SYNTHESIS
// (/t/[slug]/reviews/[id]/synthesis)
// Implements Guide Part V (§25–§26), Principles #10–#12, and
// VOSviewer CSV export. Pure CSP-safe JSX charts inline.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  projects,
  reviewAnswers,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewFindingSources,
  reviewQualityAssessments,
  reviewQualityCriteria,
  reviewStudies,
  reviewStudyTaxonomy,
  reviewTaxonomyNodes,
  submissions,
  users,
} from "@/db/schema";
import { formatExtractionCell } from "@/lib/extraction-templates";
import {
  STUDY_DESIGN_LABELS,
  evaluateExtractionEvidenceEligibility,
  isDualObservationPairReconciled,
  isOutcomeEligibleForFinalEvidence,
  isQualityCriterionApplicable,
  type StudyDesignType,
} from "@/lib/extraction-verification";
import { nextSequenceCode, resolveReviewFeatures } from "@/lib/review-templates";
import {
  checkComparisonComparability,
  computeSynthesisCharts,
  summarizeQualityAssessments,
  synthesisScope,
  type QualityJudgment,
} from "@/lib/review-synthesis";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { reviewOutcomes, reviewQuestions, reviewObservations } from "@/db/schema";
import { Answers, Statistics, RubricPicker } from "./evidence";
import { ConfirmButton } from "@/components/confirm-button";
import { ActionForm } from "@/components/action-form";
import { Button, Card, EmptyState, FilterLinks, cn } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import { StageFooter } from "../stage-footer";
import { deleteQualityCriterion, deleteTaxonomyNode, loadDefaultQualityCriteria, updateQualityCriterion, updateTaxonomyNode } from "./actions";
import {
  AddQualityCriterionForm,
  AddTaxonomyNodeForm,
  StudyDesignSelectForm,
  StudyQualityForm,
  StudyTaxonomyForm,
  SynthesisApproachForm,
} from "./synthesis-workbench";

export const metadata = { title: "Quality & Synthesis" };

export default async function ReviewSynthesisPage(props: PageProps<"/t/[slug]/reviews/[id]/synthesis">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  const sp = await props.searchParams;
  const viewParam = textParam(sp.view);
  const allowedViews = features.qualityAppraisal
    ? ["quality", "answers", "taxonomy", "compare", "charts"]
    : ["answers", "taxonomy", "compare", "charts"];
  const defaultView = features.qualityAppraisal ? "quality" : "taxonomy";
  const activeView = allowedViews.includes(viewParam) ? viewParam : defaultView;
  const scopeParam = textParam(sp.scope) === "all" ? "all" : "included";

  const [
    allStudies,
    criteria,
    assessments,
    taxNodes,
    taxLinks,
    extFields,
    extValues,
    [linkedProject],
    [linkedSubmission],
    [approver],
    [locker],
  ] = await Promise.all([
    db
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        referenceId: reviewStudies.referenceId,
        studyDesign: reviewStudies.studyDesign,
        pdfFileName: reviewStudies.pdfFileName,
        rqIds: reviewStudies.rqIds,
        pool: reviewStudies.pool,
        finalDecision: reviewStudies.finalDecision,
        screeningStage: reviewStudies.screeningStage,
        fullTextStatus: reviewStudies.fullTextStatus,
        title: libraryReferences.title,
        authors: libraryReferences.authors,
        year: libraryReferences.year,
        venue: libraryReferences.venue,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)))
      .orderBy(asc(reviewStudies.paperCode)),
    db
      .select()
      .from(reviewQualityCriteria)
      .where(and(eq(reviewQualityCriteria.tenantId, ctx.tenant.id), eq(reviewQualityCriteria.reviewId, review.id)))
      .orderBy(asc(reviewQualityCriteria.position)),
    db
      .select()
      .from(reviewQualityAssessments)
      .where(and(eq(reviewQualityAssessments.tenantId, ctx.tenant.id), eq(reviewQualityAssessments.reviewId, review.id))),
    db
      .select()
      .from(reviewTaxonomyNodes)
      .where(and(eq(reviewTaxonomyNodes.tenantId, ctx.tenant.id), eq(reviewTaxonomyNodes.reviewId, review.id)))
      .orderBy(asc(reviewTaxonomyNodes.position)),
    db
      .select()
      .from(reviewStudyTaxonomy)
      .where(and(eq(reviewStudyTaxonomy.tenantId, ctx.tenant.id), eq(reviewStudyTaxonomy.reviewId, review.id))),
    db
      .select()
      .from(reviewExtractionFields)
      .where(and(eq(reviewExtractionFields.tenantId, ctx.tenant.id), eq(reviewExtractionFields.reviewId, review.id)))
      .orderBy(asc(reviewExtractionFields.position)),
    db
      .select()
      .from(reviewExtractionValues)
      .where(and(eq(reviewExtractionValues.tenantId, ctx.tenant.id), eq(reviewExtractionValues.reviewId, review.id))),
    review.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
      : Promise.resolve([]),
    review.submissionId
      ? db
          .select({ id: submissions.id, title: submissions.title })
          .from(submissions)
          .where(eq(submissions.id, review.submissionId))
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
  ]);

  const scope = synthesisScope(scopeParam === "all", allStudies);
  const includedStudies = allStudies.filter((s) => s.pool === "formal" && s.finalDecision === "included");
  const [questions, outcomes, ratings, findingsAll, findingSourcesAll, answersAll] = await Promise.all([
    db.select().from(reviewQuestions).where(eq(reviewQuestions.reviewId, review.id)),
    db.select().from(reviewOutcomes).where(eq(reviewOutcomes.reviewId, review.id)),
    db.select().from(reviewObservations).where(eq(reviewObservations.reviewId, review.id)),
    db.select().from(reviewFindings).where(eq(reviewFindings.reviewId, review.id)),
    db.select().from(reviewFindingSources).where(eq(reviewFindingSources.reviewId, review.id)),
    db.select({ questionId: reviewAnswers.questionId, impactStatus: reviewAnswers.impactStatus }).from(reviewAnswers).where(eq(reviewAnswers.reviewId, review.id)),
  ]);
  const unresolvedImpactFindingsCount = findingsAll.filter((f) => f.impactStatus === "needs_review").length;
  const unresolvedImpactAnswersCount = answersAll.filter((a) => a.impactStatus === "needs_review").length;
  const totalUnresolvedImpact = unresolvedImpactFindingsCount + unresolvedImpactAnswersCount;
  const qualityPairs = new Map<string, string[]>();
  for (const r of ratings)
    if (r.criterionId) {
      const key = r.studyId + ":" + r.criterionId;
      const list = qualityPairs.get(key) ?? [];
      list.push(r.value);
      qualityPairs.set(key, list);
    }
  // A one-pair aggregate would disclose a peer's judgment to an unpaired reviewer.
  const pairs = Array.from(qualityPairs.values()).filter((pair) => pair.length === 2);
  const studies = (scopeParam === "all" ? allStudies : includedStudies).filter(
    (st) =>
      activeView !== "compare" ||
      ((!sp.rq || st.rqIds.includes(textParam(sp.rq))) &&
        (!sp.theme || taxLinks.some((l) => l.nodeId === sp.theme && l.studyId === st.id)) &&
        (sp.sensitivity !== "yes" ||
          (criteria.length > 0 &&
            criteria
              .filter((c) => isQualityCriterionApplicable(c.applicableDesigns, st.studyDesign))
              .every((c) =>
                assessments.some(
                  (a) => a.studyId === st.id && a.criterionId === c.id && (a.judgment === "yes" || a.judgment === "na"),
                ),
              ) &&
            assessments.some((a) => a.studyId === st.id && a.judgment === "yes")))),
  );
  const evidenceScope = { tenantSlug: slug, reviewId: review.id, canContribute };
  const studyIds = studies.map((s) => s.id);
  const studyDesignsById = new Map<string, string | null>(studies.map((s) => [s.id, s.studyDesign]));

  const studyById = new Map(allStudies.map((s) => [s.id, s]));
  const obsById = new Map(ratings.map((o) => [o.id, o]));
  const evFieldIdById = new Map(extValues.map((v) => [v.id, v.fieldId]));
  const obsByStudyField = new Map<string, { reviewerId: string; isPilot: boolean; reconciledAt: Date | null }[]>();
  for (const o of ratings) {
    if (!o.fieldId) continue;
    const key = `${o.studyId}:${o.fieldId}`;
    const list = obsByStudyField.get(key) ?? [];
    list.push(o);
    obsByStudyField.set(key, list);
  }
  const activeExtValues = extValues.filter((v) => {
    if (v.supersededAt) return false;
    if (scopeParam === "all") return true;
    const st = studyById.get(v.studyId);
    if (!st) return false;
    return evaluateExtractionEvidenceEligibility(review.extractionVerificationMode, st, v, {
      hasReconciledPair: isDualObservationPairReconciled(obsByStudyField.get(`${v.studyId}:${v.fieldId}`) ?? []),
    }).eligible;
  });
  const activeOutcomes = outcomes.filter((o) => {
    if (scopeParam === "all") return true;
    const st = studyById.get(o.studyId);
    if (!st) return false;
    const srcObs = o.sourceObservationId ? obsById.get(o.sourceObservationId) : null;
    return isOutcomeEligibleForFinalEvidence(st, o, srcObs).eligible;
  });

  const qualitySummary = summarizeQualityAssessments(criteria, studyIds, assessments, studyDesignsById);
  const valueMap = new Map(activeExtValues.map((v) => [`${v.studyId}:${v.fieldId}`, v]));
  const contextFields = extFields.filter((f) => f.isComparisonContext);
  const comparability = checkComparisonComparability(studyIds, contextFields, valueMap);
  const chartsData = computeSynthesisCharts(studies, taxNodes, taxLinks, extFields, activeExtValues);

  const baseUrl = `${ctx.basePath}/reviews/${review.id}/synthesis`;
  const viewHref = (view: string, sc = scopeParam) => `${baseUrl}?view=${view}${sc === "all" ? "&scope=all" : ""}`;

  // Build lookup maps
  const nodeById = new Map(taxNodes.map((n) => [n.id, n]));
  const studyCodeById = new Map(allStudies.map((s) => [s.id, s.paperCode]));
  const nodesByStudy = new Map<string, string[]>();
  const studiesByNode = new Map<string, string[]>();
  for (const link of taxLinks) {
    const nArr = nodesByStudy.get(link.studyId) ?? [];
    nArr.push(link.nodeId);
    nodesByStudy.set(link.studyId, nArr);
    const sArr = studiesByNode.get(link.nodeId) ?? [];
    sArr.push(link.studyId);
    studiesByNode.set(link.nodeId, sArr);
  }

  // Recursive helper to flatten taxonomy tree with indentation depth
  const flatTree: { node: (typeof taxNodes)[number]; depth: number }[] = [];
  const visited = new Set<string>();
  function visit(parentId: string | null, depth: number) {
    for (const n of taxNodes) {
      if ((n.parentId ?? null) === parentId && !visited.has(n.id)) {
        visited.add(n.id);
        flatTree.push({ node: n, depth });
        visit(n.id, depth + 1);
      }
    }
  }
  visit(null, 0);
  for (const n of taxNodes) {
    if (!visited.has(n.id)) flatTree.push({ node: n, depth: 0 });
  }

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        linkedSubmission={linkedSubmission ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="synthesis"
      />

      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <FilterLinks
            label="Synthesis views"
            items={[
              ...(features.qualityAppraisal
                ? [
                    {
                      href: viewHref("quality"),
                      label: `Quality Appraisal (${criteria.length})`,
                      active: activeView === "quality",
                    },
                  ]
                : []),
              {
                href: viewHref("answers"),
                label: totalUnresolvedImpact > 0 ? `RQ answers (${totalUnresolvedImpact}!)` : "RQ answers",
                active: activeView === "answers",
              },
              { href: viewHref("taxonomy"), label: `Taxonomy (${taxNodes.length})`, active: activeView === "taxonomy" },
              { href: viewHref("compare"), label: "Comparison Matrix", active: activeView === "compare" },
              {
                href: viewHref("charts"),
                label: "Charts & VOSviewer",
                active: activeView === "charts",
              },
            ]}
          />
          <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-surface p-0.5 text-xs">
            <Link
              href={viewHref(activeView, "included")}
              className={cn(
                "rounded px-2.5 py-1 font-medium",
                scopeParam === "included" ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:text-slate-900",
              )}
            >
              Included ({includedStudies.length})
            </Link>
            <Link
              href={viewHref(activeView, "all")}
              className={cn(
                "rounded px-2.5 py-1 font-medium",
                scopeParam === "all" ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:text-slate-900",
              )}
            >
              Preview all ({allStudies.length})
            </Link>
          </div>
        </div>

        {totalUnresolvedImpact > 0 && activeView !== "answers" && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
            <span>
              <strong>Impact review required:</strong> {unresolvedImpactFindingsCount} finding
              {unresolvedImpactFindingsCount === 1 ? "" : "s"}
              {unresolvedImpactAnswersCount > 0
                ? ` and ${unresolvedImpactAnswersCount} overall answer${unresolvedImpactAnswersCount === 1 ? "" : "s"}`
                : ""}{" "}
              need review after upstream changes. Final export is paused until reviewed.
            </span>
            <Link href={`${baseUrl}?view=answers#impact-review`} className="font-semibold text-amber-900 underline">
              Review affected findings →
            </Link>
          </div>
        )}

        {scope.suffix && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <strong>{scope.label}.</strong>{" "}
            {scopeParam === "all"
              ? "This preview includes all records, even exploratory, pending, and excluded papers."
              : "Screening is incomplete. These results may change as more papers are assessed."}
          </p>
        )}

        {studies.length === 0 && activeView !== "taxonomy" && (
          <EmptyState>
            No included studies yet. Finalize formal screening on{" "}
            <Link href={`${ctx.basePath}/reviews/${review.id}/screening`} className="text-indigo-600 underline">
              Screening &amp; PRISMA
            </Link>{" "}
            or toggle <strong>Preview all</strong> above to inspect your pool.
          </EmptyState>
        )}

        {/* ---------- View 1: Quality Appraisal (§25) ---------- */}
        {activeView === "answers" && <Answers {...evidenceScope} />}
        {activeView === "quality" && (
          <div className="space-y-5">
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <RubricPicker {...evidenceScope} />
              <strong>Quality appraisal rule (§25):</strong> Choose criteria before assessing studies — do not invent a
              scoring system after seeing results. Quality appraisal informs interpretation, not a simplistic ranking.
            </div>

            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-slate-900">Quality appraisal rubric ({criteria.length} criteria)</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {canContribute && (
                    <ActionForm action={loadDefaultQualityCriteria} success="Loaded default criteria">
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <Button type="submit" variant="secondary" className="px-3 py-1.5 text-xs">
                        Load §25 default criteria (QA1–QA8)
                      </Button>
                    </ActionForm>
                  )}
                  <a
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=quality-svg${scopeParam === "all" ? "&scope=all" : ""}`}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Download Quality SVG{scope.suffix && ` · ${scope.label}`}
                  </a>
                </div>
              </div>

              {criteria.length > 0 && (
                <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/40">
                  {criteria.map((c) => (
                    <li key={c.id} className="flex items-start justify-between gap-2 px-3 py-2 text-xs">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{c.code}:</span>{" "}
                          <span className="text-slate-700">{c.question}</span>
                          {c.applicableDesigns && c.applicableDesigns.length > 0 ? (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                              Design-specific:{" "}
                              {c.applicableDesigns
                                .map((d) => STUDY_DESIGN_LABELS[d as StudyDesignType] ?? d)
                                .join(", ")}
                            </span>
                          ) : (
                            <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              Shared (all designs)
                            </span>
                          )}
                        </div>
                        {c.guidance && <div className="mt-0.5 text-[11px] text-slate-500">{c.guidance}</div>}
                        {canContribute && (
                          <details className="mt-1.5 text-[11px]">
                            <summary className="cursor-pointer font-medium text-indigo-700">Edit {c.code}</summary>
                            <ActionForm action={updateQualityCriterion} className="mt-2 space-y-2 rounded border border-slate-200 bg-surface p-2">
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="reviewId" value={review.id} />
                              <input type="hidden" name="criterionId" value={c.id} />
                              <input
                                name="question"
                                required
                                defaultValue={c.question}
                                aria-label={`Edit question for ${c.code}`}
                                className="block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                              />
                              <input
                                name="guidance"
                                defaultValue={c.guidance ?? ""}
                                placeholder="Scoring guidance (optional)"
                                aria-label={`Edit guidance for ${c.code}`}
                                className="block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                              />
                              <div className="flex flex-wrap gap-3">
                                {Object.entries(STUDY_DESIGN_LABELS).map(([dk, dl]) => (
                                  <label key={dk} className="flex items-center gap-1 text-[11px] text-slate-700">
                                    <input
                                      type="checkbox"
                                      name="applicableDesigns"
                                      value={dk}
                                      defaultChecked={(c.applicableDesigns ?? []).includes(dk)}
                                      className="accent-indigo-600"
                                    />
                                    {dl}
                                  </label>
                                ))}
                              </div>
                              <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">
                                Save {c.code}
                              </Button>
                            </ActionForm>
                          </details>
                        )}
                      </div>
                      {canContribute && (
                        <ActionForm action={deleteQualityCriterion} success="Criterion removed">
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="criterionId" value={c.id} />
                          <ConfirmButton
                            message="Remove this item and its dependent evidence? This cannot be undone."
                            type="submit"
                            variant="ghost"
                            aria-label={`Delete criterion ${c.code}`}
                            className="px-2 py-0.5 text-xs text-rose-600 hover:bg-rose-50"
                          >
                            Remove
                          </ConfirmButton>
                        </ActionForm>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {canContribute && (
                <AddQualityCriterionForm
                  tenantSlug={ctx.tenant.slug}
                  reviewId={review.id}
                  nextCode={nextSequenceCode("QA", criteria)}
                />
              )}
            </Card>

            {qualitySummary.length > 0 && studies.length > 0 && (
              <Card>
                <h2 className="mb-3 font-semibold text-slate-900">
                  Quality distribution (n={studies.length} stud{studies.length === 1 ? "y" : "ies"})
                </h2>
                <div
                  className="space-y-2.5"
                  role="img"
                  aria-label={`Quality appraisal chart across ${studies.length} studies`}
                >
                  {qualitySummary.map((row) => {
                    const total = Math.max(1, row.total);
                    const applicable = row.yes + row.partial + row.no + row.unclear;
                    const pctYes = applicable > 0 ? Math.round((row.yes / applicable) * 100) : null;
                    return (
                      <div key={row.criterionId} className="grid items-center gap-3 text-xs sm:grid-cols-12">
                        <div className="font-semibold text-slate-800 sm:col-span-2">{row.code}</div>
                        <div className="flex h-5 overflow-hidden rounded bg-slate-100 sm:col-span-7">
                          {row.yes > 0 && (
                            <div
                              style={{ width: `${(row.yes / total) * 100}%` }}
                              className="bg-emerald-500"
                              title={`Yes: ${row.yes}`}
                            />
                          )}
                          {row.partial > 0 && (
                            <div
                              style={{ width: `${(row.partial / total) * 100}%` }}
                              className="bg-amber-400"
                              title={`Partial: ${row.partial}`}
                            />
                          )}
                          {row.no > 0 && (
                            <div
                              style={{ width: `${(row.no / total) * 100}%` }}
                              className="bg-rose-500"
                              title={`No: ${row.no}`}
                            />
                          )}
                          {row.unclear > 0 && (
                            <div
                              style={{ width: `${(row.unclear / total) * 100}%` }}
                              className="bg-slate-400"
                              title={`Unclear: ${row.unclear}`}
                            />
                          )}
                          {row.na > 0 && (
                            <div
                              style={{ width: `${(row.na / total) * 100}%` }}
                              className="bg-slate-500"
                              title={`N/A: ${row.na}`}
                            />
                          )}
                          {row.unassessed > 0 && (
                            <div
                              style={{ width: `${(row.unassessed / total) * 100}%` }}
                              className="bg-slate-200"
                              title={`Unassessed: ${row.unassessed}`}
                            />
                          )}
                        </div>
                        <div className="text-right text-slate-600 sm:col-span-3">
                          {row.total === 0
                            ? "No applicable studies"
                            : pctYes !== null
                              ? `${pctYes}% Yes (${applicable}/${row.total}${row.notApplicableByDesign ? " appl." : ""})`
                              : `Unassessed (0/${row.total}${row.notApplicableByDesign ? " appl." : ""})`}
                          {row.notApplicableByDesign ? (
                            <span className="block text-[10px] text-slate-400">
                              {row.notApplicableByDesign} N/A by design
                            </span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap gap-4 pt-2 text-[11px] text-slate-600">
                    <span className="flex items-center gap-1">
                      <span className="inline-block size-2.5 rounded-sm bg-emerald-500" /> Yes
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block size-2.5 rounded-sm bg-amber-400" /> Partial
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block size-2.5 rounded-sm bg-rose-500" /> No
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block size-2.5 rounded-sm bg-slate-400" /> Unclear
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block size-2.5 rounded-sm bg-slate-500" /> N/A
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block size-2.5 rounded-sm bg-slate-200" /> Unassessed
                    </span>
                  </div>
                </div>
              </Card>
            )}

            {criteria.length > 0 && studies.length > 0 && (
              <div className="space-y-4">
                {criteria.length > 0 && (
                  <Card className="overflow-x-auto">
                    <h3 className="font-semibold">Appraisal matrix</h3>
                    {pairs.length >= 2 && (
                      <p>
                        Independent agreement across all paired judgments: {pairs.filter(([a, b]) => a === b).length}/
                        {pairs.length}
                      </p>
                    )}
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th>Study</th>
                          {criteria.map((c) => (
                            <th key={c.id} title={c.question}>
                              {c.code}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {studies.map((st) => (
                          <tr key={st.id}>
                            <th>{st.paperCode}</th>
                            {criteria.map((c) => {
                              const applicable = isQualityCriterionApplicable(c.applicableDesigns, st.studyDesign);
                              if (!applicable) {
                                return (
                                  <td key={c.id} className="bg-slate-50 p-1 text-center text-[11px] text-slate-400">
                                    N/A (design)
                                  </td>
                                );
                              }
                              const a = assessments.find((a) => a.criterionId === c.id && a.studyId === st.id);
                              return (
                                <td
                                  key={c.id}
                                  className={cn(
                                    "text-center p-1",
                                    a?.judgment === "yes"
                                      ? "bg-emerald-100"
                                      : a?.judgment === "no"
                                        ? "bg-rose-100"
                                        : a && a.judgment !== "na"
                                          ? "bg-amber-100"
                                          : "bg-slate-100",
                                  )}
                                >
                                  {a?.judgment ?? "—"}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Card>
                )}
                {(() => {
                  const concernRows = criteria
                    .map((c) => {
                      const flaggedStudies = studies.filter((st) =>
                        assessments.some(
                          (a) =>
                            a.criterionId === c.id &&
                            a.studyId === st.id &&
                            (a.judgment === "no" || a.judgment === "unclear"),
                        ),
                      );
                      if (flaggedStudies.length === 0) return null;
                      const flaggedStudyIds = new Set(flaggedStudies.map((s) => s.id));
                      const linkedFindings = findingsAll.filter((f) =>
                        findingSourcesAll.some((src) => src.findingId === f.id && flaggedStudyIds.has(src.studyId)),
                      );
                      return { criterion: c, flaggedStudies, linkedFindings };
                    })
                    .filter((x): x is NonNullable<typeof x> => Boolean(x));
                  if (concernRows.length === 0) return null;
                  return (
                    <Card className="space-y-2 border-rose-200 bg-rose-50/40">
                      <h3 className="text-sm font-semibold text-rose-950">Quality concerns &amp; affected findings</h3>
                      <p className="text-xs text-rose-900">
                        Criteria scored <strong>No</strong> or <strong>Unclear</strong> are traced to any structured findings citing those studies.
                      </p>
                      <ul className="space-y-1.5 text-xs">
                        {concernRows.map(({ criterion, flaggedStudies, linkedFindings }) => (
                          <li key={criterion.id} className="rounded border border-rose-200 bg-surface px-3 py-2">
                            <div>
                              <strong className="text-slate-900">{criterion.code}:</strong> {criterion.question} —{" "}
                              <span className="text-rose-800">
                                {flaggedStudies.map((s) => s.paperCode).join(", ")}
                              </span>
                            </div>
                            {linkedFindings.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-2 text-[11px]">
                                <span className="text-slate-500">Affected findings:</span>
                                {linkedFindings.map((f) => (
                                  <Link
                                    key={f.id}
                                    href={`${baseUrl}?view=answers#finding-${f.id}`}
                                    className="font-medium text-indigo-700 underline"
                                  >
                                    {f.title}
                                  </Link>
                                ))}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    </Card>
                  );
                })()}
                {studies.map((st) => {
                  const existingMap: Record<
                    string,
                    { judgment: QualityJudgment; note: string | null; evidenceLocation?: string | null }
                  > = {};
                  for (const a of assessments) {
                    if (a.studyId === st.id) {
                      existingMap[a.criterionId] = {
                        judgment: a.judgment,
                        note: a.note,
                        evidenceLocation: a.evidenceLocation,
                      };
                    }
                  }
                  return (
                    <Card key={st.id}>
                      <details id={"quality-" + st.id} open={studies.length <= 3}>
                        <summary className="cursor-pointer">
                          Appraise {st.paperCode}
                          {st.studyDesign ? (
                            <span className="ml-2 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800">
                              {STUDY_DESIGN_LABELS[st.studyDesign]}
                            </span>
                          ) : null}
                        </summary>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                              {st.paperCode}
                            </code>
                            <h3 className="font-semibold text-slate-900">{st.title}</h3>
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <Link
                              href={`${ctx.basePath}/library/${st.referenceId}?study=${st.id}`}
                              className="text-xs font-medium text-indigo-700 underline"
                            >
                              Open PDF reader
                            </Link>
                            {canContribute && (
                              <StudyDesignSelectForm
                                tenantSlug={ctx.tenant.slug}
                                reviewId={review.id}
                                studyId={st.id}
                                paperCode={st.paperCode}
                                studyDesign={st.studyDesign}
                              />
                            )}
                          </div>
                        </div>
                        {canContribute ? (
                          <StudyQualityForm
                            tenantSlug={ctx.tenant.slug}
                            reviewId={review.id}
                            studyId={st.id}
                            paperCode={st.paperCode}
                            studyDesign={st.studyDesign}
                            criteria={criteria}
                            existingMap={existingMap}
                          />
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                            {criteria
                              .filter((c) => isQualityCriterionApplicable(c.applicableDesigns, st.studyDesign))
                              .map((c) => {
                                const ex = existingMap[c.id];
                                return (
                                  <span key={c.id} className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                                    <strong>{c.code}:</strong> {ex ? ex.judgment.toUpperCase() : "Unassessed"}
                                  </span>
                                );
                              })}
                          </div>
                        )}
                      </details>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ---------- View 2: Interactive Taxonomy (§26) ---------- */}
        {activeView === "taxonomy" && (
          <div className="space-y-5">
            <Card className="space-y-4">
              <div>
                <h2 className="font-semibold text-slate-900">Taxonomy builder (§26)</h2>
                <p className="text-xs text-slate-600">
                  Let the taxonomy emerge from the literature you actually find. Studies can belong to multiple categories.
                </p>
              </div>
              {canContribute && (
                <AddTaxonomyNodeForm
                  tenantSlug={ctx.tenant.slug}
                  reviewId={review.id}
                  nodes={taxNodes.map((n) => ({ id: n.id, name: n.name }))}
                />
              )}

              {flatTree.length === 0 ? (
                <EmptyState>No taxonomy categories yet. Add top-level or nested categories above.</EmptyState>
              ) : (
                <ul
                  className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/40"
                  aria-label="Taxonomy tree"
                >
                  {flatTree.map(({ node, depth }) => {
                    const assignedIds = (studiesByNode.get(node.id) ?? []).filter((sid) => studyIds.includes(sid));
                    return (
                      <li
                        key={node.id}
                        style={{ paddingLeft: `${12 + depth * 22}px` }}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 pr-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {depth > 0 && <span className="text-slate-400">└─</span>}
                            <span className="font-semibold text-slate-900">{node.name}</span>
                            <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-medium text-teal-800">
                              {assignedIds.length} stud{assignedIds.length === 1 ? "y" : "ies"}
                            </span>
                            {assignedIds.map((sid) => (
                              <code
                                key={sid}
                                className="rounded bg-slate-200/70 px-1 py-0.5 text-[10px] font-semibold text-slate-700"
                              >
                                {studyCodeById.get(sid) ?? "?"}
                              </code>
                            ))}
                          </div>
                          {node.description && <p className="mt-0.5 text-[11px] text-slate-500">{node.description}</p>}
                          {canContribute && (
                            <details className="mt-1.5 text-[11px]">
                              <summary className="cursor-pointer font-medium text-indigo-700">Edit category</summary>
                              <ActionForm action={updateTaxonomyNode} className="mt-2 grid gap-2 rounded border border-slate-200 bg-surface p-2 sm:grid-cols-3">
                                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                <input type="hidden" name="reviewId" value={review.id} />
                                <input type="hidden" name="nodeId" value={node.id} />
                                <input
                                  name="name"
                                  required
                                  defaultValue={node.name}
                                  aria-label={`Edit name for category ${node.name}`}
                                  className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                                />
                                <input
                                  name="description"
                                  defaultValue={node.description ?? ""}
                                  placeholder="Description (optional)"
                                  className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                                />
                                <select
                                  name="parentId"
                                  defaultValue={node.parentId ?? ""}
                                  aria-label={`Edit parent for category ${node.name}`}
                                  className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                                >
                                  <option value="">Top level (no parent)</option>
                                  {taxNodes
                                    .filter((other) => other.id !== node.id)
                                    .map((other) => (
                                      <option key={other.id} value={other.id}>
                                        {other.name}
                                      </option>
                                    ))}
                                </select>
                                <div className="sm:col-span-3">
                                  <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">
                                    Save category
                                  </Button>
                                </div>
                              </ActionForm>
                            </details>
                          )}
                        </div>
                        {canContribute && (
                          <ActionForm action={deleteTaxonomyNode} success="Category removed">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="nodeId" value={node.id} />
                            <ConfirmButton
                              message="Remove this item and its dependent evidence? This cannot be undone."
                              type="submit"
                              variant="ghost"
                              aria-label={`Delete category ${node.name}`}
                              className="px-2 py-0.5 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              Delete
                            </ConfirmButton>
                          </ActionForm>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            {taxNodes.length > 0 && studies.length > 0 && canContribute && (
              <Card>
                <h2 className="mb-3 font-semibold text-slate-900">Assign studies to categories</h2>
                <ul className="divide-y divide-slate-100">
                  {studies.map((st) => (
                    <li key={st.id} className="py-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                          {st.paperCode}
                        </code>
                        <span className="font-medium text-slate-900">{st.title}</span>
                      </div>
                      <StudyTaxonomyForm
                        tenantSlug={ctx.tenant.slug}
                        reviewId={review.id}
                        studyId={st.id}
                        paperCode={st.paperCode}
                        nodes={taxNodes.map((n) => ({ id: n.id, name: n.name }))}
                        assignedNodeIds={nodesByStudy.get(st.id) ?? []}
                      />
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        )}

        {/* ---------- View 3: Comparison Matrix & Guardrails ---------- */}
        {activeView === "compare" && (
          <div className="space-y-5">
            <form className="flex flex-wrap items-center gap-3 text-sm">
              <input type="hidden" name="view" value="compare" />
              <input type="hidden" name="scope" value={scopeParam} />
              <select name="rq" aria-label="Filter by question" defaultValue={textParam(sp.rq)}>
                <option value="">All questions</option>
                {questions.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.code}
                  </option>
                ))}
              </select>
              <select name="theme" aria-label="Filter by theme" defaultValue={textParam(sp.theme)}>
                <option value="">All themes</option>
                {taxNodes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              {features.qualityAppraisal && (
                <label>
                  <input type="checkbox" name="sensitivity" value="yes" defaultChecked={sp.sensitivity === "yes"} /> Only fully
                  assessed, all applicable judgments yes
                </label>
              )}
              <Button type="submit">Filter comparison</Button>
            </form>
            {features.advancedExtraction && (
              <Statistics
                rows={[
                  ...activeOutcomes.filter((o) => studyIds.includes(o.studyId)),
                  ...activeExtValues.flatMap((v) => {
                    const f = extFields.find((f) => f.id === v.fieldId);
                    return studyIds.includes(v.studyId) && v.status === "extracted" && f?.fieldType === "number_unit"
                      ? [{ metric: f.label, value: v.value ?? "", conditionNote: v.conditionNote ?? "", unit: v.unit ?? "" }]
                      : [];
                  }),
                ]}
              />
            )}
            {canContribute && (
              <Card>
                <SynthesisApproachForm
                  tenantSlug={ctx.tenant.slug}
                  reviewId={review.id}
                  approach={review.synthesisApproach}
                  rationale={review.synthesisRationale}
                />
              </Card>
            )}

            {studies.length >= 2 && (
              <div
                className={cn(
                  "rounded-md border px-3 py-2.5 text-xs",
                  comparability.comparable
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-amber-200 bg-amber-50 text-amber-900",
                )}
              >
                {comparability.comparable ? (
                  <span>
                    <strong>Comparability check (Principle #10):</strong> Tagged context columns match across the compared
                    studies. Verify metric definitions before pooling quantitative outcomes.
                  </span>
                ) : (
                  <div>
                    <strong>Comparability warning (Principle #10):</strong> Compared studies differ or have missing context —
                    do not compare headline metrics as directly equivalent without noting these conditions:
                    <ul className="mt-1 list-disc pl-5">
                      {comparability.warnings.map((w) => (
                        <li key={w.fieldId}>
                          <strong>{w.fieldLabel}:</strong>{" "}
                          {w.distinctValues.length > 0 ? w.distinctValues.join(" vs. ") : "none reported"}
                          {w.missingCount > 0 ? ` (${w.missingCount} missing/NR)` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {studies.length > 0 && (
              <Card className="overflow-x-auto p-0">
                <table className="w-full min-w-[760px] divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Paper ID</th>
                      <th className="min-w-44 px-3 py-2.5 font-semibold">Title &amp; Year</th>
                      <th className="min-w-32 px-3 py-2.5 font-semibold">Taxonomy</th>
                      {extFields.map((f) => (
                        <th
                          key={f.id}
                          className={cn(
                            "min-w-32 px-3 py-2.5 font-semibold",
                            f.isComparisonContext && "bg-amber-50/70 text-amber-900",
                          )}
                        >
                          {f.label}
                          {f.isComparisonContext && <span className="ml-1 text-[10px] font-normal">(context)</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-surface">
                    {studies.map((st) => {
                      const tags = (nodesByStudy.get(st.id) ?? []).map((nid) => nodeById.get(nid)?.name).filter(Boolean);
                      return (
                        <tr key={st.id}>
                          <td className="px-3 py-2.5 align-top whitespace-nowrap">
                            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                              {st.paperCode}
                            </code>
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <div className="font-medium text-slate-900">{st.title}</div>
                            <div className="text-slate-500">{st.year ?? "—"}</div>
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            {tags.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {tags.map((t) => (
                                  <span
                                    key={t}
                                    className="rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800"
                                  >
                                    {t}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          {extFields.map((f) => {
                            const cell = valueMap.get(`${st.id}:${f.id}`);
                            const text = formatExtractionCell(cell);
                            const matchingOutcomes = !text
                              ? activeOutcomes.filter((o) => {
                                  if (o.studyId !== st.id) return false;
                                  const derivedFieldId =
                                    (o.sourceObservationId ? obsById.get(o.sourceObservationId)?.fieldId : null) ??
                                    (o.replacesExtractionValueId ? evFieldIdById.get(o.replacesExtractionValueId) : null) ??
                                    null;
                                  if (derivedFieldId) return derivedFieldId === f.id;
                                  if (o.sourceObservationId || o.replacesExtractionValueId) return false;
                                  return o.metric.trim().toLowerCase() === f.label.trim().toLowerCase();
                                })
                              : [];
                            const fallbackText = matchingOutcomes
                              .map(
                                (o) =>
                                  `${o.value}${o.unit ? ` ${o.unit}` : ""}${o.conditionNote ? ` [${o.conditionNote}]` : ""}`,
                              )
                              .join("; ");
                            return (
                              <td
                                key={f.id}
                                className={cn(
                                  "px-3 py-2.5 align-top text-slate-700",
                                  f.isComparisonContext && "bg-amber-50/30",
                                )}
                              >
                                {text || fallbackText || <span className="text-slate-300">—</span>}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            )}
          </div>
        )}

        {/* ---------- View 4: Synthesis Charts & VOSviewer Export ---------- */}
        {activeView === "charts" && (
          <div className="space-y-5">
            <div className="flex flex-wrap justify-end gap-2 print:hidden">
              <a
                href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=synthesis-svg${scopeParam === "all" ? "&scope=all" : ""}`}
                download
                className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Download Synthesis SVG{scope.suffix && ` · ${scope.label}`}
              </a>
              <a
                href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=vosviewer-csv${scopeParam === "all" ? "&scope=all" : ""}`}
                download
                className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Export VOSviewer CSV{scope.suffix && ` · ${scope.label}`}
              </a>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              <Card>
                <h2 className="mb-3 font-semibold text-slate-900">Studies by publication year</h2>
                {chartsData.byYear.length === 0 ? (
                  <EmptyState>No dated studies yet.</EmptyState>
                ) : (
                  <div className="space-y-2">
                    {chartsData.byYear.map((row) => {
                      const maxC = Math.max(1, ...chartsData.byYear.map((y) => y.count));
                      return (
                        <div key={row.year} className="flex items-center gap-3 text-xs">
                          <span className="w-12 font-medium text-slate-700">{row.year}</span>
                          <div className="h-4 flex-1 overflow-hidden rounded bg-slate-100">
                            <div style={{ width: `${(row.count / maxC) * 100}%` }} className="h-full bg-indigo-600" />
                          </div>
                          <span className="w-6 text-right font-semibold text-slate-700">{row.count}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              <Card>
                <h2 className="mb-3 font-semibold text-slate-900">Studies by taxonomy category</h2>
                {chartsData.byTaxonomy.length === 0 ? (
                  <EmptyState>No taxonomy categories defined yet.</EmptyState>
                ) : (
                  <div className="space-y-2">
                    {chartsData.byTaxonomy.map((row) => {
                      const maxC = Math.max(1, ...chartsData.byTaxonomy.map((t) => t.count));
                      return (
                        <div key={row.id} className="flex items-center gap-3 text-xs">
                          <span className="w-36 truncate font-medium text-slate-700" title={row.name}>
                            {row.name}
                          </span>
                          <div className="h-4 flex-1 overflow-hidden rounded bg-slate-100">
                            <div style={{ width: `${(row.count / maxC) * 100}%` }} className="h-full bg-teal-600" />
                          </div>
                          <span className="w-6 text-right font-semibold text-slate-700">{row.count}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>

            {chartsData.completeness.length > 0 && studies.length > 0 && (
              <Card>
                <h2 className="mb-3 font-semibold text-slate-900">
                  Reporting completeness &amp; NR matrix (n={studies.length})
                </h2>
                <div className="space-y-2">
                  {chartsData.completeness.map((c) => {
                    const total = Math.max(1, studies.length);
                    return (
                      <div key={c.fieldId} className="grid items-center gap-3 text-xs sm:grid-cols-12">
                        <span className="truncate font-medium text-slate-700 sm:col-span-4" title={c.label}>
                          {c.label}
                        </span>
                        <div className="flex h-4 overflow-hidden rounded bg-slate-100 sm:col-span-6">
                          {c.extracted > 0 && (
                            <div
                              style={{ width: `${(c.extracted / total) * 100}%` }}
                              className="bg-emerald-500"
                              title={`Extracted: ${c.extracted}`}
                            />
                          )}
                          {c.nr > 0 && (
                            <div
                              style={{ width: `${(c.nr / total) * 100}%` }}
                              className="bg-amber-400"
                              title={`NR: ${c.nr}`}
                            />
                          )}
                          {c.na > 0 && (
                            <div
                              style={{ width: `${(c.na / total) * 100}%` }}
                              className="bg-slate-500"
                              title={`N/A: ${c.na}`}
                            />
                          )}
                        </div>
                        <span className="text-right text-[11px] text-slate-500 sm:col-span-2">
                          {c.extracted} ext · {c.nr} NR
                        </span>
                      </div>
                    );
                  })}
                </div>
              </Card>
            )}
            <Card className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold text-slate-900">Final publication exports &amp; submission handoff</h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Final gated exports, PRISMA reconciliation, immutable evidence packages, and Submissions handoff live in
                  Reporting &amp; PRISMA. Working SVG and VOSviewer exports remain available above.
                </p>
              </div>
              <Link
                href={`${ctx.basePath}/reviews/${review.id}/reporting`}
                className="rounded-md bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Open Reporting &amp; PRISMA →
              </Link>
            </Card>
          </div>
        )}
        <StageFooter step="synthesis" />
      </div>
    </>
  );
}
