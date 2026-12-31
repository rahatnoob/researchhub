import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences,
  projects,
  readerEvidence,
  reviewDirectionExistingReviews,
  reviewDirectionStudies,
  reviewDirections,
  reviewExistingReviews,
  reviewGapLinks,
  reviewGaps,
  reviewStudies,
  users,
} from "@/db/schema";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, EmptyState, FilterLinks, cn } from "@/components/ui";
import {
  DEFAULT_EXISTING_REVIEW_DIMENSIONS,
  GAP_FORMAL_OUTCOME_LABELS,
  GAP_LINK_STANCE_LABELS,
  GAP_STATUS_LABELS,
  summarizeGapVerification,
} from "@/lib/extraction-templates";
import { EXPLORATION_STEPS } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import {
  deleteResearchGap,
  proposeGapFromSharedEvidence,
  removeGapStudyLink,
  updateResearchGapStatus,
} from "../landscape/actions";
import { AddResearchGapForm, LinkStudyToGapForm } from "../landscape/landscape-workbench";
import { ReviewHeader } from "../review-header";
import { DirectionReviewMatrix, DirectionsBoard } from "./explore-workbench";

export const metadata = { title: "Explore" };

export default async function ReviewExplorePage(props: PageProps<"/t/[slug]/reviews/[id]/explore">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute } = access;
  const sp = await props.searchParams;
  const tabParam = textParam(sp.tab);
  const activeTab = ["overview", "directions", "gaps", "existing-reviews"].includes(tabParam)
    ? tabParam
    : "overview";
  const selectedDirParam = textParam(sp.direction);

  const [
    directions,
    directionStudyRows,
    studies,
    existingReviews,
    dirExistingRows,
    gaps,
    gapLinks,
    sharedEvidence,
    [linkedProject],
    [approver],
    [locker],
  ] = await Promise.all([
    db
      .select()
      .from(reviewDirections)
      .where(and(eq(reviewDirections.tenantId, ctx.tenant.id), eq(reviewDirections.reviewId, review.id)))
      .orderBy(asc(reviewDirections.position), asc(reviewDirections.createdAt)),
    db
      .select({
        id: reviewDirectionStudies.id,
        directionId: reviewDirectionStudies.directionId,
        studyId: reviewDirectionStudies.studyId,
        relevance: reviewDirectionStudies.relevance,
        observation: reviewDirectionStudies.observation,
        paperCode: reviewStudies.paperCode,
        title: libraryReferences.title,
        pool: reviewStudies.pool,
      })
      .from(reviewDirectionStudies)
      .innerJoin(reviewStudies, eq(reviewDirectionStudies.studyId, reviewStudies.id))
      .innerJoin(libraryReferences, eq(reviewStudies.referenceId, libraryReferences.id))
      .where(and(eq(reviewDirectionStudies.tenantId, ctx.tenant.id), eq(reviewDirectionStudies.reviewId, review.id))),
    db
      .select({
        id: reviewStudies.id,
        paperCode: reviewStudies.paperCode,
        pool: reviewStudies.pool,
        finalDecision: reviewStudies.finalDecision,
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
      .from(reviewDirectionExistingReviews)
      .where(
        and(
          eq(reviewDirectionExistingReviews.tenantId, ctx.tenant.id),
          eq(reviewDirectionExistingReviews.reviewId, review.id),
        ),
      ),
    db
      .select()
      .from(reviewGaps)
      .where(and(eq(reviewGaps.tenantId, ctx.tenant.id), eq(reviewGaps.reviewId, review.id)))
      .orderBy(asc(reviewGaps.position), asc(reviewGaps.createdAt)),
    db
      .select()
      .from(reviewGapLinks)
      .where(and(eq(reviewGapLinks.tenantId, ctx.tenant.id), eq(reviewGapLinks.reviewId, review.id))),
    db
      .select({
        id: readerEvidence.id,
        studyId: readerEvidence.studyId,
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

  const primaryDir = directions.find((d) => d.status === "primary") ?? directions[0] ?? null;
  const activeDir = directions.find((d) => d.id === selectedDirParam) ?? primaryDir;
  const exploratoryPapersCount = studies.filter((s) => s.pool === "exploratory").length;
  const studyById = new Map(studies.map((s) => [s.id, s]));
  const baseExploreUrl = `${ctx.basePath}/reviews/${review.id}/explore`;
  const activeDirDimensions =
    activeDir?.existingReviewDimensions && activeDir.existingReviewDimensions.length > 0
      ? activeDir.existingReviewDimensions
      : review.existingReviewDimensions.length > 0
        ? review.existingReviewDimensions
        : DEFAULT_EXISTING_REVIEW_DIMENSIONS;

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="explore"
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterLinks
            label="Exploration workspace"
            items={[
              { href: `${baseExploreUrl}?tab=overview`, label: "Overview", active: activeTab === "overview" },
              {
                href: `${baseExploreUrl}?tab=directions`,
                label: `Directions (${directions.length})`,
                active: activeTab === "directions",
              },
              { href: `${baseExploreUrl}?tab=gaps`, label: `Research gaps (${gaps.length})`, active: activeTab === "gaps" },
              {
                href: `${baseExploreUrl}?tab=existing-reviews`,
                label: `Existing reviews (${existingReviews.length})`,
                active: activeTab === "existing-reviews",
              },
            ]}
          />
          <Link
            href={`${ctx.basePath}/reviews/${review.id}/searches?pool=exploratory`}
            className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-slate-50"
          >
            Exploratory discovery →
          </Link>
        </div>

        {activeTab === "overview" && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-4">
              <Card>
                <p className="text-xs font-medium text-slate-500">Exploratory papers</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">{exploratoryPapersCount}</p>
              </Card>
              <Card>
                <p className="text-xs font-medium text-slate-500">Candidate directions</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">
                  {directions.filter((d) => d.status !== "archived").length}
                </p>
              </Card>
              <Card>
                <p className="text-xs font-medium text-slate-500">Existing reviews</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">{existingReviews.length}</p>
              </Card>
              <Card>
                <p className="text-xs font-medium text-slate-500">Research gaps</p>
                <p className="mt-1 text-2xl font-semibold text-slate-900">{gaps.length}</p>
              </Card>
            </div>

            <Card className="space-y-4">
              <div>
                <h2 className="font-semibold text-slate-900">Guided topic development</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Explore literature, compare multiple candidate directions, and verify research gaps before locking your
                  formal protocol.
                </p>
              </div>
              <ol className="grid gap-3 md:grid-cols-5">
                {EXPLORATION_STEPS.map((step) => {
                  const filled = Boolean(primaryDir?.dimensions?.[step.key]?.trim());
                  return (
                    <li
                      key={step.num}
                      className={cn(
                        "rounded-lg border p-3 text-xs",
                        filled ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 bg-slate-50/40",
                      )}
                    >
                      <span className="font-semibold text-indigo-700">{step.num}</span>
                      <div className="mt-1 font-semibold text-slate-900">{step.label}</div>
                      <p className="mt-1 text-[11px] leading-snug text-slate-600">{step.tip}</p>
                    </li>
                  );
                })}
              </ol>
              <div className="flex flex-wrap gap-3 text-xs font-medium">
                <Link
                  href={`${baseExploreUrl}?tab=directions`}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-white hover:bg-indigo-700"
                >
                  Compare directions →
                </Link>
                <Link
                  href={`${baseExploreUrl}?tab=gaps`}
                  className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-slate-700 hover:bg-slate-50"
                >
                  Investigate research gaps
                </Link>
                <Link
                  href={`${ctx.basePath}/reviews/${review.id}/protocol`}
                  className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-slate-700 hover:bg-slate-50"
                >
                  Open protocol builder
                </Link>
              </div>
            </Card>
          </div>
        )}

        {activeTab === "directions" && (
          <DirectionsBoard
            tenantSlug={ctx.tenant.slug}
            reviewId={review.id}
            basePath={ctx.basePath}
            directions={directions}
            directionLinks={directionStudyRows}
            studies={studies}
            existingReviewCount={existingReviews.length}
            canContribute={canContribute}
            isLocked={Boolean(review.protocolLockedAt)}
          />
        )}

        {activeTab === "gaps" && (
          <div className="space-y-4">
            <div className="rounded-md border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-900">
              <strong>Two-stage gap validation:</strong> Stage 1 (<em>Exploratory</em>) accepts exploratory papers and
              prior reviews to judge whether a topic is <strong>Justified for research</strong>. Stage 2 (<em>Formal</em>)
              evaluates gaps against formally included studies (<em>Supported</em>, <em>Partially supported</em>,{" "}
              <em>Inconclusive</em>, or <em>Refuted</em>).
            </div>

            {sharedEvidence.length > 0 && canContribute && (
              <Card className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Propose a candidate gap from explicitly shared reader evidence ({sharedEvidence.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Only evidence explicitly shared with the team appears here. Private reading notes and drafts stay private.
                </p>
                <div className="space-y-2">
                  {sharedEvidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <code className="mr-1.5 rounded bg-slate-200/70 px-1 py-0.5 font-semibold">{ev.paperCode}</code>
                        <span className="text-slate-500">p.{ev.page}</span> —{" "}
                        <span className="text-slate-800">{ev.body || ev.quote}</span>
                      </div>
                      <ActionForm action={proposeGapFromSharedEvidence}>
                        <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                        <input type="hidden" name="reviewId" value={review.id} />
                        <input type="hidden" name="evidenceId" value={ev.id} />
                        {activeDir && <input type="hidden" name="directionId" value={activeDir.id} />}
                        <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                          Propose research gap
                        </SubmitButton>
                      </ActionForm>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {gaps.length === 0 ? (
              <EmptyState>No candidate research gaps logged yet. Add one below.</EmptyState>
            ) : (
              <div className="space-y-4">
                {gaps.map((gap) => {
                  const links = gapLinks.filter((l) => l.gapId === gap.id);
                  const stats = summarizeGapVerification(links, studyById);
                  return (
                    <Card key={gap.id} className="space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold text-slate-900">{gap.title}</h3>
                            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                              {gap.validationStage === "formal" ? "Formal" : "Exploratory"}
                            </span>
                            {gap.formalOutcome && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                                {GAP_FORMAL_OUTCOME_LABELS[gap.formalOutcome]}
                              </span>
                            )}
                          </div>
                          {gap.cautiousFormulation && (
                            <p className="mt-1 text-sm text-slate-700">{gap.cautiousFormulation}</p>
                          )}
                          <p className="mt-1 text-xs text-slate-500">
                            Supporting: {stats.supportsCount} ({stats.exploratorySupportsCount} exploratory ·{" "}
                            {stats.formalIncludedSupportsCount} included) · Contradictory: {stats.challengesCount} ·
                            Prior reviews: {stats.previousReviewsCount}
                          </p>
                          <p className="mt-0.5 text-[11px] font-medium text-indigo-700">
                            Next suggested action: {stats.nextSuggestedAction}
                          </p>
                        </div>

                        {canContribute && (
                          <div className="flex flex-wrap items-center gap-2">
                            <ActionForm action={updateResearchGapStatus} className="flex flex-wrap items-center gap-1.5">
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="reviewId" value={review.id} />
                              <input type="hidden" name="gapId" value={gap.id} />
                              <select
                                name="status"
                                defaultValue={gap.status}
                                aria-label={`Status for gap ${gap.title}`}
                                className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                              >
                                {Object.entries(GAP_STATUS_LABELS).map(([val, lbl]) => (
                                  <option key={val} value={val}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>
                              <select
                                name="formalOutcome"
                                defaultValue={gap.formalOutcome ?? ""}
                                aria-label={`Formal outcome for gap ${gap.title}`}
                                className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                              >
                                <option value="">Outcome (formal)…</option>
                                {Object.entries(GAP_FORMAL_OUTCOME_LABELS).map(([val, lbl]) => (
                                  <option key={val} value={val}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>
                              <Button type="submit" variant="secondary" className="px-2 py-1 text-xs">
                                Save
                              </Button>
                            </ActionForm>
                            <ActionForm action={deleteResearchGap}>
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="reviewId" value={review.id} />
                              <input type="hidden" name="gapId" value={gap.id} />
                              <ConfirmButton
                                message="Remove this research gap?"
                                variant="ghost"
                                className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                              >
                                Delete
                              </ConfirmButton>
                            </ActionForm>
                          </div>
                        )}
                      </div>

                      {links.length > 0 && (
                        <ul className="divide-y divide-slate-100 rounded border border-slate-200 bg-slate-50/40 text-xs">
                          {links.map((link) => {
                            const st = studyById.get(link.studyId);
                            return (
                              <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                <div>
                                  <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold">
                                    {GAP_LINK_STANCE_LABELS[link.stance]}
                                  </span>
                                  <code className="mr-1 font-semibold">{st?.paperCode ?? "?"}</code>
                                  <span className="text-slate-700">{st?.title ?? "Study"}</span>
                                  <span className="ml-1.5 text-[10px] text-slate-500">({st?.pool ?? "?"})</span>
                                </div>
                                {canContribute && (
                                  <ActionForm action={removeGapStudyLink}>
                                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                    <input type="hidden" name="reviewId" value={review.id} />
                                    <input type="hidden" name="linkId" value={link.id} />
                                    <Button type="submit" variant="ghost" className="px-2 py-0.5 text-xs text-slate-500">
                                      Remove
                                    </Button>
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
                <AddResearchGapForm
                  tenantSlug={ctx.tenant.slug}
                  reviewId={review.id}
                  directionId={activeDir?.id}
                />
              </Card>
            )}
          </div>
        )}

        {activeTab === "existing-reviews" && (
          <div className="space-y-4">
            {directions.length > 0 && activeDir ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium text-slate-600">Comparison matrix for direction:</span>
                  {directions.map((d) => (
                    <Link
                      key={d.id}
                      href={`${baseExploreUrl}?tab=existing-reviews&direction=${d.id}`}
                      className={cn(
                        "rounded-full border px-3 py-1 font-medium",
                        d.id === activeDir.id
                          ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                          : "border-slate-200 bg-surface text-slate-700 hover:bg-slate-50",
                      )}
                    >
                      {d.title}
                    </Link>
                  ))}
                </div>
                <DirectionReviewMatrix
                  tenantSlug={ctx.tenant.slug}
                  reviewId={review.id}
                  basePath={ctx.basePath}
                  direction={activeDir}
                  dimensions={activeDirDimensions}
                  sharedReviews={existingReviews}
                  assessments={dirExistingRows.filter((r) => r.directionId === activeDir.id)}
                  canContribute={canContribute}
                />
              </>
            ) : (
              <EmptyState>Create a candidate direction first to configure direction-specific comparison matrices.</EmptyState>
            )}
          </div>
        )}
      </div>
    </>
  );
}
