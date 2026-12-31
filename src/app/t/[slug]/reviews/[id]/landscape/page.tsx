// =============================================================
// LANDSCAPE & VERIFICATION MATRICES (/t/[slug]/reviews/[id]/landscape)
//   • Existing-Review Comparison Matrix (§8 — Review-of-Reviews)
//   • Debate & Research-Gap Verification Matrix (§7 & §15)
// =============================================================

import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  projects,
  readerEvidence,
  submissions,
  reviewExistingReviews,
  reviewGapLinks,
  reviewGaps,
  reviewStudies,
  users,
} from "@/db/schema";
import {
  DEFAULT_EXISTING_REVIEW_DIMENSIONS,
  EXISTING_REVIEW_TYPE_LABELS,
  GAP_FORMAL_OUTCOME_LABELS,
  GAP_LINK_STANCE_LABELS,
  GAP_STATUS_LABELS,
  OVERLAP_DECISION_META,
  summarizeGapVerification,
} from "@/lib/extraction-templates";
import { resolveReviewFeatures } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { promoteNote } from "./actions";
import { ConfirmButton } from "@/components/confirm-button";
import { ActionForm } from "@/components/action-form";
import { Button, Card, EmptyState, cn } from "@/components/ui";
import { DisabledModuleCard } from "../disabled-module-card";
import { ReviewHeader } from "../review-header";
import { deleteExistingReview, deleteResearchGap, proposeGapFromSharedEvidence, removeGapStudyLink, updateResearchGap, updateResearchGapStatus } from "./actions";
import { AddExistingReviewForm, AddResearchGapForm, LinkStudyToGapForm, MatrixConfigForm } from "./landscape-workbench";

export const metadata = { title: "Landscape & Gaps" };

