import { DraftForm } from "../draft";
// =============================================================
// MANUSCRIPT OUTLINE, HYBRID VENUES & PROMOTE TO SUBMISSION
// (/t/[slug]/reviews/[id]/manuscript)
// Implements Guide §27 (manuscript structure), §28 (venue selection
// & submission package checklist), Option C hybrid venues, and
// one-click Promote to Paper Submission.
// =============================================================

import { ConfirmButton } from "@/components/confirm-button";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  projects,
  libraryReferences,
  reviewManuscriptVersions,
  reviewChecklists,
  reviewQuestions,
  reviewStudyTaxonomy,
  reviewTaxonomyNodes,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewStudies,
  reviewTargetVenues,
  submissions,
  users,
  venues,
} from "@/db/schema";
import {
  TARGET_VENUE_STATUS_LABELS,
  VENUE_REVIEW_POLICY_LABELS,
  submissionPackageChecklistRows,
} from "@/lib/review-synthesis";
import { loadReviewFinalExportReadiness } from "@/lib/export-readiness";
import { resolveReviewFeatures } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { requireTenantAccess } from "@/lib/tenant";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, ProgressBar, cn } from "@/components/ui";
import { DisabledModuleCard } from "../disabled-module-card";
import { ReviewHeader } from "../review-header";
import {
  deleteTargetVenue,
  syncSubmission,
  reorderVenue,
  updateSubmissionPackageItem,
  updateTargetVenueStatus,
} from "./actions";
import { AddTargetVenueForm, ManuscriptDraftForm, PromoteReviewForm } from "./manuscript-workbench";

export const metadata = { title: "Manuscript & Venues" };

