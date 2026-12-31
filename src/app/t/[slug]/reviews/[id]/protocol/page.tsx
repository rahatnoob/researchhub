// =============================================================
// 10-SECTION STRUCTURED PROTOCOL BUILDER & READINESS GATE
// (/t/[slug]/reviews/[id]/protocol)
// Screens 9 & 9A: Builder | Readiness | Preview | History
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  projects,
  reviewCriteria,
  reviewExtractionFields,
  reviewGaps,
  reviewObjectives,
  reviewProtocolChanges,
  reviewProtocolImports,
  reviewQuestions,
  reviewSearches,
  users,
} from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { getTenantReviewAccess } from "@/lib/reviews";
import { fullDateTime } from "@/lib/dates";
import { summarizeProtocolImport } from "@/lib/protocol-import";
import { evaluateLegacyProtocolUpgrade, evaluateProtocolReadiness } from "@/lib/protocol-readiness";
import { loadReviewPipelineProgress } from "@/lib/review-progress-server";
import { EXTRACTION_VERIFICATION_LABELS, SCREENING_MODE_LABELS, nextSequenceCode, resolveReviewFeatures } from "@/lib/review-templates";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { EditDisclosure } from "@/components/edit-disclosure";
import { PrintButton } from "@/components/print-button";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, FilterLinks, cn, formatDate } from "@/components/ui";
import {
  acknowledgeProtocolAmendments,
  deleteCriterion,
  deleteResearchObjective,
  deleteResearchQuestion,
  lockProtocol,
  updateCriterion,
  updateResearchObjective,
  updateResearchQuestion,
} from "../actions";
import { ReviewHeader } from "../review-header";
import { StageFooter } from "../stage-footer";
import { AddResearchObjectiveForm, AddResearchQuestionForm, ScopeFrameworkForm } from "../topic-workbench";
import { AddCriterionForm, ProtocolDetailsForm } from "./protocol-forms";

export const metadata = { title: "Review protocol" };