export default async function ReviewLandscapePage(props: PageProps<"/t/[slug]/reviews/[id]/landscape">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute, canManage } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  if (!features.landscapeGaps) {
    return (
      <>
        <ReviewHeader
          basePath={ctx.basePath}
          review={review}
          group={group}
          linkedProject={null}
          approverName={null}
          lockerName={null}
          activeTab="landscape"
        />
        <DisabledModuleCard
          tenantSlug={ctx.tenant.slug}
          basePath={ctx.basePath}
          reviewId={review.id}
          featureKey="landscapeGaps"
          canManage={canManage}
        />
      </>
    );
  }
  const dimensions =
    review.existingReviewDimensions.length > 0 ? review.existingReviewDimensions : DEFAULT_EXISTING_REVIEW_DIMENSIONS;

  const [submission] = review.submissionId
    ? await db
        .select({ id: submissions.id, title: submissions.title })
        .from(submissions)
        .where(and(eq(submissions.tenantId, ctx.tenant.id), eq(submissions.id, review.submissionId)))
    : [];
  const [studies, existingReviews, gaps, gapLinks, sharedEvidence, [linkedProject], [approver], [locker]] = await Promise.all([
    db
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        finalDecision: reviewStudies.finalDecision,
        potentialGap: reviewStudies.potentialGap,
        debateEvidence: reviewStudies.debateEvidence,
        title: libraryReferences.title,
      })
      .from(reviewStudies)
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id)))
      .orderBy(asc(reviewStudies.paperCode)),
    db
      .select()
      .from(reviewExistingReviews)
      .where(and(eq(reviewExistingReviews.tenantId, ctx.tenant.id), eq(reviewExistingReviews.reviewId, review.id)))
      .orderBy(asc(reviewExistingReviews.position), asc(reviewExistingReviews.createdAt)),
    db
      .select()
      .from(reviewGaps)
      .where(and(eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, review.id)))
      .orderBy(asc(reviewGaps.position), asc(reviewGaps.createdAt)),
    db
      .select()
      .from(reviewGapLinks)
      .where(and(eq(reviewGapLinks.tenantId, ctx.tenant.id), eq(reviewGapLinks.reviewId, review.id)))
      .orderBy(asc(reviewGapLinks.position), asc(reviewGapLinks.createdAt)),
    db
      .select({
        id: readerEvidence.id,
        page: readerEvidence.page,
        quote: readerEvidence.quote,
        body: readerEvidence.body,
        paperCode: reviewStudies.paperCode,
      })
      .from(readerEvidence)
      .innerJoin(reviewStudies, eq(readerEvidence.studyId, reviewStudies.id))
      .where(
        and(
          eq(readerEvidence.tenantId, ctx.tenant.id),
          eq(readerEvidence.groupId, review.groupId),
          eq(reviewStudies.reviewId, review.id),
        ),
      ),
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

  const studyById = new Map(studies.map((s) => [s.id, s]));

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        linkedSubmission={submission ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="landscape"
      />

      <div className="space-y-8">
        {/* ---------- Section 1: Existing-Review Comparison Matrix (§8) ---------- */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Existing-review comparison matrix (§8 — Review of Reviews)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Record published surveys, systematic reviews, and registered protocols. Always compare{" "}
                <strong>literature coverage dates</strong> separately from publication year.
              </p>
            </div>
            <a
              href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=csv-existing-reviews`}
              download
              className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Export CSV
            </a>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <strong>Check ongoing reviews before claiming novelty:</strong>{" "}
            <a
              href="https://osf.io/registries/"
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="font-medium text-indigo-600 underline"
            >
              OSF Registries
            </a>{" "}
            ·{" "}
            <a
              href="https://www.crd.york.ac.uk/prospero/"
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="font-medium text-indigo-600 underline"
            >
              PROSPERO
            </a>{" "}
            <span className="text-slate-500">(health/social-care focused — not comprehensive for engineering/CS)</span>
            {review.registryName && (
              <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                Registered: {review.registryName}
              </span>
            )}
          </div>

          <Card className="overflow-x-auto p-0">
            <table className="w-full min-w-[820px] divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="min-w-52 px-3 py-2.5 font-semibold">Existing Review</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Pub. Year</th>
                  <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Literature Coverage</th>
                  {dimensions.map((dim) => (
                    <th key={dim} className="min-w-28 px-3 py-2.5 font-semibold">
                      {dim}
                    </th>
                  ))}
                  <th className="min-w-44 px-3 py-2.5 font-semibold">Overlap Decision</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-surface">
                {existingReviews.length === 0 && (
                  <tr>
                    <td colSpan={dimensions.length + 5} className="px-3 py-4 text-center text-slate-500">
                      No existing reviews logged yet. Add surveys or systematic reviews below.
                    </td>
                  </tr>
                )}
                {existingReviews.map((er) => {
                  const covRange = [er.coverageStartYear, er.coverageEndYear].filter(Boolean).join("–");
                  const pubGap = er.publicationYear && er.coverageEndYear && er.publicationYear - er.coverageEndYear >= 2;
                  const meta = OVERLAP_DECISION_META[er.overlapDecision];
                  const linked = er.studyId ? studyById.get(er.studyId) : undefined;
                  return (
                    <tr key={er.id} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2.5 align-top">
                        <div className="font-medium text-slate-900">{er.authorsYear}</div>
                        <div className="mt-0.5 text-slate-600">{er.title}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {EXISTING_REVIEW_TYPE_LABELS[er.reviewType]}
                            {er.databasesSearched && <span className="block">Sources · {er.databasesSearched}</span>}
                            {er.criteriaSummary && <span className="block">Criteria · {er.criteriaSummary}</span>}
                          </span>
                          {linked && (
                            <code className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                              {linked.paperCode}
                            </code>
                          )}
                        </div>
                        {er.limitations && <div className="mt-1 text-[11px] text-slate-500">Limits: {er.limitations}</div>}
                      </td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap text-slate-700">{er.publicationYear ?? "—"}</td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        <div className="font-medium text-slate-800">{covRange || "NR"}</div>
                        {pubGap && (
                          <span className="mt-0.5 inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                            {er.publicationYear! - er.coverageEndYear!}y search lag
                          </span>
                        )}
                      </td>
                      {dimensions.map((dim) => {
                        const cell = er.matrixCells?.[dim] ?? "";
                        const low = cell.toLowerCase();
                        return (
                          <td key={dim} className="px-3 py-2.5 align-top">
                            {cell ? (
                              <span
                                className={cn(
                                  "inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium",
                                  low === "yes" && "bg-emerald-50 text-emerald-800",
                                  low === "limited" && "bg-amber-50 text-amber-800",
                                  low === "no" && "bg-rose-50 text-rose-700",
                                  !["yes", "limited", "no"].includes(low) && "bg-slate-100 text-slate-700",
                                )}
                              >
                                {cell}
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 align-top">
                        <div className="font-medium text-slate-800">{meta.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">{meta.guidance}</div>
                      </td>
                      <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                        {canContribute && (
                          <ActionForm action={deleteExistingReview} success="Removed">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="existingReviewId" value={er.id} />
                            <ConfirmButton
                              message="Remove this item and its dependent evidence? This cannot be undone."
                              type="submit"
                              variant="ghost"
                              aria-label={`Delete existing review ${er.authorsYear}`}
                              className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              Delete
                            </ConfirmButton>
                          </ActionForm>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {/* Pinned Proposed Review row */}
                <tr className="bg-indigo-50/70 font-medium text-indigo-950">
                  <td className="px-3 py-3 align-top">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        Proposed Review
                      </span>
                    </div>
                    <div className="mt-1">{review.title}</div>
                  </td>
                  <td className="px-3 py-3 align-top text-indigo-700">—</td>
                  <td className="px-3 py-3 align-top whitespace-nowrap">{review.proposedCoverageNote || "To be defined"}</td>
                  {dimensions.map((dim) => (
                    <td key={dim} className="px-3 py-3 align-top">
                      <span className="inline-flex rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-900">
                        {review.proposedDimensionCells?.[dim] ?? "Undecided"}
                      </span>
                    </td>
                  ))}
                  <td className="px-3 py-3 align-top text-indigo-800">Proposed scope</td>
                  <td className="px-3 py-3 align-top" />
                </tr>
              </tbody>
            </table>
          </Card>

          {canContribute && (
            <Card className="space-y-4">
              <details>
                <summary className="cursor-pointer text-xs font-semibold text-slate-700 hover:text-slate-900">
                  Configure comparison columns &amp; proposed review row
                </summary>
                <div className="mt-3">
                  <MatrixConfigForm
                    tenantSlug={ctx.tenant.slug}
                    reviewId={review.id}
                    dimensions={dimensions}
                    proposedCoverageNote={review.proposedCoverageNote}
                    proposedDimensionCells={review.proposedDimensionCells}
                  />
                </div>
              </details>

              <AddExistingReviewForm
                tenantSlug={ctx.tenant.slug}
                reviewId={review.id}
                dimensions={dimensions}
                studies={studies}
              />
            </Card>
          )}
        </section>

        {/* ---------- Section 2: Debate & Research-Gap Verification Matrix (§7 & §15) ---------- */}
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Debate &amp; research-gap verification matrix (§7 &amp; §15)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Link supporting studies, challenging / counter-evidence papers, and prior reviews checked to verify each
              candidate gap.
            </p>
          </div>

          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>Principle #3:</strong> A limitation in one paper is not automatically a research gap. Candidate gaps with
            fewer than 2 supporting studies are automatically flagged for further corroboration.
          </div>

          <details className="text-sm">
            <summary>Review candidate gaps from reading notes</summary>
            {studies
              .filter((st) => st.potentialGap || st.debateEvidence)
              .map((st) => (
                <div key={st.id} className="my-3">
                  <strong>{st.paperCode}</strong> {st.potentialGap} {st.debateEvidence}
                  {canContribute && (
                    <ActionForm action={promoteNote}>
                      <input type="hidden" name="tenantSlug" value={slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <input type="hidden" name="studyId" value={st.id} />
                      <Button type="submit">Create candidate from {st.paperCode}</Button>
                    </ActionForm>
                  )}
                </div>
              ))}
            {sharedEvidence.length > 0 && (
              <div className="mt-3 border-t border-slate-200 pt-3">
                <p className="mb-2 text-xs font-semibold text-slate-700">Explicitly shared reader evidence</p>
                {sharedEvidence.map((ev) => (
                  <div key={ev.id} className="my-2 rounded border border-slate-200 bg-surface p-2 text-xs">
                    <strong>{ev.paperCode} (p.{ev.page})</strong> — {ev.body || ev.quote}
                    {canContribute && (
                      <ActionForm action={proposeGapFromSharedEvidence} className="mt-1">
                        <input type="hidden" name="tenantSlug" value={slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="evidenceId" value={ev.id} />
                        <Button type="submit" variant="secondary" className="px-2 py-1 text-xs">
                          Propose research gap
                        </Button>
                      </ActionForm>
                    )}
                  </div>
                ))}
              </div>
            )}
          </details>
          {gaps.length === 0 ? (
            <EmptyState>No candidate research gaps logged yet. Add one below.</EmptyState>
          ) : (
            <div className="space-y-4">
              {gaps.map((gap) => {
                const links = gapLinks.filter((l) => l.gapId === gap.id);
                const stats = summarizeGapVerification(links, studyById);
                return (
                  <Card key={gap.id} className={stats.needsCorroboration ? "border-amber-200" : "border-emerald-200"}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold text-slate-900">{gap.title}</h3>
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {gap.validationStage === "formal" ? "Formal validation" : "Exploratory"}
                          </span>
                          {gap.formalOutcome && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              {GAP_FORMAL_OUTCOME_LABELS[gap.formalOutcome]}
                            </span>
                          )}
                          {gap.debateSignal && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                              {gap.debateSignal}
                            </span>
                          )}
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                              stats.needsCorroboration ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900",
                            )}
                          >
                            {stats.needsCorroboration
                              ? `Single-paper limitation — needs corroboration (${stats.supportsCount} supporting · ${stats.challengesCount} challenging)`
                              : `Corroborated (${stats.supportsCount} supporting${stats.challengesCount > 0 ? ` · ${stats.challengesCount} challenging` : ""})`}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Next suggested action: {stats.nextSuggestedAction}
                        </p>

                        {gap.cautiousFormulation && (
                          <p className="mt-1.5 text-sm text-slate-700">{gap.cautiousFormulation}</p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                          {gap.previousReviewsChecked && (
                            <span>
                              <strong className="text-slate-700">Previous reviews:</strong> {gap.previousReviewsChecked}
                            </span>
                          )}
                          {gap.importanceNote && (
                            <span>
                              <strong className="text-slate-700">Importance:</strong> {gap.importanceNote}
                            </span>
                          )}
                          {gap.scopeNote && (
                            <span>
                              <strong className="text-slate-700">Scope:</strong> {gap.scopeNote}
                            </span>
                          )}
                        </div>
                      </div>

                      {canContribute ? (
                        <div className="flex items-center gap-2">
                          <ActionForm
                            action={updateResearchGapStatus}
                            success="Status updated"
                            className="flex items-center gap-1.5"
                          >
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="gapId" value={gap.id} />
                            <select
                              name="status"
                              defaultValue={gap.status}
                              aria-label={`Status for gap ${gap.title}`}
                              className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            >
                              {Object.entries(GAP_STATUS_LABELS).map(([val, lbl]) => (
                                <option key={val} value={val}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                            <Button type="submit" variant="secondary" className="px-2 py-1 text-xs">
                              Save
                            </Button>
                          </ActionForm>
                          <ActionForm action={deleteResearchGap} success="Gap removed">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="gapId" value={gap.id} />
                            <ConfirmButton
                              message="Remove this item and its dependent evidence? This cannot be undone."
                              type="submit"
                              variant="ghost"
                              aria-label={`Delete gap ${gap.title}`}
                              className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            >
                              Delete
                            </ConfirmButton>
                          </ActionForm>
                        </div>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {GAP_STATUS_LABELS[gap.status]}
                        </span>
                      )}
                    </div>
                    {canContribute && (
                      <details className="mt-2 border-t border-slate-100 pt-2 text-xs">
                        <summary className="cursor-pointer font-medium text-indigo-700">Edit gap</summary>
                        <ActionForm action={updateResearchGap} className="mt-2 grid gap-2 sm:grid-cols-2">
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="gapId" value={gap.id} />
                          <label className="block font-medium text-slate-700 sm:col-span-2">
                            Title
                            <input
                              name="title"
                              required
                              defaultValue={gap.title}
                              aria-label={`Edit title for gap ${gap.title}`}
                              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                            />
                          </label>
                          <label className="block font-medium text-slate-700 sm:col-span-2">
                            Cautious formulation
                            <textarea
                              name="cautiousFormulation"
                              rows={2}
                              defaultValue={gap.cautiousFormulation ?? ""}
                              aria-label={`Edit formulation for gap ${gap.title}`}
                              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                            />
                          </label>
                          <label className="block font-medium text-slate-700">
                            Debate signal
                            <input
                              name="debateSignal"
                              defaultValue={gap.debateSignal ?? ""}
                              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            />
                          </label>
                          <label className="block font-medium text-slate-700">
                            Previous reviews checked
                            <input
                              name="previousReviewsChecked"
                              defaultValue={gap.previousReviewsChecked ?? ""}
                              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            />
                          </label>
                          <label className="block font-medium text-slate-700">
                            Importance note
                            <input
                              name="importanceNote"
                              defaultValue={gap.importanceNote ?? ""}
                              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            />
                          </label>
                          <label className="block font-medium text-slate-700">
                            Scope note
                            <input
                              name="scopeNote"
                              defaultValue={gap.scopeNote ?? ""}
                              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
                            />
                          </label>
                          <input type="hidden" name="unresolvedQuestions" value={gap.unresolvedQuestions ?? ""} />
                          <div className="sm:col-span-2">
                            <Button type="submit" variant="secondary" className="px-2.5 py-1 text-xs">
                              Save gap details
                            </Button>
                          </div>
                        </ActionForm>
                      </details>
                    )}

                    {links.length > 0 && (
                      <ul className="mt-3 divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/50">
                        {links.map((link) => {
                          const st = studyById.get(link.studyId);
                          return (
                            <li
                              key={link.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <span
                                  className={cn(
                                    "mr-2 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                                    link.stance === "supports" && "bg-emerald-50 text-emerald-800",
                                    link.stance === "challenges" && "bg-rose-50 text-rose-700",
                                    link.stance === "previous_review" && "bg-purple-50 text-purple-700",
                                  )}
                                >
                                  {GAP_LINK_STANCE_LABELS[link.stance]}
                                </span>
                                <code className="mr-1.5 rounded bg-slate-200/70 px-1 py-0.5 font-semibold text-slate-700">
                                  {st?.paperCode ?? "?"}
                                </code>
                                <span className="font-medium text-slate-800">{st?.title ?? "Study"}</span>
                                {link.note && <span className="ml-1.5 text-slate-500">— {link.note}</span>}
                              </div>
                              {canContribute && (
                                <ActionForm action={removeGapStudyLink} success="Link removed">
                                  <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                  <input type="hidden" name="reviewId" value={review.id} />
                                  <input type="hidden" name="linkId" value={link.id} />
                                  <ConfirmButton
                                    message="Remove this item and its dependent evidence? This cannot be undone."
                                    type="submit"
                                    variant="ghost"
                                    aria-label={`Remove evidence link ${st?.paperCode ?? ""}`}
                                    className="px-2 py-0.5 text-xs text-slate-500 hover:text-rose-600"
                                  >
                                    Remove
                                  </ConfirmButton>
                                </ActionForm>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {canContribute && (
                      <LinkStudyToGapForm
                        tenantSlug={ctx.tenant.slug}
                        reviewId={review.id}
                        gapId={gap.id}
                        studies={studies.filter((st) => !st.finalDecision.startsWith("excluded"))}
                      />
                    )}
                  </Card>
                );
              })}
            </div>
          )}

          {canContribute && (
            <Card>
              <AddResearchGapForm tenantSlug={ctx.tenant.slug} reviewId={review.id} />
            </Card>
          )}
        </section>
      </div>
    </>
  );
}