export default async function ReviewManuscriptPage(props: PageProps<"/t/[slug]/reviews/[id]/manuscript">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canContribute, canManage, canCreateSubmissions } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  if (!features.manuscriptWorkspace) {
    return (
      <>
        <ReviewHeader
          basePath={ctx.basePath}
          review={review}
          group={group}
          linkedProject={null}
          approverName={null}
          lockerName={null}
          activeTab="manuscript"
        />
        <DisabledModuleCard
          tenantSlug={ctx.tenant.slug}
          basePath={ctx.basePath}
          reviewId={review.id}
          featureKey="manuscriptWorkspace"
          canManage={canManage}
        />
      </>
    );
  }

  const [
    evalRes,
    targetVenues,
    tenantVenues,
    studies,
    initialSubChecklist,
    [linkedProject],
    [linkedSubmission],
    [approver],
    [locker],
  ] = await Promise.all([
    loadReviewFinalExportReadiness(ctx.tenant.id, review),
    db
      .select()
      .from(reviewTargetVenues)
      .where(and(eq(reviewTargetVenues.tenantId, ctx.tenant.id), eq(reviewTargetVenues.reviewId, review.id)))
      .orderBy(reviewTargetVenues.position, reviewTargetVenues.createdAt, reviewTargetVenues.id),
    db
      .select({ id: venues.id, name: venues.name, type: venues.type })
      .from(venues)
      .where(eq(venues.tenantId, ctx.tenant.id))
      .orderBy(asc(venues.name)),
    db
      .select({
        rqIds: reviewStudies.rqIds,
        paperCode: reviewStudies.paperCode,
        id: reviewStudies.id,
        title: libraryReferences.title,
        citationKey: libraryReferences.citationKey,
        venue: libraryReferences.venue,
        year: libraryReferences.year,
        pool: reviewStudies.pool,
        finalDecision: reviewStudies.finalDecision,
      })
      .from(reviewStudies)
      .innerJoin(
        libraryReferences,
        and(
          eq(libraryReferences.id, reviewStudies.referenceId),
          eq(libraryReferences.tenantId, ctx.tenant.id),
          eq(libraryReferences.groupId, review.groupId),
        ),
      )
      .where(and(eq(reviewStudies.tenantId, ctx.tenant.id), eq(reviewStudies.reviewId, review.id))),
    db
      .select()
      .from(reviewChecklists)
      .where(and(eq(reviewChecklists.reviewId, review.id), eq(reviewChecklists.kind, "submission_package")))
      .orderBy(asc(reviewChecklists.position)),
    review.projectId
      ? db
          .select({ id: projects.id, title: projects.title })
          .from(projects)
          .where(
            and(
              eq(projects.id, review.projectId),
              eq(projects.groupId, review.groupId),
              eq(projects.tenantId, ctx.tenant.id),
            ),
          )
      : Promise.resolve([]),
    review.submissionId
      ? db
          .select({ id: submissions.id, title: submissions.title })
          .from(submissions)
          .where(
            and(
              eq(submissions.id, review.submissionId),
              eq(submissions.groupId, review.groupId),
              eq(submissions.tenantId, ctx.tenant.id),
            ),
          )
      : Promise.resolve([]),
    review.topicApprovedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.topicApprovedById))
      : Promise.resolve([]),
    review.protocolLockedById
      ? db.select({ name: users.name }).from(users).where(eq(users.id, review.protocolLockedById))
      : Promise.resolve([]),
  ]);

  const subChecklist = submissionPackageChecklistRows(review.id).map(
    (row) => initialSubChecklist.find((r) => r.itemKey === row.itemKey) ?? { ...row, note: null },
  );
  const history = await db
    .select()
    .from(reviewManuscriptVersions)
    .where(eq(reviewManuscriptVersions.reviewId, review.id))
    .orderBy(reviewManuscriptVersions.version);
  const included = studies.filter((s) => s.pool === "formal" && s.finalDecision === "included");
  const includedCount = included.length;
  const primaryLinkedVenue =
    targetVenues.find((tv) => tv.status === "primary" && tv.venueId)?.venueId ??
    targetVenues.find((tv) => tv.venueId)?.venueId ??
    "";
  const checklistDone = subChecklist.filter((i) => i.done).length;
  const exportBase = `/api/t/${ctx.tenant.slug}/reviews/${review.id}/export`;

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
        activeTab="manuscript"
      />

      <div className="space-y-6">
        {/* ---------- Export Package & Promote to Paper Submission ---------- */}
        <Card className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Export package &amp; publication pipeline</h2>
              <p className="text-xs text-slate-600">
                Download labeled draft/working files anytime, or open{" "}
                <Link href={`${ctx.basePath}/reviews/${review.id}/reporting`} className="font-medium text-indigo-700 underline">
                  Reporting &amp; PRISMA
                </Link>{" "}
                to track external manuscript versions, immutable evidence packages, and final export checks.
              </p>
            </div>
            <Link
              href={`${ctx.basePath}/reviews/${review.id}/reporting`}
              className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100"
            >
              Open Reporting &amp; PRISMA →
            </Link>
          </div>
          {!evalRes.readiness.canExportFinal && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <strong>Final publication export paused ({evalRes.readiness.blockers.length} blocker{evalRes.readiness.blockers.length === 1 ? "" : "s"}):</strong>{" "}
              Draft downloads below remain enabled.{" "}
              <Link href={`${ctx.basePath}/reviews/${review.id}/reporting`} className="font-semibold underline">
                View blockers →
              </Link>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {[
              { label: "Download submission bundle (.zip)", href: exportBase + "?format=bundle" },
              { label: "Word (.docx)", href: exportBase + "?format=docx" },
              { label: "Evidence workbook (.xlsx)", href: exportBase + "?format=xlsx" },
              { label: "Review archive (.json)", href: exportBase + "?format=json" },
              { label: "PRISMA 16b exclusions", href: exportBase + "?format=csv-exclusions" },
              { label: "PRISMA checklist", href: exportBase + "?format=csv-prisma" },
              { label: "Verified gaps", href: exportBase + "?format=csv-verified-gaps" },
              { label: "Quality CSV", href: exportBase + "?format=csv-quality" },
              { label: "Structured extraction CSV", href: exportBase + "?format=csv-values" },
              { label: "IEEEtran (.tex)", href: exportBase + "?format=latex&publisher=ieee" },
              { label: "Elsevier (.tex)", href: exportBase + "?format=latex&publisher=elsevier" },
              { label: "Markdown (.md)", href: `${exportBase}?format=markdown` },
              { label: "LaTeX (.tex)", href: `${exportBase}?format=latex` },
              { label: "VOSviewer CSV", href: `${exportBase}?format=vosviewer-csv` },
              { label: "Included (.bib)", href: `${exportBase}?format=bib&pool=included` },
              { label: "Review PRISMA checklist", href: ctx.basePath + "/reviews/" + review.id + "/screening?view=prisma" },
              { label: "PRISMA SVG", href: `${exportBase}?format=prisma-svg` },
              { label: "Quality SVG", href: `${exportBase}?format=quality-svg` },
              { label: "Synthesis SVG", href: `${exportBase}?format=synthesis-svg` },
            ].map((item) => (
              <a
                key={item.label}
                href={item.href}
                download={item.href.startsWith("/api/")}
                className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {item.label}
              </a>
            ))}
          </div>

          {linkedSubmission ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              <span>
                ✓ Promoted to paper submission: <strong>{linkedSubmission.title}</strong>
              </span>
              {canManage && (
                <ActionForm action={syncSubmission}>
                  <input type="hidden" name="tenantSlug" value={slug} />
                  <input type="hidden" name="reviewId" value={review.id} />
                  <ConfirmButton message="Replace the drafting submission’s title and abstract with the saved review text?">
                    Sync title and abstract
                  </ConfirmButton>
                </ActionForm>
              )}
              <Link
                href={`${ctx.basePath}/submissions/${linkedSubmission.id}`}
                className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-[#059669] dark:text-white dark:hover:bg-[#047857]"
              >
                Open paper submission →
              </Link>
            </div>
          ) : canCreateSubmissions || canManage ? (
            <PromoteReviewForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              tenantVenues={tenantVenues.map((v) => ({ id: v.id, name: v.name }))}
              defaultVenueId={primaryLinkedVenue}
              includedCount={includedCount}
            />
          ) : (
            <p className="text-xs text-slate-500">
              You do not have permission to promote this review to a paper submission.
            </p>
          )}
        </Card>

        <EvidenceMaps studies={included} reviewId={review.id} tenantId={ctx.tenant.id} />
        {/* ---------- Target Venues Shortlist (Option C, §28) ---------- */}
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Target venues shortlist (§28)</h2>
            <p className="text-xs text-slate-600">
              Verify current scope, indexing, systematic-review policies, fees, and author guidelines before submitting. You
              can link shared workspace{" "}
              <Link href={`${ctx.basePath}/venues`} className="text-indigo-600 underline">
                Venues
              </Link>{" "}
              or track review-specific candidates here.
            </p>
          </div>

          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full min-w-[760px] divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Venue</th>
                  <th className="px-3 py-2.5 font-semibold">Accepts SLRs</th>
                  <th className="px-3 py-2.5 font-semibold">Indexing &amp; Fees</th>
                  <th className="px-3 py-2.5 font-semibold">Expectations / Fit</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-surface">
                {targetVenues.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                      No target venues shortlisted yet.
                    </td>
                  </tr>
                ) : (
                  targetVenues.map((tv) => (
                    <tr key={tv.id} className="hover:bg-slate-50/50">
                      <td className="px-3 py-2.5 align-top">
                        <div className="font-medium text-slate-900">
                          {tv.website ? (
                            <a
                              href={tv.website}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="text-indigo-600 hover:underline"
                            >
                              {tv.name}
                            </a>
                          ) : (
                            tv.name
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                          <span>{tv.venueType ?? "journal"}</span>
                          {tv.venueId && <span className="rounded bg-indigo-50 px-1 text-indigo-700">Workspace venue</span>}
                          {tv.authorGuidelinesUrl && (
                            <a
                              href={tv.authorGuidelinesUrl}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="text-indigo-600 underline"
                            >
                              Guidelines
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-top whitespace-nowrap">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[11px] font-medium",
                            tv.acceptsReviews === "yes" && "bg-emerald-50 text-emerald-800",
                            tv.acceptsReviews === "conditional" && "bg-amber-50 text-amber-800",
                            tv.acceptsReviews === "no" && "bg-rose-50 text-rose-700",
                            tv.acceptsReviews === "unknown" && "bg-slate-100 text-slate-600",
                          )}
                        >
                          {VENUE_REVIEW_POLICY_LABELS[tv.acceptsReviews]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-top text-slate-700">
                        <div>{tv.indexingStatus || "—"}</div>
                        {tv.feeNote && <div className="text-[11px] text-slate-500">{tv.feeNote}</div>}
                      </td>
                      <td className="max-w-xs px-3 py-2.5 align-top text-slate-700">
                        {tv.scopeFit && <div>{tv.scopeFit}</div>}
                        {tv.methodExpectations && <div className="text-[11px] text-slate-500">{tv.methodExpectations}</div>}
                        {tv.notes && <div className="text-[11px] text-slate-500">{tv.notes}</div>}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        {canContribute ? (
                          <ActionForm
                            action={updateTargetVenueStatus}
                            success="Status updated"
                            className="flex items-center gap-1"
                          >
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="targetId" value={tv.id} />
                            <select
                              name="status"
                              defaultValue={tv.status}
                              aria-label={`Status for venue ${tv.name}`}
                              className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-[11px] text-slate-900"
                            >
                              {Object.entries(TARGET_VENUE_STATUS_LABELS).map(([val, lbl]) => (
                                <option key={val} value={val}>
                                  {lbl}
                                </option>
                              ))}
                            </select>
                            <Button type="submit" variant="secondary" className="px-2 py-1 text-[11px]">
                              Save
                            </Button>
                          </ActionForm>
                        ) : (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            {TARGET_VENUE_STATUS_LABELS[tv.status]}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                        {canContribute && (
                          <>
                            <ActionForm action={reorderVenue}>
                              <input type="hidden" name="tenantSlug" value={slug} />
                              <input type="hidden" name="reviewId" value={review.id} />
                              <input type="hidden" name="targetId" value={tv.id} />
                              <button
                                disabled={tv === targetVenues[0]}
                                name="move"
                                value="up"
                                className="p-2 disabled:opacity-30"
                                aria-label={"Move " + tv.name + " up"}
                              >
                                ↑
                              </button>
                              <button
                                disabled={tv === targetVenues.at(-1)}
                                name="move"
                                value="down"
                                className="p-2 disabled:opacity-30"
                                aria-label={"Move " + tv.name + " down"}
                              >
                                ↓
                              </button>
                            </ActionForm>
                            <ActionForm action={deleteTargetVenue} success="Removed">
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="reviewId" value={review.id} />
                              <input type="hidden" name="targetId" value={tv.id} />
                              <ConfirmButton
                                message={`Remove ${tv.name} from this shortlist? The workspace venue will remain.`}
                                variant="ghost"
                                aria-label={`Delete target venue ${tv.name}`}
                                className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                              >
                                Delete
                              </ConfirmButton>
                            </ActionForm>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {canContribute &&
            targetVenues.map((target) => (
              <details key={target.id}>
                <summary className="cursor-pointer text-sm text-indigo-700">Edit {target.name}</summary>
                <AddTargetVenueForm
                  target={target}
                  tenantSlug={slug}
                  reviewId={review.id}
                  tenantVenues={tenantVenues}
                  venueTypes={ctx.tenant.venueTypes}
                />
              </details>
            ))}
          {canContribute && (
            <AddTargetVenueForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              tenantVenues={tenantVenues}
              venueTypes={ctx.tenant.venueTypes}
            />
          )}
        </Card>

        {/* ---------- §27 Structured Manuscript Outline ---------- */}
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Manuscript outline (§27)</h2>
            <p className="text-xs text-slate-600">
              Draft each section here; exported Markdown and LaTeX files include your drafts plus live tables from the
              review.
            </p>
          </div>
          <details>
            <summary className="cursor-pointer text-sm">Version history ({history.length})</summary>
            {history.reverse().map((v) => (
              <details key={v.id}>
                <summary>
                  Version {v.version} · archived {v.createdAt.toISOString()}
                </summary>
                {Object.entries(v.draft).map(([key, text]) => (
                  <p key={key} className="whitespace-pre-wrap break-words">
                    <strong>{key}</strong> {text}
                  </p>
                ))}
              </details>
            ))}
          </details>
          {canContribute ? (
            <ManuscriptDraftForm
              tenantSlug={ctx.tenant.slug}
              reviewId={review.id}
              version={review.manuscriptVersion}
              citations={included}
              draft={review.manuscriptDraft}
            />
          ) : (
            <p className="text-xs text-slate-500">
              Read-only access — download Markdown or LaTeX above to view the full manuscript draft.
            </p>
          )}
        </Card>

        {/* ---------- §28 Submission Package Checklist ---------- */}
        <Card>
          <h2 className="font-semibold text-slate-900">Submission package checklist (§28)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Verify required submission components before sending the manuscript for peer review.
          </p>
          <div className="mt-3">
            <ProgressBar done={checklistDone} total={subChecklist.length} label="Submission package progress" />
          </div>
          <ul className="mt-3 divide-y divide-slate-100" aria-label="Submission package checklist">
            {subChecklist.map((item) => (
              <li key={item.itemKey} className="space-y-2 py-2.5 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className={item.done ? "text-slate-500 line-through" : "text-slate-800"}>{item.label}</span>
                  {canContribute ? (
                    <ActionForm action={updateSubmissionPackageItem} success={item.done ? "Unchecked" : "Checked"}>
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="reviewId" value={review.id} />
                      <input type="hidden" name="itemId" value={item.itemKey} />
                      <input type="hidden" name="mode" value="toggle" />
                      <Button
                        type="submit"
                        variant="secondary"
                        aria-pressed={item.done}
                        aria-label={item.done ? `Uncheck: ${item.label}` : `Check: ${item.label}`}
                        className={cn("px-2 py-1 text-xs", item.done && "border-emerald-200 bg-emerald-50 text-emerald-800")}
                      >
                        {item.done ? "✓ Done" : "Mark"}
                      </Button>
                    </ActionForm>
                  ) : (
                    <span className="text-xs text-slate-500">{item.done ? "✓ Done" : "Open"}</span>
                  )}
                </div>
                {canContribute ? (
                  <DraftForm name={`package:${item.itemKey}`}
                    action={updateSubmissionPackageItem}
                    success="Note saved"
                    className="flex flex-wrap items-center gap-2 print:hidden"
                  >
                    <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                    <input type="hidden" name="reviewId" value={review.id} />
                    <input type="hidden" name="itemId" value={item.itemKey} />
                    <input type="hidden" name="mode" value="note" />
                    <input
                      type="text"
                      name="note"
                      defaultValue={item.note ?? ""}
                      placeholder="File name, link, or status note"
                      aria-label={`Note for ${item.label}`}
                      className="min-w-0 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                    />
                    <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-indigo-600">
                      Save note
                    </SubmitButton>
                  </DraftForm>
                ) : (
                  item.note && <p className="text-xs text-slate-500">Note: {item.note}</p>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

async function EvidenceMaps({
  studies,
  reviewId,
  tenantId,
}: {
  studies: { id: string; rqIds: string[]; venue: string | null; year: number | null }[];
  reviewId: string;
  tenantId: string;
}) {
  if (!studies.length) return null;
  const v = reviewExtractionValues,
    f = reviewExtractionFields;
  const [questions, themes] = await Promise.all([
    db
      .select({ id: reviewQuestions.id, code: reviewQuestions.code })
      .from(reviewQuestions)
      .where(eq(reviewQuestions.reviewId, reviewId)),
    db
      .select({ studyId: reviewStudyTaxonomy.studyId, theme: reviewTaxonomyNodes.name })
      .from(reviewStudyTaxonomy)
      .innerJoin(
        reviewTaxonomyNodes,
        and(
          eq(reviewStudyTaxonomy.nodeId, reviewTaxonomyNodes.id),
          eq(reviewTaxonomyNodes.reviewId, reviewId),
          eq(reviewTaxonomyNodes.tenantId, tenantId),
        ),
      )
      .where(and(eq(reviewStudyTaxonomy.reviewId, reviewId), eq(reviewStudyTaxonomy.tenantId, tenantId))),
  ]);
  const rqById = new Map(questions.map((q) => [q.id, q.code]));
  const rqByStudy = new Map(studies.map((s) => [s.id, s.rqIds]));
  const tagged = themes.flatMap((t) =>
    (rqByStudy.get(t.studyId) ?? []).flatMap((id) => {
      const code = rqById.get(id);
      return code ? [[code, t.theme] as const] : [];
    }),
  );
  const observations = await db
    .select({ study: v.studyId, value: v.value, label: f.label })
    .from(v)
    .innerJoin(f, and(eq(v.fieldId, f.id), eq(f.reviewId, reviewId), eq(f.tenantId, tenantId)))
    .where(and(eq(v.reviewId, reviewId), eq(v.tenantId, tenantId), eq(v.status, "extracted")));
  const byStudy = new Map<string, Map<string, string>>();
  for (const { study, value, label } of observations) {
    if (!value) continue;
    const row = byStudy.get(study) ?? new Map<string, string>();
    row.set(label, value);
    byStudy.set(study, row);
  }
  const pairs = studies.flatMap((s) => {
    const row = Array.from(byStudy.get(s.id) ?? []);
    const method = row.find(([label]) => /method|algorithm|model|architecture/i.test(label))?.[1];
    const dataset = row.find(([label]) => /dataset|benchmark|testbed/i.test(label))?.[1];
    return method && dataset ? [[method, dataset] as const] : [];
  });
  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-semibold">Evidence maps · {studies.length} included studies</h2>
      <Heatmap
        title="Publication trends by venue and year"
        pairs={studies.map((s) => [s.venue || "Unknown venue", String(s.year ?? "Unknown year")])}
      />
      <Heatmap title="Research question × theme" pairs={tagged} />
      <Heatmap title="Method × dataset" pairs={pairs} />
      <p className="text-xs text-slate-600">
        The second map uses the first reported method or model and dataset or benchmark field per study.{" "}
        {studies.length - pairs.length} studies lack a complete pair.
      </p>
    </Card>
  );
}

function Heatmap({ title, pairs }: { title: string; pairs: ReadonlyArray<readonly [string, string]> }) {
  const counts = new Map<string, Map<string, number>>();
  const columns = new Map<string, number>();
  const totals = new Map<string, number>();
  let peak = 1;
  for (const [row, col] of pairs) {
    const rowCounts = counts.get(row) ?? new Map<string, number>();
    const value = (rowCounts.get(col) ?? 0) + 1;
    rowCounts.set(col, value);
    counts.set(row, rowCounts);
    peak = Math.max(peak, value);
    columns.set(col, (columns.get(col) ?? 0) + 1);
    totals.set(row, (totals.get(row) ?? 0) + 1);
  }
  const cols = Array.from(columns.keys()).sort().slice(0, 40);
  const rows = Array.from(counts.keys())
    .sort((a, b) => totals.get(b)! - totals.get(a)!)
    .slice(0, 60);
  return (
    <details open={pairs.length > 0}>
      <summary className="cursor-pointer text-sm font-medium">
        {title} · {pairs.length} observations
      </summary>
      {pairs.length > 0 && (
        <div className="mt-2 max-h-80 overflow-auto">
          <table className="w-full text-center text-xs">
            <thead className="sticky top-0 bg-surface">
              <tr>
                <th scope="col">Category</th>
                {cols.map((c) => (
                  <th className="max-w-52 break-words p-2" key={c}>
                    {c}
                  </th>
                ))}
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row}>
                  <th scope="row" className="max-w-48 break-words p-2 text-left">
                    {row}
                  </th>
                  {cols.map((c) => {
                    const n = counts.get(row)?.get(c) ?? 0;
                    return (
                      <td
                        key={c}
                        className="border border-slate-200 p-2"
                        style={{ backgroundColor: "rgba(99,102,241," + (n / peak) * 0.45 + ")" }}
                      >
                        {n}
                      </td>
                    );
                  })}
                  <td>{totals.get(row)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Total</th>
                {cols.map((c) => (
                  <td key={c}>{columns.get(c)}</td>
                ))}
                <td>{pairs.length}</td>
              </tr>
            </tfoot>
          </table>
          {(rows.length < counts.size || cols.length < columns.size) && (
            <p className="text-xs">
              Showing {rows.length} of {counts.size} rows and {cols.length} of {columns.size} columns. Totals include all
              categories.
            </p>
          )}
        </div>
      )}
    </details>
  );
}