export default async function ReviewProtocolPage(props: PageProps<"/t/[slug]/reviews/[id]/protocol">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  const isLocked = !!review.protocolLockedAt;
  const canEditProtocol = isLocked ? canManage : canContribute;
  const sp = await props.searchParams;
  const viewParam = textParam(sp.view);
  const activeView = ["builder", "readiness", "preview", "history"].includes(viewParam) ? viewParam : "builder";

  const [
    ros,
    rqs,
    criteria,
    changes,
    gaps,
    [{ n: extractionFieldsCount }],
    [{ n: searchesCount }],
    draftImports,
    [linkedProject],
    [approver],
    [locker],
    pipeline,
  ] = await Promise.all([
    db.select().from(reviewObjectives).where(eq(reviewObjectives.reviewId, review.id)).orderBy(asc(reviewObjectives.position)),
    db.select().from(reviewQuestions).where(eq(reviewQuestions.reviewId, review.id)).orderBy(asc(reviewQuestions.position)),
    db
      .select()
      .from(reviewCriteria)
      .where(eq(reviewCriteria.reviewId, review.id))
      .orderBy(asc(reviewCriteria.position), asc(reviewCriteria.createdAt)),
    db
      .select({
        id: reviewProtocolChanges.id,
        section: reviewProtocolChanges.section,
        whatChanged: reviewProtocolChanges.whatChanged,
        rationale: reviewProtocolChanges.rationale,
        createdAt: reviewProtocolChanges.createdAt,
        actorName: users.name,
      })
      .from(reviewProtocolChanges)
      .leftJoin(users, eq(reviewProtocolChanges.changedById, users.id))
      .where(eq(reviewProtocolChanges.reviewId, review.id))
      .orderBy(desc(reviewProtocolChanges.createdAt)),
    db
      .select({ id: reviewGaps.id, title: reviewGaps.title })
      .from(reviewGaps)
      .where(and(eq(reviewGaps.reviewId, review.id), eq(reviewGaps.tenantId, ctx.tenant.id)))
      .orderBy(asc(reviewGaps.position)),
    db
      .select({ n: count() })
      .from(reviewExtractionFields)
      .where(and(eq(reviewExtractionFields.reviewId, review.id), eq(reviewExtractionFields.tenantId, ctx.tenant.id))),
    db
      .select({ n: count() })
      .from(reviewSearches)
      .where(and(eq(reviewSearches.reviewId, review.id), eq(reviewSearches.tenantId, ctx.tenant.id))),
    db
      .select({ id: reviewProtocolImports.id, status: reviewProtocolImports.status, items: reviewProtocolImports.items })
      .from(reviewProtocolImports)
      .where(and(eq(reviewProtocolImports.reviewId, review.id), eq(reviewProtocolImports.tenantId, ctx.tenant.id))),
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

  const inclusion = criteria.filter((c) => c.kind === "inclusion");
  const exclusion = criteria.filter((c) => c.kind === "exclusion");
  const unverifiedCriticalImportCount = draftImports
    .filter((d) => d.status !== "applied")
    .reduce((sum, d) => sum + summarizeProtocolImport(d.items).criticalPending, 0);

  const readinessInput = {
    topic: review.topic,
    objective: review.objective,
    objectivesCount: ros.length,
    questions: rqs,
    inclusionCount: inclusion.length,
    exclusionCount: exclusion.length,
    searchStrategyNotes: review.searchStrategyNotes,
    plannedDatabases: review.plannedDatabases,
    screeningMode: review.screeningMode,
    qualityPlan: review.qualityPlan,
    qualityJustification: review.qualityJustification,
    synthesisPlan: review.synthesisPlan,
    synthesisRationale: review.synthesisRationale,
    extractionFieldsCount,
    searchesCount,
    topicApprovedAt: review.topicApprovedAt,
    registryName: review.registryName,
    registryId: review.registryId,
    registryUrl: review.registryUrl,
    unverifiedCriticalImportCount,
  };
  const readiness = evaluateProtocolReadiness(readinessInput);
  const legacyUpgrade = isLocked ? evaluateLegacyProtocolUpgrade(readinessInput) : null;
  const baseProtocolUrl = `${ctx.basePath}/reviews/${review.id}/protocol`;
  const reviewRootUrl = `${ctx.basePath}/reviews/${review.id}`;
  const nextRoCode = nextSequenceCode("RO", ros);
  const nextRqCode = nextSequenceCode("RQ", rqs);
  const hasUnreviewedAmendment = Boolean(pipeline?.summary.hasUnreviewedAmendment);
  const latestAmendment = pipeline?.summary.latestAmendment ?? null;

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="protocol"
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <FilterLinks
            label="Protocol views"
            items={[
              { href: `${baseProtocolUrl}?view=builder`, label: "Builder", active: activeView === "builder" },
              {
                href: `${baseProtocolUrl}?view=readiness`,
                label: `Readiness (${readiness.requiredPassed}/${readiness.requiredTotal})`,
                active: activeView === "readiness",
              },
              { href: `${baseProtocolUrl}?view=preview`, label: "Preview", active: activeView === "preview" },
              { href: `${baseProtocolUrl}?view=history`, label: `History (${changes.length})`, active: activeView === "history" },
            ]}
          />
          <Link
            href={`${baseProtocolUrl}/import`}
            className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-slate-50"
          >
            {unverifiedCriticalImportCount > 0
              ? `Verify imported protocol (${unverifiedCriticalImportCount} pending)`
              : "Import protocol"}
          </Link>
        </div>

        {/* ---------- Lock banner & readiness summary ---------- */}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold text-slate-900">
                  {isLocked ? "Formal protocol is locked" : "Draft protocol (not locked yet)"}
                </h2>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    isLocked ? "bg-indigo-50 text-indigo-700" : "bg-amber-50 text-amber-800",
                  )}
                >
                  {isLocked ? "🔒 Locked" : "● Draft"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                {isLocked
                  ? `Locked on ${formatDate(review.protocolLockedAt!)}. Every subsequent edit to scope, RQs, criteria, or protocol details requires a logged rationale.`
                  : `${readiness.requiredPassed} of ${readiness.requiredTotal} required checks complete before formal locking.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <PrintButton />
              {canManage && !isLocked && (
                <ActionForm action={lockProtocol} success="Protocol locked">
                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                  <input type="hidden" name="reviewId" value={review.id} />
                  <SubmitButton pendingText="Locking...">Lock protocol</SubmitButton>
                </ActionForm>
              )}
            </div>
          </div>

          {legacyUpgrade?.isLegacyGap && (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <strong>Guided upgrade checklist (non-blocking):</strong> This protocol was locked under an earlier
              version. Your lock, decisions, and extracted evidence are preserved. Before final publication exports,
              consider completing:{" "}
              {legacyUpgrade.missingItems.map((m) => m.label).join(", ")}.
            </div>
          )}

          {isLocked && latestAmendment && (
            <div
              id="amendment-review"
              className={cn(
                "mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-xs",
                hasUnreviewedAmendment
                  ? "border-amber-300 bg-amber-50 text-amber-950"
                  : "border-emerald-200 bg-emerald-50/70 text-emerald-900",
              )}
            >
              <div>
                {hasUnreviewedAmendment ? (
                  <>
                    <strong>Amendment impact review required:</strong> Post-lock change in{" "}
                    <strong>{latestAmendment.section}</strong> ({formatDate(new Date(latestAmendment.createdAtIso))}).
                    Check downstream searches, screening, extraction, and synthesis before acknowledging.
                  </>
                ) : (
                  <>
                    <strong>Amendment impact acknowledged:</strong> Latest change ({latestAmendment.section}) reviewed
                    {pipeline?.amendmentReviewedByName ? ` by ${pipeline.amendmentReviewedByName}` : ""}
                    {review.amendmentReviewedAt ? ` on ${formatDate(review.amendmentReviewedAt)}` : ""}.
                  </>
                )}
              </div>
              {hasUnreviewedAmendment && canContribute && (
                <ActionForm action={acknowledgeProtocolAmendments} success="Amendment impact review acknowledged">
                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                  <input type="hidden" name="reviewId" value={review.id} />
                  <SubmitButton variant="secondary" className="px-3 py-1 text-xs">
                    Acknowledge amendment impact
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
          )}

          {review.screeningMode === "single" && (
            <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Single-reviewer screening selected: remember to acknowledge this limitation transparently in your
              manuscript&apos;s Methodology section (§22).
            </p>
          )}
        </Card>

        {activeView === "readiness" && (
          <Card className="space-y-5">
            <div>
              <h2 className="font-semibold text-slate-900">Protocol readiness checklist</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Required checks are enforced identically across Beginner and Advanced modes before locking.
              </p>
            </div>
            {(
              [
                ["Required before locking", readiness.required, "bg-rose-50 text-rose-700"],
                ["Recommended", readiness.recommended, "bg-amber-50 text-amber-800"],
                ["Optional", readiness.optional, "bg-slate-100 text-slate-600"],
              ] as const
            ).map(([heading, items, badge]) => (
              <div key={heading} className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-slate-600 uppercase">{heading}</h3>
                <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {items.map((check) => (
                    <li key={check.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {check.passed ? "✓" : "○"} {check.section} · {check.label}
                          </span>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                              check.passed ? "bg-emerald-50 text-emerald-800" : badge,
                            )}
                          >
                            {check.passed ? "Ready" : check.severity}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-500">{check.detail}</p>
                      </div>
                      <Link href={`${reviewRootUrl}${check.href}`} className="font-medium text-indigo-700 hover:underline">
                        Open →
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Card>
        )}

        {(activeView === "builder" || activeView === "preview") && (
          <>
            {/* ---------- 01 Scope, Framework & Research Objectives ---------- */}
            <div id="section-01" className="scroll-mt-4">
              <Card className="space-y-5">
                <div>
                  <h2 className="font-semibold text-slate-900">01 · Review objectives &amp; scope</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Define your core topic, framework (PICOC/PCC/PICO/PECO/SPIDER), overall objective, and specific ROs directly in the protocol.
                  </p>
                </div>

                {activeView === "builder" && canEditProtocol ? (
                  <ScopeFrameworkForm
                    tenantSlug={ctx.tenant.slug}
                    review={review}
                    areas={ctx.tenant.researchAreas}
                    showTopicCoaching={features.topicCoaching}
                  />
                ) : (
                  <dl className="grid gap-4 text-sm md:grid-cols-2">
                    <div>
                      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">Primary topic</dt>
                      <dd className="mt-0.5 text-slate-800">{review.topic}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">Objective</dt>
                      <dd className="mt-0.5 text-slate-800">{review.objective || "Not specified yet."}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">Framework &amp; Screening</dt>
                      <dd className="mt-0.5 text-slate-800">
                        {review.frameworkType.toUpperCase()} · {SCREENING_MODE_LABELS[review.screeningMode].label}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">Extraction verification</dt>
                      <dd className="mt-0.5 text-slate-800">
                        {EXTRACTION_VERIFICATION_LABELS[review.extractionVerificationMode].label}
                      </dd>
                    </div>
                  </dl>
                )}

                <div className="border-t border-slate-100 pt-4">
                  <h3 className="text-sm font-semibold text-slate-900">Research objectives ({ros.length})</h3>
                  {ros.length === 0 ? (
                    <div className="my-3">
                      <EmptyState>No specific research objectives yet. Add ROs to pair with your research questions.</EmptyState>
                    </div>
                  ) : (
                    <ul className="my-3 space-y-2.5 text-sm" aria-label="Research objectives">
                      {ros.map((ro) => (
                        <li key={ro.id} className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/40 p-3.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <span className="mr-2 inline-flex rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">
                                {ro.code}:
                              </span>
                              <span className="leading-relaxed text-slate-800">{ro.objective}</span>
                            </div>
                            {activeView === "builder" && canEditProtocol && (
                              <ActionForm action={deleteResearchObjective} className="flex flex-wrap items-center gap-2 print:hidden">
                                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                <input type="hidden" name="reviewId" value={review.id} />
                                <input type="hidden" name="objectiveId" value={ro.id} />
                                {isLocked && (
                                  <input
                                    type="text"
                                    name="changeRationale"
                                    required
                                    placeholder="Rationale"
                                    aria-label={`Rationale to remove ${ro.code}`}
                                    className="w-32 rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                                  />
                                )}
                                <ConfirmButton
                                  variant="ghost"
                                  className="px-2 py-1 text-xs !text-rose-600 hover:!bg-rose-50 hover:!text-rose-700"
                                  message={`Remove ${ro.code}?`}
                                >
                                  Remove
                                </ConfirmButton>
                              </ActionForm>
                            )}
                          </div>
                          {activeView === "builder" && canEditProtocol && (
                            <EditDisclosure
                              label={`Edit ${ro.code}`}
                              className="group text-xs print:hidden"
                              summaryClassName="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-slate-50 group-open:border-indigo-300 group-open:bg-indigo-50 group-open:text-indigo-700 [&::-webkit-details-marker]:hidden"
                            >
                              <ActionForm
                                key={ro.objective}
                                action={updateResearchObjective}
                                closeDetails
                                className="mt-2.5 space-y-3 rounded-lg border border-slate-200 bg-surface p-3.5 shadow-xs"
                              >
                                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                <input type="hidden" name="reviewId" value={review.id} />
                                <input type="hidden" name="objectiveId" value={ro.id} />
                                <div>
                                  <label htmlFor={`ro-edit-${ro.id}`} className="mb-1 block text-xs font-medium text-slate-700">
                                    Objective text
                                  </label>
                                  <textarea
                                    id={`ro-edit-${ro.id}`}
                                    name="objective"
                                    rows={2}
                                    required
                                    defaultValue={ro.objective}
                                    aria-label={`Edit ${ro.code} objective`}
                                    className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                                  />
                                </div>
                                {isLocked && (
                                  <div>
                                    <label htmlFor={`ro-rat-${ro.id}`} className="mb-1 block text-xs font-medium text-slate-700">
                                      Amendment rationale (required — protocol is locked)
                                    </label>
                                    <input
                                      id={`ro-rat-${ro.id}`}
                                      name="changeRationale"
                                      required
                                      placeholder="Explain why this objective is changing after lock."
                                      aria-label={`Rationale to edit ${ro.code}`}
                                      className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                                    />
                                  </div>
                                )}
                                <SubmitButton className="px-3 py-1.5 text-xs" pendingText="Saving...">
                                  Save {ro.code}
                                </SubmitButton>
                              </ActionForm>
                            </EditDisclosure>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {activeView === "builder" && canEditProtocol && (
                    <div className="print:hidden">
                      <AddResearchObjectiveForm
                        tenantSlug={ctx.tenant.slug}
                        reviewId={review.id}
                        nextCode={nextRoCode}
                        isLocked={isLocked}
                      />
                    </div>
                  )}
                </div>
              </Card>
            </div>

            {/* ---------- 02 Research questions & evidence plans ---------- */}
            <div id="section-02" className="scroll-mt-4">
              <Card className="space-y-4">
                <div>
                  <h2 className="font-semibold text-slate-900">02 · Research questions &amp; evidence plans ({rqs.length})</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Every research question requires an evidence plan before locking the formal protocol.
                  </p>
                </div>
                {rqs.length === 0 ? (
                  <EmptyState>No research questions yet. Add at least 1 RQ below.</EmptyState>
                ) : (
                  <ul className="space-y-3" aria-label="Research questions">
                    {rqs.map((rq) => {
                      const linkedGaps = gaps.filter((g) => (rq.gapIds ?? []).includes(g.id));
                      return (
                        <li key={rq.id} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/40 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex rounded bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                                {rq.code}:
                              </span>
                              {rq.evidencePlan ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                                  ✓ Evidence plan
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                  ⚠ No evidence plan
                                </span>
                              )}
                            </div>
                            {activeView === "builder" && canEditProtocol && (
                              <ActionForm action={deleteResearchQuestion} className="flex flex-wrap items-center gap-2 print:hidden">
                                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                <input type="hidden" name="reviewId" value={review.id} />
                                <input type="hidden" name="questionId" value={rq.id} />
                                {isLocked && (
                                  <input
                                    type="text"
                                    name="changeRationale"
                                    required
                                    placeholder="Rationale"
                                    aria-label={`Rationale to remove ${rq.code}`}
                                    className="w-32 rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                                  />
                                )}
                                <ConfirmButton
                                  variant="ghost"
                                  className="px-2 py-1 text-xs !text-rose-600 hover:!bg-rose-50 hover:!text-rose-700"
                                  message={`Remove ${rq.code}?`}
                                >
                                  Remove
                                </ConfirmButton>
                              </ActionForm>
                            )}
                          </div>

                          <p className="text-sm leading-relaxed font-medium text-slate-900">{rq.question}</p>

                          {rq.evidencePlan ? (
                            <div className="rounded-md border border-emerald-200/70 bg-emerald-50/50 px-3 py-2 text-xs text-slate-800">
                              <span className="font-semibold text-emerald-800">Evidence plan:</span>{" "}
                              <span className="whitespace-pre-wrap">{rq.evidencePlan}</span>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-500">
                              Required before locking — describe the data, metrics, or study characteristics that will answer {rq.code}.
                            </p>
                          )}

                          {linkedGaps.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-medium text-slate-500">Linked gaps:</span>
                              {linkedGaps.map((g) => (
                                <span
                                  key={g.id}
                                  className="inline-flex max-w-64 truncate rounded-full border border-slate-200 bg-surface px-2 py-0.5 text-[11px] text-slate-700"
                                >
                                  {g.title}
                                </span>
                              ))}
                            </div>
                          )}

                          {activeView === "builder" && canEditProtocol && (
                            <EditDisclosure
                              label={rq.evidencePlan ? "Edit question & evidence plan" : "Edit question / Add evidence plan"}
                              className="group print:hidden"
                              summaryClassName="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-slate-50 group-open:border-indigo-300 group-open:bg-indigo-50 group-open:text-indigo-700 [&::-webkit-details-marker]:hidden"
                            >
                              <ActionForm
                                key={`${rq.question}:${rq.evidencePlan ?? ""}:${(rq.gapIds ?? []).join(",")}`}
                                action={updateResearchQuestion}
                                closeDetails
                                className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-surface p-4 shadow-xs"
                              >
                                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                <input type="hidden" name="reviewId" value={review.id} />
                                <input type="hidden" name="questionId" value={rq.id} />
                                {gaps.length > 0 && <input type="hidden" name="updateGapIds" value="1" />}
                                <div>
                                  <label htmlFor={`rq-edit-${rq.id}`} className="mb-1 block text-xs font-medium text-slate-700">
                                    Research question
                                  </label>
                                  <textarea
                                    id={`rq-edit-${rq.id}`}
                                    name="question"
                                    rows={2}
                                    required
                                    aria-label={`Edit question text for ${rq.code}`}
                                    defaultValue={rq.question}
                                    className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                                  />
                                </div>
                                <div>
                                  <label htmlFor={`rq-ep-${rq.id}`} className="mb-1 block text-xs font-medium text-slate-700">
                                    Evidence plan <span className="font-normal text-slate-500">(required before locking)</span>
                                  </label>
                                  <textarea
                                    id={`rq-ep-${rq.id}`}
                                    name="evidencePlan"
                                    rows={3}
                                    aria-label={`Evidence plan for ${rq.code}`}
                                    defaultValue={rq.evidencePlan ?? ""}
                                    placeholder="What data, metrics, or study characteristics will answer this RQ?"
                                    className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                                  />
                                </div>
                                {gaps.length > 0 && (
                                  <fieldset className="space-y-1.5">
                                    <legend className="text-xs font-medium text-slate-700">Linked research gaps</legend>
                                    <div className="flex flex-wrap gap-2">
                                      {gaps.map((g) => (
                                        <label
                                          key={g.id}
                                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700"
                                        >
                                          <input
                                            type="checkbox"
                                            name="gapIds"
                                            value={g.id}
                                            defaultChecked={(rq.gapIds ?? []).includes(g.id)}
                                            className="size-3.5 accent-indigo-600"
                                          />
                                          <span className="max-w-60 truncate">{g.title}</span>
                                        </label>
                                      ))}
                                    </div>
                                  </fieldset>
                                )}
                                {isLocked && (
                                  <div>
                                    <label htmlFor={`rq-rat-${rq.id}`} className="mb-1 block text-xs font-medium text-slate-700">
                                      Amendment rationale (required — protocol is locked)
                                    </label>
                                    <input
                                      id={`rq-rat-${rq.id}`}
                                      name="changeRationale"
                                      required
                                      placeholder="Explain why this RQ or evidence plan is changing after lock."
                                      aria-label={`Rationale to edit question ${rq.code}`}
                                      className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                                    />
                                  </div>
                                )}
                                <SubmitButton className="px-3 py-1.5 text-xs" pendingText="Saving...">
                                  Save question
                                </SubmitButton>
                              </ActionForm>
                            </EditDisclosure>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {gaps.length > 0 && (
                  <p className="text-xs text-slate-500">
                    {gaps.length} candidate/assessed gap{gaps.length === 1 ? "" : "s"} recorded in Exploration.
                  </p>
                )}
                {activeView === "builder" && canEditProtocol && (
                  <div className="print:hidden">
                    <AddResearchQuestionForm
                      tenantSlug={ctx.tenant.slug}
                      reviewId={review.id}
                      nextCode={nextRqCode}
                      isLocked={isLocked}
                      gaps={gaps}
                    />
                  </div>
                )}
              </Card>
            </div>

            {/* ---------- 03 Inclusion & Exclusion Criteria ---------- */}
            <div id="section-03" className="grid gap-6 lg:grid-cols-2">
              <CriteriaCard
                title={`03 · Inclusion criteria (${inclusion.length})`}
                kind="inclusion"
                items={inclusion}
                tenantSlug={ctx.tenant.slug}
                reviewId={review.id}
                isLocked={isLocked}
                canEdit={activeView === "builder" && canEditProtocol}
                nextCode={nextSequenceCode("IC", inclusion)}
              />
              <CriteriaCard
                title={`03 · Exclusion criteria (${exclusion.length})`}
                kind="exclusion"
                items={exclusion}
                tenantSlug={ctx.tenant.slug}
                reviewId={review.id}
                isLocked={isLocked}
                canEdit={activeView === "builder" && canEditProtocol}
                nextCode={nextSequenceCode("EC", exclusion)}
              />
            </div>
          </>
        )}

        {(activeView === "builder" || activeView === "preview" || activeView === "history") && (
          <Card>
            <h2 className="font-semibold">Protocol record</h2>
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              {Object.entries({
                ...review.frameworkData,
                registration: [review.registryName, review.registryId, review.registryUrl].filter(Boolean).join(" · "),
                searchStrategy: review.searchStrategyNotes,
                plannedDatabases: review.plannedDatabases,
                extractionPlan: review.extractionPlan,
                qualityPlan: review.qualityPlan,
                qualityJustification: review.qualityJustification,
                synthesisPlan: review.synthesisPlan,
              })
                .filter(([, value]) => value)
                .map(([key, value]) => (
                  <div key={key}>
                    <dt className="font-medium capitalize">{key.replace(/[A-Z]/g, (m) => " " + m.toLowerCase())}</dt>
                    <dd className="whitespace-pre-wrap break-words text-slate-600">{value}</dd>
                  </div>
                ))}
            </dl>
            {review.protocolSnapshot ? (
              <details className="mt-4" open={activeView === "history"}>
                <summary className="cursor-pointer font-medium text-indigo-700">Original protocol v1.0</summary>
                <dl data-testid="protocol-baseline" className="mt-3 grid gap-3 rounded bg-slate-50 p-4 text-sm sm:grid-cols-2">
                  {Object.entries(review.protocolSnapshot).map(([key, value]) => (
                    <div key={key} className="break-words">
                      <dt className="font-semibold capitalize">{key.replace(/[A-Z]/g, (m) => " " + m.toLowerCase())}</dt>
                      <dd className="whitespace-pre-wrap">
                        {Array.isArray(value) ? (
                          <ul className="list-inside list-disc">
                            {value.map((item, i) => (
                              <li key={i}>
                                {typeof item === "string"
                                  ? item
                                  : [item.code, item.question ?? item.description, item.domain, item.applicability]
                                      .filter(Boolean)
                                      .join(" · ")}
                              </li>
                            ))}
                          </ul>
                        ) : value && typeof value === "object" ? (
                          Object.entries(value)
                            .filter(([, term]) => term)
                            .map(([field, term]) => (
                              <p key={field} className="capitalize">
                                {field} · <span className="normal-case">{String(term)}</span>
                              </p>
                            ))
                        ) : (
                          String(value || "—")
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            ) : (
              isLocked && <p className="mt-2 text-xs">This protocol was locked before snapshots were available.</p>
            )}
          </Card>
        )}

        {activeView === "builder" && (
          <Card className="print:hidden">
            <h2 className="mb-4 font-semibold text-slate-900">04–10 · Methodology details &amp; registry</h2>
            {canEditProtocol ? (
              <ProtocolDetailsForm tenantSlug={ctx.tenant.slug} review={review} />
            ) : (
              <p className="text-xs text-slate-600">
                {isLocked
                  ? "Protocol is locked — only review managers can submit formal protocol amendments."
                  : "Read-only access — protocol details cannot be edited."}
              </p>
            )}
          </Card>
        )}

        {/* ---------- Immutable Change Log (§18) ---------- */}
        {(isLocked || changes.length > 0) && (activeView === "builder" || activeView === "history") && (
          <Card>
            <h2 className="font-semibold text-slate-900">Protocol change log ({changes.length})</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Every change made after locking the protocol is permanently recorded here with its rationale.
            </p>
            {changes.length === 0 ? (
              <div className="mt-3">
                <EmptyState>No protocol locks or amendments recorded yet.</EmptyState>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100" aria-label="Protocol change log">
                {changes.map((ch) => (
                  <li key={ch.id} className="py-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {ch.section}
                        </span>
                        <span className="font-medium text-slate-900">
                          <span className="whitespace-pre-wrap">{ch.whatChanged}</span>
                        </span>
                      </div>
                      <time
                        dateTime={ch.createdAt.toISOString()}
                        title={fullDateTime(ch.createdAt)}
                        className="text-xs text-slate-500"
                      >
                        {formatDate(ch.createdAt)}
                      </time>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      <span className="font-medium">Rationale:</span> {ch.rationale}
                      {ch.actorName && <span className="text-slate-400"> · {ch.actorName}</span>}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        <StageFooter step="protocol" />
      </div>
    </>
  );
}

function CriteriaCard({
  title,
  kind,
  items,
  tenantSlug,
  reviewId,
  isLocked,
  canEdit,
  nextCode,
}: {
  title: string;
  kind: "inclusion" | "exclusion";
  items: { id: string; code: string; description: string; domain: string | null; applicability: string | null }[];
  tenantSlug: string;
  reviewId: string;
  isLocked: boolean;
  canEdit: boolean;
  nextCode: string;
}) {
  return (
    <Card>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      {items.length === 0 ? (
        <div className="my-3">
          <EmptyState>No {kind} criteria yet.</EmptyState>
        </div>
      ) : (
        <ul className="my-3 space-y-2.5" aria-label={title}>
          {items.map((c) => (
            <li key={c.id} className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/40 p-3.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span
                    className={
                      kind === "inclusion"
                        ? "mr-2 inline-flex rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold text-emerald-800"
                        : "mr-2 inline-flex rounded bg-rose-50 px-1.5 py-0.5 text-xs font-semibold text-rose-700"
                    }
                  >
                    {c.code}
                  </span>
                  <span className="leading-relaxed text-slate-800">{c.description}</span>
                  <p className="mt-1 text-xs text-slate-500">{[c.domain, c.applicability].filter(Boolean).join(" · ")}</p>
                </div>
                {canEdit && (
                  <ActionForm action={deleteCriterion} className="flex flex-wrap items-center gap-2 print:hidden">
                    <input type="hidden" name="tenantSlug" value={tenantSlug} />
                    <input type="hidden" name="reviewId" value={reviewId} />
                    <input type="hidden" name="criterionId" value={c.id} />
                    {isLocked && (
                      <input
                        type="text"
                        name="changeRationale"
                        required
                        placeholder="Rationale"
                        aria-label={`Rationale to remove ${c.code}`}
                        className="w-32 rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                      />
                    )}
                    <ConfirmButton
                      variant="ghost"
                      className="px-2 py-1 text-xs !text-rose-600 hover:!bg-rose-50 hover:!text-rose-700"
                      message={`Remove ${c.code}?`}
                    >
                      Remove
                    </ConfirmButton>
                  </ActionForm>
                )}
              </div>
              {canEdit && (
                <EditDisclosure
                  label={`Edit ${c.code}`}
                  className="group text-xs print:hidden"
                  summaryClassName="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:bg-slate-50 group-open:border-indigo-300 group-open:bg-indigo-50 group-open:text-indigo-700 [&::-webkit-details-marker]:hidden"
                >
                  <ActionForm
                    key={`${c.description}:${c.domain ?? ""}:${c.applicability ?? ""}`}
                    action={updateCriterion}
                    closeDetails
                    className="mt-2.5 space-y-3 rounded-lg border border-slate-200 bg-surface p-3.5 shadow-xs"
                  >
                    <input type="hidden" name="tenantSlug" value={tenantSlug} />
                    <input type="hidden" name="reviewId" value={reviewId} />
                    <input type="hidden" name="criterionId" value={c.id} />
                    <div>
                      <label htmlFor={`crit-desc-${c.id}`} className="mb-1 block text-xs font-medium text-slate-700">
                        Criterion description
                      </label>
                      <textarea
                        id={`crit-desc-${c.id}`}
                        name="description"
                        rows={2}
                        required
                        defaultValue={c.description}
                        aria-label={`Description for ${c.code}`}
                        className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        name="domain"
                        defaultValue={c.domain ?? ""}
                        placeholder="Domain (optional)"
                        aria-label={`Domain for ${c.code}`}
                        className="min-w-36 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900 shadow-xs focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                      />
                      <select
                        name="applicability"
                        defaultValue={c.applicability ?? "Both stages"}
                        aria-label={`Stage for ${c.code}`}
                        className="rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900 shadow-xs focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                      >
                        <option value="Both stages">Both stages</option>
                        <option value="Title and abstract">Title and abstract</option>
                        <option value="Full text">Full text</option>
                      </select>
                    </div>
                    {isLocked && (
                      <div>
                        <label htmlFor={`crit-rat-${c.id}`} className="mb-1 block text-xs font-medium text-slate-700">
                          Amendment rationale (required — protocol is locked)
                        </label>
                        <input
                          id={`crit-rat-${c.id}`}
                          name="changeRationale"
                          required
                          placeholder="Explain why this criterion is changing after lock."
                          aria-label={`Rationale to edit ${c.code}`}
                          className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
                        />
                      </div>
                    )}
                    <SubmitButton className="px-3 py-1.5 text-xs" pendingText="Saving...">
                      Save {c.code}
                    </SubmitButton>
                  </ActionForm>
                </EditDisclosure>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="print:hidden">
          <AddCriterionForm
            tenantSlug={tenantSlug}
            reviewId={reviewId}
            kind={kind}
            nextCode={nextCode}
            isLocked={isLocked}
          />
        </div>
      )}
    </Card>
  );
}
