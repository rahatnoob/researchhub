// =============================================================
// REPORTING, PRISMA RECONCILIATION, EXTERNAL MANUSCRIPT VERSIONS,
// IMMUTABLE EVIDENCE PACKAGES & SUBMISSIONS HANDOFF
// (/t/[slug]/reviews/[id]/reporting — Release 7, Screens 19 & 20)
// Always available regardless of optional manuscriptWorkspace flag.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  projects,
  reviewDecisions,
  reviewEvidencePackages,
  reviewExternalManuscripts,
  reviewQualityAssessments,
  reviewQualityCriteria,
  reviewReportingLocations,
  submissions,
  users,
  venues,
} from "@/db/schema";
import { loadReviewFinalExportReadiness } from "@/lib/export-readiness";
import { PRISMA_2020_ITEMS } from "@/lib/prisma";
import { computePrismaEvidenceAvailability } from "@/lib/reporting";
import { loadReviewPipelineProgress } from "@/lib/review-progress-server";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Button, Card, EmptyState, ProgressBar, cn, formatDate } from "@/components/ui";
import { SubmitButton } from "@/components/submit-button";
import {
  confirmReportingReady,
  deleteExternalManuscript,
  savePrismaExceptionNote,
  updateExternalManuscript,
} from "./actions";
import { ReviewHeader } from "../review-header";
import { StageFooter } from "../stage-footer";
import {
  CreateEvidencePackageForm,
  RegisterExternalManuscriptForm,
  ReportingLocationRow,
  SubmissionHandoffCard,
} from "./reporting-workbench";

export const metadata = { title: "Reporting & PRISMA" };

export default async function ReviewReportingPage(props: PageProps<"/t/[slug]/reviews/[id]/reporting">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute, canManage, canCreateSubmissions } = access;
  const sp = await props.searchParams;
  const msParam = textParam(sp.ms);

  const [
    evalRes,
    manuscripts,
    packages,
    qCriteria,
    qAssessments,
    tenantVenues,
    [linkedProject],
    [linkedSubmission],
    latestDecisionRows,
    [approver],
    [locker],
    pipeline,
  ] = await Promise.all([
    loadReviewFinalExportReadiness(ctx.tenant.id, review),
    db
      .select()
      .from(reviewExternalManuscripts)
      .where(and(eq(reviewExternalManuscripts.tenantId, ctx.tenant.id), eq(reviewExternalManuscripts.reviewId, review.id)))
      .orderBy(asc(reviewExternalManuscripts.versionNumber)),
    db
      .select()
      .from(reviewEvidencePackages)
      .where(and(eq(reviewEvidencePackages.tenantId, ctx.tenant.id), eq(reviewEvidencePackages.reviewId, review.id)))
      .orderBy(desc(reviewEvidencePackages.packageNumber)),
    db
      .select({ id: reviewQualityCriteria.id })
      .from(reviewQualityCriteria)
      .where(and(eq(reviewQualityCriteria.tenantId, ctx.tenant.id), eq(reviewQualityCriteria.reviewId, review.id))),
    db
      .select({ id: reviewQualityAssessments.id })
      .from(reviewQualityAssessments)
      .where(and(eq(reviewQualityAssessments.tenantId, ctx.tenant.id), eq(reviewQualityAssessments.reviewId, review.id))),
    db
      .select({ id: venues.id, name: venues.name })
      .from(venues)
      .where(eq(venues.tenantId, ctx.tenant.id))
      .orderBy(asc(venues.name)),
    review.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, review.projectId))
      : Promise.resolve([]),
    review.submissionId
      ? db
          .select({ id: submissions.id, title: submissions.title, status: submissions.status })
          .from(submissions)
          .where(
            and(
              eq(submissions.id, review.submissionId),
              eq(submissions.groupId, review.groupId),
              eq(submissions.tenantId, ctx.tenant.id),
            ),
          )
      : Promise.resolve([]),
    review.submissionId
      ? db
          .select({ round: reviewDecisions.round, decision: reviewDecisions.decision })
          .from(reviewDecisions)
          .where(eq(reviewDecisions.submissionId, review.submissionId))
          .orderBy(desc(reviewDecisions.round))
          .limit(1)
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
    loadReviewPipelineProgress(ctx.tenant.id, review.id, ctx.user.id),
  ]);

  const selectedMs =
    (msParam ? manuscripts.find((m) => m.id === msParam) : undefined) ?? manuscripts.at(-1) ?? null;
  const selectedMsIdx = selectedMs ? manuscripts.findIndex((m) => m.id === selectedMs.id) : -1;
  const previousMs = selectedMsIdx > 0 ? manuscripts[selectedMsIdx - 1] : null;

  const reportingRows =
    selectedMs || previousMs
      ? await db
          .select()
          .from(reviewReportingLocations)
          .where(
            and(
              eq(reviewReportingLocations.tenantId, ctx.tenant.id),
              eq(reviewReportingLocations.reviewId, review.id),
            ),
          )
      : [];

  const curLocByKey = new Map(
    reportingRows.filter((r) => selectedMs && r.externalManuscriptId === selectedMs.id).map((r) => [r.itemKey, r]),
  );
  const prevLocByKey = new Map(
    reportingRows.filter((r) => previousMs && r.externalManuscriptId === previousMs.id).map((r) => [r.itemKey, r]),
  );

  const evidenceMap = computePrismaEvidenceAvailability({
    questionsCount: evalRes.counts.questions,
    inclusionCount: evalRes.counts.inclusionCriteria,
    exclusionCount: evalRes.counts.exclusionCriteria,
    formalSearchesCount: evalRes.counts.formalSearches,
    screeningMode: review.screeningMode,
    extractionFieldsCount: evalRes.counts.extractionFields,
    qualityCriteriaCount: qCriteria.length,
    qualityAssessmentsCount: qAssessments.length,
    findingsCount: evalRes.counts.findings,
    answersCount: evalRes.counts.answers,
    excludedFTCount: evalRes.counts.excludedFT,
    includedCount: evalRes.counts.includedStudies,
    protocolChangesCount: evalRes.protocolAmendmentsCount,
    hasRegistration: Boolean(review.registryName || review.registryId || review.registryUrl),
    hasFunding: Boolean(review.manuscriptDraft?.funding?.trim()),
    hasConflicts: Boolean(review.manuscriptDraft?.conflicts?.trim()),
    hasAvailability: Boolean(review.manuscriptDraft?.availability?.trim()),
  });

  const confirmedCount = selectedMs
    ? PRISMA_2020_ITEMS.filter((i) => curLocByKey.get(i.key)?.confirmed).length
    : 0;
  const baseReviewUrl = `${ctx.basePath}/reviews/${review.id}`;
  const exportBase = `/api/t/${ctx.tenant.slug}/reviews/${review.id}/export`;
  const { readiness, prismaReconciliation, prismaCounts } = evalRes;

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
        activeTab="reporting"
      />

      <div className="space-y-6">
        {/* ---------- 0. Review completion vs Export readiness vs Publication status ---------- */}
        {pipeline && (
          <div id="reporting-confirmation" className="scroll-mt-4">
          <Card
            className={cn(
              "space-y-3",
              pipeline.summary.stepMap.reporting.status === "complete"
                ? "border-emerald-200 bg-emerald-50/40"
                : pipeline.summary.reportingOutdated
                  ? "border-amber-300 bg-amber-50/60"
                  : "border-slate-200",
            )}
          >
            <div className="grid gap-3 text-xs sm:grid-cols-3">
              <div className="rounded-md border border-slate-200 bg-surface p-3">
                <div className="font-semibold text-slate-500 uppercase">Review completion</div>
                <div className="mt-1 text-base font-semibold text-slate-900">
                  {pipeline.summary.completedSteps}/{pipeline.summary.totalSteps} steps ({pipeline.summary.percent}%)
                </div>
              </div>
              <div className="rounded-md border border-slate-200 bg-surface p-3">
                <div className="font-semibold text-slate-500 uppercase">Export readiness</div>
                <div className="mt-1 text-base font-semibold text-slate-900">
                  {readiness.canExportFinal ? "Ready for final" : `Blocked (${readiness.blockers.length})`}
                </div>
              </div>
              <div className="rounded-md border border-slate-200 bg-surface p-3">
                <div className="font-semibold text-slate-500 uppercase">Publication status (optional)</div>
                <div className="mt-1 text-base font-semibold text-slate-900">
                  {linkedSubmission ? `Linked · ${linkedSubmission.status}` : "Not submitted"}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <p className="min-w-0 flex-1 text-slate-700">
                {pipeline.summary.stepMap.reporting.status === "complete" ? (
                  <>
                    <strong>✓ Reporting confirmed complete</strong>
                    {pipeline.reportingConfirmedByName ? ` by ${pipeline.reportingConfirmedByName}` : ""}
                    {review.reportingConfirmedAt ? ` on ${formatDate(review.reportingConfirmedAt)}` : ""}. Current
                    evidence fingerprint matches your confirmation.
                  </>
                ) : pipeline.summary.reportingOutdated ? (
                  <>
                    <strong>⚠ Reporting confirmation is outdated:</strong> Screening decisions, included studies,
                    extraction, synthesis, or protocol changed since last confirmation (even if PRISMA arithmetic still
                    reconciles). Review and re-confirm below.
                  </>
                ) : (
                  <>
                    PRISMA counts are collected continuously. Confirm reporting once final-export checks pass and your
                    evidence base is ready for archiving or submission.
                  </>
                )}
              </p>
              {canContribute && pipeline.summary.stepMap.reporting.status !== "complete" && (
                <ActionForm action={confirmReportingReady} success="Reporting & PRISMA confirmed complete">
                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                  <input type="hidden" name="reviewId" value={review.id} />
                  <SubmitButton
                    disabled={!readiness.canExportFinal}
                    variant={readiness.canExportFinal ? "primary" : "secondary"}
                    className="px-3.5 py-2 text-xs"
                  >
                    {pipeline.summary.reportingOutdated
                      ? "Re-confirm reporting complete"
                      : "Confirm reporting complete"}
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
          </Card>
          </div>
        )}

        {/* ---------- 1. Final Export Readiness & Downloads ---------- */}
        <Card className={cn("space-y-4", readiness.canExportFinal ? "border-emerald-200" : "border-amber-300")}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Final publication export readiness
              </h2>
              <p className="text-xs text-slate-600">
                Final artifacts require the complete protocol core, completed formal screening, and zero unresolved
                synthesis impact reviews. Labeled draft exports remain available anytime.
              </p>
            </div>
            <span
              className={cn(
                "rounded-full px-3 py-1 text-xs font-semibold",
                readiness.canExportFinal ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900",
              )}
            >
              {readiness.canExportFinal
                ? "Ready for final export"
                : `Final export blocked (${readiness.blockers.length})`}
            </span>
          </div>

          {!readiness.canExportFinal && (
            <ul className="space-y-1.5 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
              {readiness.blockers.map((b) => (
                <li key={b.code} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{b.message}</span>
                  <Link href={`${baseReviewUrl}${b.href}`} className="font-semibold text-amber-900 underline">
                    Fix →
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 rounded-md border border-slate-200 p-3">
              <div className="text-xs font-semibold text-slate-900">Final publication downloads</div>
              <div className="flex flex-wrap gap-2">
                {[
                  { label: "Final submission bundle (.zip)", format: "bundle" },
                  { label: "Final Markdown (.md)", format: "markdown" },
                  { label: "Final PRISMA SVG", format: "prisma-svg" },
                ].map((item) =>
                  readiness.canExportFinal ? (
                    <a
                      key={item.format}
                      href={`${exportBase}?format=${item.format}&purpose=final`}
                      download
                      className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-[#059669] dark:text-white dark:hover:bg-[#047857]"
                    >
                      {item.label}
                    </a>
                  ) : (
                    <Button
                      key={item.format}
                      type="button"
                      variant="secondary"
                      disabled
                      title="Resolve final-export blockers above to unlock final downloads"
                      className="px-3 py-1.5 text-xs opacity-60"
                    >
                      {item.label} (locked)
                    </Button>
                  ),
                )}
              </div>
            </div>
            <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/50 p-3">
              <div className="text-xs font-semibold text-slate-900">Labeled draft &amp; working downloads</div>
              <div className="flex flex-wrap gap-2">
                {[
                  { label: "Draft PRISMA SVG", href: `${exportBase}?format=prisma-svg&purpose=draft` },
                  { label: "Draft Markdown (.md)", href: `${exportBase}?format=markdown&purpose=draft` },
                  { label: "Working evidence (.xlsx)", href: `${exportBase}?format=xlsx&purpose=draft` },
                  { label: "Draft bundle (.zip)", href: `${exportBase}?format=bundle&purpose=draft` },
                ].map((item) => (
                  <a
                    key={item.label}
                    href={item.href}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {item.label}
                  </a>
                ))}
              </div>
            </div>
          </div>
        </Card>

        {/* ---------- 2. PRISMA 2020 Reconciliation ---------- */}
        <Card className="space-y-3">
          <div id="prisma-reconciliation" className="scroll-mt-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">PRISMA 2020 flow reconciliation</h2>
              <p className="text-xs text-slate-600">
                Arithmetic checks across database identification, pre-screening removals, full-text retrieval, and final
                inclusion ({prismaCounts.totalIncluded} included).
              </p>
            </div>
            <Link href={`${baseReviewUrl}/screening?view=prisma`} className="text-xs font-medium text-indigo-700 underline">
              View live PRISMA diagram →
            </Link>
          </div>
          <div className="divide-y divide-slate-100 rounded-md border border-slate-200 text-xs">
            {prismaReconciliation.checks.map((chk) => (
              <div key={chk.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div>
                  <span className="font-semibold text-slate-900">{chk.label}</span>
                  <div className="text-[11px] text-slate-600">{chk.detail}</div>
                </div>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-medium",
                    chk.passed ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900",
                  )}
                >
                  {chk.passed ? "Reconciled" : "Check needed"}
                </span>
              </div>
            ))}
          </div>
          {review.prismaExceptionNote && (
            <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
              <strong>Documented PRISMA exception:</strong> {review.prismaExceptionNote}
              {!prismaReconciliation.reconciled &&
                review.prismaExceptionSignature !== evalRes.prismaDiscrepancySignature && (
                  <p className="mt-1 font-medium text-rose-800">
                    Previous PRISMA exception is outdated because counts or failed checks changed. Review and save an
                    updated note.
                  </p>
                )}
            </div>
          )}
          {canContribute && (!prismaReconciliation.reconciled || review.prismaExceptionNote) && (
            <details className="rounded-md border border-slate-200 bg-slate-50/50 p-2.5 text-xs">
              <summary className="cursor-pointer font-medium text-indigo-700">
                {review.prismaExceptionNote
                  ? "Edit PRISMA reconciliation exception note"
                  : "Document PRISMA reconciliation exception"}
              </summary>
              <ActionForm action={savePrismaExceptionNote} className="mt-2 space-y-2">
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <input type="hidden" name="reviewId" value={review.id} />
                <textarea
                  name="prismaExceptionNote"
                  rows={2}
                  defaultValue={review.prismaExceptionNote ?? ""}
                  placeholder="Explain why reported totals differ from live counts (at least 10 characters), or leave blank to clear."
                  aria-label="PRISMA reconciliation exception note"
                  className="block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                />
                <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">
                  Save exception note
                </Button>
              </ActionForm>
            </details>
          )}
        </Card>

        {/* ---------- 3. External Manuscript Versions & Version-Scoped PRISMA Checklist ---------- */}
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              External manuscript versions &amp; PRISMA 2020 reporting locations
            </h2>
            <p className="text-xs text-slate-600">
              Track reporting against each revision written in Word, LaTeX, or Overleaf. Confirmations remain pinned to
              their manuscript version while showing the previous version’s location for reference.
            </p>
          </div>

          {canContribute && (
            <RegisterExternalManuscriptForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              nextVersion={(manuscripts.at(-1)?.versionNumber ?? 0) + 1}
            />
          )}

          {manuscripts.length === 0 ? (
            <EmptyState>
              No external manuscript versions registered yet. Register v1 above to track PRISMA 2020 reporting locations
              by revision.
            </EmptyState>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {manuscripts.map((m) => (
                  <Link
                    key={m.id}
                    href={`${baseReviewUrl}/reporting?ms=${m.id}`}
                    className={cn(
                      "rounded-md border px-3 py-1.5 text-xs font-medium",
                      selectedMs?.id === m.id
                        ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                        : "border-slate-200 bg-surface text-slate-700 hover:bg-slate-50",
                    )}
                  >
                    v{m.versionNumber}: {m.label}
                  </Link>
                ))}
              </div>

              {selectedMs && (
                <div className="space-y-3 rounded-md border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <strong className="text-slate-900">
                        Viewing v{selectedMs.versionNumber} — {selectedMs.label}
                      </strong>
                      {selectedMs.fileName && <span className="ml-2 text-slate-500">({selectedMs.fileName})</span>}
                      {selectedMs.externalUrl && (
                        <a
                          href={selectedMs.externalUrl}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="ml-2 text-indigo-700 underline"
                        >
                          Open manuscript ↗
                        </a>
                      )}
                    </div>
                    {previousMs && (
                      <span className="text-[11px] text-slate-500">
                        Comparing locations against v{previousMs.versionNumber} ({previousMs.label})
                      </span>
                    )}
                    {canContribute && (
                      <ActionForm action={deleteExternalManuscript} success="Manuscript version deleted">
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="externalManuscriptId" value={selectedMs.id} />
                        <ConfirmButton
                          variant="ghost"
                          className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                          aria-label={`Delete manuscript v${selectedMs.versionNumber}`}
                          message={`Delete manuscript v${selectedMs.versionNumber} (${selectedMs.label})? Versions linked to immutable evidence packages cannot be deleted.`}
                        >
                          Delete version
                        </ConfirmButton>
                      </ActionForm>
                    )}
                  </div>
                  {canContribute && (
                    <details className="rounded-md border border-slate-200 bg-slate-50/50 p-2.5 text-xs">
                      <summary className="cursor-pointer font-medium text-indigo-700">
                        Edit manuscript v{selectedMs.versionNumber} details
                      </summary>
                      <ActionForm action={updateExternalManuscript} className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="externalManuscriptId" value={selectedMs.id} />
                        <input
                          name="label"
                          required
                          defaultValue={selectedMs.label}
                          aria-label={`Edit label for v${selectedMs.versionNumber}`}
                          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                        />
                        <input
                          type="url"
                          name="externalUrl"
                          defaultValue={selectedMs.externalUrl ?? ""}
                          readOnly={confirmedCount > 0 || Boolean(selectedMs.externalUrl)}
                          placeholder="https:// (optional)"
                          aria-label={`Edit URL for v${selectedMs.versionNumber}`}
                          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900 read-only:bg-slate-100 read-only:text-slate-500"
                        />
                        <input
                          name="fileName"
                          defaultValue={selectedMs.fileName ?? ""}
                          readOnly={confirmedCount > 0 || Boolean(selectedMs.fileName)}
                          placeholder="File name (optional)"
                          aria-label={`Edit file name for v${selectedMs.versionNumber}`}
                          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900 read-only:bg-slate-100 read-only:text-slate-500"
                        />
                        <input
                          name="notes"
                          defaultValue={selectedMs.notes ?? ""}
                          placeholder="Notes (optional)"
                          aria-label={`Edit notes for v${selectedMs.versionNumber}`}
                          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                        />
                        {(confirmedCount > 0 || Boolean(selectedMs.externalUrl) || Boolean(selectedMs.fileName)) && (
                          <p className="text-[11px] text-slate-500 sm:col-span-2 lg:col-span-4">
                            URL and file name are locked to preserve PRISMA checklist provenance. Register a new version
                            (v{selectedMs.versionNumber + 1}) to replace the document.
                          </p>
                        )}
                        <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                          <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">
                            Save v{selectedMs.versionNumber} details
                          </Button>
                        </div>
                      </ActionForm>
                    </details>
                  )}
                  <ProgressBar
                    done={confirmedCount}
                    total={PRISMA_2020_ITEMS.length}
                    label={`PRISMA 2020 reporting confirmed on v${selectedMs.versionNumber} (${confirmedCount}/${PRISMA_2020_ITEMS.length})`}
                  />
                  <ul className="divide-y divide-slate-100" aria-label={`PRISMA reporting checklist v${selectedMs.versionNumber}`}>
                    {PRISMA_2020_ITEMS.map((item) => {
                      const cur = curLocByKey.get(item.key);
                      const prev = prevLocByKey.get(item.key);
                      return (
                        <ReportingLocationRow
                          key={`${selectedMs.id}:${item.key}`}
                          tenantSlug={ctx.tenant.slug}
                          reviewId={review.id}
                          externalManuscriptId={selectedMs.id}
                          itemKey={item.key}
                          label={item.label}
                          section={item.section}
                          evidence={evidenceMap[item.key] ?? null}
                          currentLocation={cur?.location ?? ""}
                          currentConfirmed={Boolean(cur?.confirmed)}
                          previousVersionLabel={previousMs ? `v${previousMs.versionNumber}` : null}
                          previousLocation={prev?.location ?? null}
                          canContribute={canContribute}
                        />
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </Card>

        {/* ---------- 4. Immutable Evidence Packages ---------- */}
        <div id="evidence-packages" className="scroll-mt-4">
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Immutable evidence packages ({packages.length})</h2>
            <p className="text-xs text-slate-600">
              Preserve point-in-time draft and final snapshots with SHA-256 integrity digests. Later edits or submission
              updates never overwrite earlier packages.
            </p>
          </div>
          {canContribute && (
            <CreateEvidencePackageForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              manuscripts={manuscripts.map((m) => ({
                id: m.id,
                versionNumber: m.versionNumber,
                label: m.label,
                externalUrl: m.externalUrl,
                fileName: m.fileName,
              }))}
              defaultManuscriptId={selectedMs?.id ?? ""}
              canExportFinal={readiness.canExportFinal}
            />
          )}
          {packages.length === 0 ? (
            <EmptyState>No evidence packages archived yet.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-xs">
              {packages.map((pkg) => {
                const upstreamChanged = review.updatedAt > pkg.createdAt;
                return (
                  <li key={pkg.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                          #{pkg.packageNumber}
                        </code>
                        <span className="font-semibold text-slate-900">{pkg.label}</span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                            pkg.kind === "final" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900",
                          )}
                        >
                          {pkg.kind}
                        </span>
                        {upstreamChanged && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            Review updated since snapshot
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Protocol rev {pkg.protocolRevision} · {pkg.includedCount} included · {pkg.findingsCount} findings ·
                        sha256:<code>{pkg.digest.slice(0, 12)}</code> · {pkg.createdAt.toISOString().slice(0, 10)}
                      </div>
                    </div>
                    <a
                      href={`${exportBase}?format=package-json&packageId=${pkg.id}`}
                      download
                      className="rounded border border-slate-300 bg-surface px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Download package JSON
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        </div>

        {/* ---------- 5. Publication Handoff to Submissions (Screen 20) ---------- */}
        <Card className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Publication handoff &amp; Submissions status</h2>
            <p className="text-xs text-slate-600">
              Link a selected external manuscript version to the research group’s Submissions tracker. Peer-review status
              syncs back to the review dashboard without duplicating submissions or altering archived packages.
            </p>
          </div>
          <SubmissionHandoffCard
            key={`handoff-${review.handoffManuscriptId ?? ""}-${manuscripts.at(-1)?.id ?? ""}`}
            tenantSlug={ctx.tenant.slug}
            basePath={ctx.basePath}
            reviewId={review.id}
            protocolLocked={Boolean(review.protocolLockedAt)}
            canCreateSubmissions={canCreateSubmissions}
            canManage={canManage}
            canContribute={canContribute}
            manuscripts={manuscripts.map((m) => ({
              id: m.id,
              versionNumber: m.versionNumber,
              label: m.label,
              externalUrl: m.externalUrl,
              fileName: m.fileName,
            }))}
            handoffManuscriptId={review.handoffManuscriptId}
            tenantVenues={tenantVenues}
            includedCount={evalRes.counts.includedStudies}
            linkedSubmission={
              linkedSubmission
                ? {
                    ...linkedSubmission,
                    latestDecision: latestDecisionRows[0] ?? null,
                  }
                : null
            }
          />
        </Card>
        <StageFooter step="reporting" />
      </div>
    </>
  );
}
