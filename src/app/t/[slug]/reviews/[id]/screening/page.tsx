import { DraftForm } from "../draft";
import { Criteria } from "../workspace";
import { screeningConflict } from "@/lib/prisma";
// =============================================================
// SCREENING QUEUE, CONFLICTS & LIVE PRISMA 2020
// (/t/[slug]/reviews/[id]/screening)
// Implements server-side dual-blind vote blinding, Cohen's κ,
// mandatory full-text exclusion reasons, and PRISMA 2020 checklist.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq, like } from "drizzle-orm";
import { db } from "@/db";
import {
  groupMembers,
  tenantMemberships,
  libraryReferences,
  projects,
  reviewChecklists,
  reviewConflictMessages,
  reviewCriteria,
  reviewQuestions,
  reviewScreeningEscalations,
  reviewScreeningVotes,
  reviewSearches,
  reviewStudies,
  reviewStudyCriterionChecks,
  reviewWorkspaceState,
  users,
} from "@/db/schema";
import {
  PRISMA_2020_ITEMS,
  computePrismaCounts,
  computeReviewerStageIrr,
  evaluateDualBlindStage,
  prismaChecklistRows,
  type StageIrrResult,
} from "@/lib/prisma";
import { resolveReviewFeatures } from "@/lib/review-templates";
import { getTenantReviewAccess } from "@/lib/reviews";
import { comparePaperCodes } from "@/lib/slr-ux";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { PrintButton } from "@/components/print-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, EmptyState, FilterLinks, ProgressBar, cn } from "@/components/ui";
import { ReviewHeader } from "../review-header";
import { StageFooter } from "../stage-footer";
import { assignScreening, updatePrismaChecklistItem } from "./actions";
import { PrismaDiagram } from "./prisma-diagram";
import {
  ConflictWorkbench,
  type ConflictMessageView,
  type ConflictStudyCard,
  type EscalationCard,
} from "./conflict-workbench";
import {
  DecidedStudiesWorkbench,
  ScreeningQueueWorkbench,
  type CriterionCheckMap,
  type DecidedStudyItem,
  type ScreeningQueueItem,
} from "./screening-workbench";

export const metadata = { title: "Screening & PRISMA" };

export default async function ReviewScreeningPage(props: PageProps<"/t/[slug]/reviews/[id]/screening">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const access = await getTenantReviewAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);

  const { review, group, canManage, canContribute } = access;
  const features = resolveReviewFeatures(review.enabledFeatures);
  const reviewers = canManage
    ? await db
        .select({ id: users.id, name: users.name })
        .from(groupMembers)
        .innerJoin(users, eq(users.id, groupMembers.userId))
        .innerJoin(
          tenantMemberships,
          and(eq(tenantMemberships.userId, users.id), eq(tenantMemberships.tenantId, ctx.tenant.id)),
        )
        .where(
          and(eq(groupMembers.groupId, group.id), eq(users.disabled, false), eq(tenantMemberships.disabled, false)),
        )
    : [];
  const isDualBlind = review.screeningMode === "dual_blind";
  const viewParam = textParam((await props.searchParams).view);
  const activeView = ["ta", "ft", "deferred", "conflicts", "decided", "prisma"].includes(viewParam) ? viewParam : "ta";

  const [
    searches,
    studies,
    votes,
    criteria,
    rqs,
    initialPrismaChecklist,
    criterionChecks,
    escalations,
    conflictMessages,
    myPersonalNoteRows,
    [linkedProject],
    [approver],
    [locker],
  ] = await Promise.all([
      db
        .select({
          sourceType: reviewSearches.sourceType,
          automationRemoved: reviewSearches.automationRemoved,
          otherRemoved: reviewSearches.otherRemoved,
          phase: reviewSearches.phase,
          recordsRetrieved: reviewSearches.recordsRetrieved,
          duplicatesRemoved: reviewSearches.duplicatesRemoved,
          concepts: reviewSearches.concepts,
        })
        .from(reviewSearches)
        .where(and(eq(reviewSearches.tenantId, ctx.tenant.id), eq(reviewSearches.reviewId, review.id))),
      db
        .select({
          id: reviewStudies.id,
          reportGroup: reviewStudies.reportGroup,
          assignedReviewerId: reviewStudies.assignedReviewerId,
          resolutionNote: reviewStudies.resolutionNote,
          resolutionMethod: reviewStudies.resolutionMethod,
          adjudicationRequestedAt: reviewStudies.adjudicationRequestedAt,
          retrievalNote: reviewStudies.retrievalNote,
          resolvedAt: reviewStudies.resolvedAt,
          paperCode: reviewStudies.paperCode,
          pool: reviewStudies.pool,
          discoveryMethod: reviewStudies.discoveryMethod,
          isReview: reviewStudies.isReview,
          isFoundational: reviewStudies.isFoundational,
          isPrimary: reviewStudies.isPrimary,
          abstract: reviewStudies.abstract,
          screeningStage: reviewStudies.screeningStage,
          screeningRound: reviewStudies.screeningRound,
          finalDecision: reviewStudies.finalDecision,
          fullTextStatus: reviewStudies.fullTextStatus,
          exclusionCriterionId: reviewStudies.exclusionCriterionId,
          exclusionReason: reviewStudies.exclusionReason,
          rqIds: reviewStudies.rqIds,
          pdfFileName: reviewStudies.pdfFileName,
          title: libraryReferences.title,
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
        .select({
          id: reviewScreeningVotes.id,
          studyId: reviewScreeningVotes.studyId,
          stage: reviewScreeningVotes.stage,
          reviewerId: reviewScreeningVotes.reviewerId,
          reviewerName: users.name,
          vote: reviewScreeningVotes.vote,
          criterionId: reviewScreeningVotes.criterionId,
          reason: reviewScreeningVotes.reason,
          evidenceLocation: reviewScreeningVotes.evidenceLocation,
        })
        .from(reviewScreeningVotes)
        .innerJoin(users, eq(reviewScreeningVotes.reviewerId, users.id))
        .where(and(eq(reviewScreeningVotes.tenantId, ctx.tenant.id), eq(reviewScreeningVotes.reviewId, review.id)))
        .orderBy(asc(reviewScreeningVotes.reviewerId), asc(reviewScreeningVotes.decidedAt)),
      db
        .select()
        .from(reviewCriteria)
        .where(eq(reviewCriteria.reviewId, review.id))
        .orderBy(asc(reviewCriteria.position)),
      db
        .select()
        .from(reviewQuestions)
        .where(eq(reviewQuestions.reviewId, review.id))
        .orderBy(asc(reviewQuestions.position)),
      db
        .select()
        .from(reviewChecklists)
        .where(and(eq(reviewChecklists.reviewId, review.id), eq(reviewChecklists.kind, "prisma_2020")))
        .orderBy(asc(reviewChecklists.position)),
      db
        .select()
        .from(reviewStudyCriterionChecks)
        .where(and(eq(reviewStudyCriterionChecks.tenantId, ctx.tenant.id), eq(reviewStudyCriterionChecks.reviewId, review.id))),
      db
        .select({
          id: reviewScreeningEscalations.id,
          studyId: reviewScreeningEscalations.studyId,
          stage: reviewScreeningEscalations.stage,
          kind: reviewScreeningEscalations.kind,
          status: reviewScreeningEscalations.status,
          summary: reviewScreeningEscalations.summary,
          evidenceLocation: reviewScreeningEscalations.evidenceLocation,
          createdAt: reviewScreeningEscalations.createdAt,
          reporterName: users.name,
        })
        .from(reviewScreeningEscalations)
        .leftJoin(users, eq(reviewScreeningEscalations.createdById, users.id))
        .where(
          and(
            eq(reviewScreeningEscalations.tenantId, ctx.tenant.id),
            eq(reviewScreeningEscalations.reviewId, review.id),
            eq(reviewScreeningEscalations.status, "open"),
          ),
        )
        .orderBy(asc(reviewScreeningEscalations.createdAt)),
      db
        .select({
          id: reviewConflictMessages.id,
          studyId: reviewConflictMessages.studyId,
          stage: reviewConflictMessages.stage,
          authorId: reviewConflictMessages.authorId,
          authorName: users.name,
          kind: reviewConflictMessages.kind,
          screeningRound: reviewConflictMessages.screeningRound,
          body: reviewConflictMessages.body,
          proposedResolution: reviewConflictMessages.proposedResolution,
          proposedCriterionId: reviewConflictMessages.proposedCriterionId,
          createdAt: reviewConflictMessages.createdAt,
        })
        .from(reviewConflictMessages)
        .innerJoin(users, eq(reviewConflictMessages.authorId, users.id))
        .where(and(eq(reviewConflictMessages.tenantId, ctx.tenant.id), eq(reviewConflictMessages.reviewId, review.id)))
        .orderBy(asc(reviewConflictMessages.createdAt)),
      db
        .select({ key: reviewWorkspaceState.key, value: reviewWorkspaceState.value })
        .from(reviewWorkspaceState)
        .where(
          and(
            eq(reviewWorkspaceState.tenantId, ctx.tenant.id),
            eq(reviewWorkspaceState.userId, ctx.user.id),
            eq(reviewWorkspaceState.reviewId, review.id),
            like(reviewWorkspaceState.key, "screen_note:%"),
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

  const prismaChecklist = prismaChecklistRows(review.id).map((template) => {
    const previous = initialPrismaChecklist.find((row) => row.itemKey === template.itemKey);
    return { ...template, id: template.itemKey, done: previous?.done ?? false, note: previous?.note ?? null };
  });
  const exclusionCriteria = criteria.filter((c) => c.kind === "exclusion");
  const criteriaById = new Map(criteria.map((c) => [c.id, { code: c.code, description: c.description }]));
  const prismaCounts = computePrismaCounts(searches, studies, criteriaById);

  const formalStudies = studies
    .filter((s) => s.pool === "formal")
    .sort((a, b) => comparePaperCodes(a.paperCode, b.paperCode));
  const suggestedIncludeTerms = [
    ...new Set(
      searches
        .flatMap((s) => (s.concepts ?? []).flatMap((c) => c.synonyms ?? []))
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ].slice(0, 12);
  const votesByStudyStage = (studyId: string, stage: "title_abstract" | "full_text") =>
    votes.filter((v) => v.studyId === studyId && v.stage === stage);

  // Per-stage inter-rater reliability (canonical Cohen's κ for 2 raters, Fleiss' κ for ≥3 raters)
  const formalStudyIds = new Set(formalStudies.map((s) => s.id));
  const taIrr = computeReviewerStageIrr(
    votes.filter((v) => v.stage === "title_abstract" && formalStudyIds.has(v.studyId)),
  );
  const ftIrr = computeReviewerStageIrr(votes.filter((v) => v.stage === "full_text" && formalStudyIds.has(v.studyId)));

  const formatIrr = (prefix: string, irr: StageIrrResult) => {
    if (irr.n === 0) return null;
    const pct = irr.observedAgreement !== null ? `${Math.round(irr.observedAgreement * 100)}%` : "";
    const sym = irr.method === "fleiss" ? "Fleiss κ" : "κ";
    if (irr.kappa === null) {
      return `${prefix} ${pct} agree (${sym} undef., n=${irr.n})`;
    }
    return `${prefix} ${sym} = ${irr.kappa.toFixed(2)} (${pct}, ${irr.label}, n=${irr.n})`;
  };

  const conflictStudies: {
    study: (typeof formalStudies)[number];
    stage: "title_abstract" | "full_text";
    stageVotes: typeof votes;
    reasonConflict?: boolean;
  }[] = [];

  if (isDualBlind) {
    for (const s of formalStudies) {
      if (s.finalDecision !== "pending") continue;
      const stage = s.screeningStage;
      const sv = votesByStudyStage(s.id, stage);
      if (sv.length >= 2) {
        const conflict = screeningConflict(sv, stage);
        const hasEcConflict = conflict === "reason";
        if (conflict) {
          conflictStudies.push({ study: s, stage, stageVotes: sv, reasonConflict: hasEcConflict });
        }
      }
    }
  }
  const conflictStudyIds = new Set(conflictStudies.map((c) => c.study.id));

  const taQueue = formalStudies.filter(
    (s) => s.finalDecision === "pending" && s.screeningStage === "title_abstract" && !conflictStudyIds.has(s.id),
  );
  const ftQueue = formalStudies.filter(
    (s) =>
      s.finalDecision === "pending" &&
      s.screeningStage === "full_text" &&
      s.fullTextStatus !== "not_retrieved" &&
      !conflictStudyIds.has(s.id),
  );
  const personalNoteByStudy = new Map<string, string>();
  for (const row of myPersonalNoteRows) {
    const studyId = row.key.slice("screen_note:".length);
    try {
      const val = JSON.parse(row.value) as { note?: unknown } | null;
      if (val && typeof val.note === "string") personalNoteByStudy.set(studyId, val.note);
    } catch {
      // ignore malformed note JSON
    }
  }

  const myChecksByStudy = new Map<string, CriterionCheckMap>();
  const checksByStudyReviewer = new Map<string, { criterionCode: string; status: string; evidenceLocation: string | null }[]>();
  for (const ck of criterionChecks) {
    if (ck.reviewerId === ctx.user.id) {
      const m = myChecksByStudy.get(ck.studyId) ?? {};
      m[ck.criterionId] = {
        status: ck.status,
        evidenceLocation: ck.evidenceLocation,
        note: ck.note,
      };
      myChecksByStudy.set(ck.studyId, m);
    }
    const key = `${ck.studyId}::${ck.reviewerId}`;
    const list = checksByStudyReviewer.get(key) ?? [];
    list.push({
      criterionCode: criteriaById.get(ck.criterionId)?.code ?? "EC",
      status: ck.status,
      evidenceLocation: ck.evidenceLocation,
    });
    checksByStudyReviewer.set(key, list);
  }

  const messagesByStudyStage = new Map<string, ConflictMessageView[]>();
  for (const msg of conflictMessages) {
    const key = `${msg.studyId}::${msg.stage}`;
    const list = messagesByStudyStage.get(key) ?? [];
    list.push({
      id: msg.id,
      authorId: msg.authorId,
      authorName: msg.authorName,
      kind: msg.kind,
      screeningRound: msg.screeningRound,
      body: msg.body,
      proposedResolution: msg.proposedResolution,
      proposedCriterionCode: msg.proposedCriterionId ? (criteriaById.get(msg.proposedCriterionId)?.code ?? null) : null,
      createdAtIso: msg.createdAt.toISOString(),
    });
    messagesByStudyStage.set(key, list);
  }

  const formalStudiesById = new Map(formalStudies.map((s) => [s.id, s]));
  const deferredStudies = formalStudies.filter((s) => {
    if (s.finalDecision !== "pending") return false;
    const sv = votesByStudyStage(s.id, s.screeningStage);
    return sv.some((v) => v.reviewerId === ctx.user.id && v.vote === "maybe");
  });
  const totalConflictsAndEscalations = conflictStudies.length + escalations.length;
  const openEscalationCountByStudy = new Map<string, number>();
  for (const e of escalations) {
    openEscalationCountByStudy.set(e.studyId, (openEscalationCountByStudy.get(e.studyId) ?? 0) + 1);
  }

  const decidedList = formalStudies.filter(
    (s) => s.finalDecision !== "pending" || (s.screeningStage === "full_text" && s.fullTextStatus === "not_retrieved"),
  );
  const prismaDone = prismaChecklist.filter((i) => i.done).length;
  const prismaSectionByKey = new Map(PRISMA_2020_ITEMS.map((i) => [i.key, i.section]));

  const eligibility = (
    <Criteria count={criteria.length}>
      {criteria.map((c) => (
        <p className="mt-2" key={c.id}>
          <strong>{c.code}</strong> {c.description}{" "}
          <span className="text-slate-500">{[c.domain, c.applicability].filter(Boolean).join(" · ")}</span>
        </p>
      ))}
    </Criteria>
  );

  return (
    <>
      <ReviewHeader
        basePath={ctx.basePath}
        review={review}
        group={group}
        linkedProject={linkedProject ?? null}
        approverName={approver?.name ?? null}
        lockerName={locker?.name ?? null}
        activeTab="screening"
      />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <FilterLinks
            label="Screening views"
            items={[
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=ta`,
                label: `Title & Abstract (${taQueue.length})`,
                active: activeView === "ta",
              },
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=ft`,
                label: `Full-text (${ftQueue.length})`,
                active: activeView === "ft",
              },
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=deferred`,
                label: `Deferred (${deferredStudies.length})`,
                active: activeView === "deferred",
              },
              ...(isDualBlind || escalations.length > 0
                ? [
                    {
                      href: `${ctx.basePath}/reviews/${review.id}/screening?view=conflicts`,
                      label: `Conflicts (${totalConflictsAndEscalations})`,
                      active: activeView === "conflicts",
                    },
                  ]
                : []),
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=decided`,
                label: `Decided (${decidedList.length})`,
                active: activeView === "decided",
              },
              {
                href: `${ctx.basePath}/reviews/${review.id}/screening?view=prisma`,
                label: "PRISMA 2020",
                active: activeView === "prisma",
              },
            ]}
          />
          {isDualBlind && (
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
              Dual-blind ·{" "}
              {[formatIrr("T/A", taIrr), formatIrr("FT", ftIrr)].filter(Boolean).join(" · ") ||
                "κ pending (≥2 votes needed)"}
            </span>
          )}
        </div>

        {!review.protocolLockedAt && (
          <Card>
            Formal screening requires a locked protocol.{" "}
            <Link className="underline" href={`${ctx.basePath}/reviews/${review.id}/protocol`}>
              Open protocol
            </Link>
          </Card>
        )}
        {(activeView === "decided" || activeView === "conflicts") && eligibility}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 print:hidden">
          {formalStudies.length > 0 && activeView !== "prisma" && (
            <>
              <progress
                className="h-1.5 w-24 accent-indigo-600"
                aria-label="Formal screening progress"
                value={decidedList.length}
                max={formalStudies.length}
              />
              <span>
                {decidedList.length} of {formalStudies.length} decided or unavailable
              </span>
            </>
          )}
          {prismaCounts.exploratoryCount > 0 && (
            <Link
              className="text-indigo-700 underline"
              href={`${ctx.basePath}/reviews/${review.id}/searches?pool=exploratory`}
            >
              {prismaCounts.exploratoryCount} exploratory · outside formal counts
            </Link>
          )}
          {canManage && formalStudies.length > 0 && activeView !== "prisma" && (
            <details className="ml-auto open:w-full open:rounded-lg open:border open:border-slate-200 open:bg-surface open:p-3">
              <summary className="cursor-pointer font-medium">Reviewer workload and assignment</summary>
              <p className="my-2 text-xs">Assignments organize work. A second independent reviewer can still vote.</p>
              {reviewers.map((person) => {
                const assigned = formalStudies.filter((s) => s.assignedReviewerId === person.id);
                return (
                  <p key={person.id}>
                    {person.name} · {assigned.filter((s) => s.finalDecision !== "pending").length} of {assigned.length}{" "}
                    assigned studies decided
                  </p>
                );
              })}
              <ActionForm action={assignScreening} className="mt-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <input type="hidden" name="reviewId" value={review.id} />
                <label>
                  Study
                  <select name="studyId" className="block max-w-52 rounded border bg-surface p-2">
                    {formalStudies
                      .filter((s) => s.finalDecision === "pending")
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.paperCode} ·{" "}
                          {reviewers.find((person) => person.id === s.assignedReviewerId)?.name ?? "Unassigned"} ·{" "}
                          {s.title}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Reviewer
                  <select name="reviewerId" className="block rounded border bg-surface p-2">
                    <option value="">Unassigned</option>
                    {reviewers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <SubmitButton variant="secondary">Save assignment</SubmitButton>
              </ActionForm>
            </details>
          )}
        </div>
        {/* ---------- Stage 1 & Stage 2 Screening Queue ---------- */}
        {(activeView === "ta" || activeView === "ft") &&
          (() => {
            const stage = activeView === "ta" ? ("title_abstract" as const) : ("full_text" as const);
            const rawQueue = activeView === "ta" ? taQueue : ftQueue;
            const queueItems: ScreeningQueueItem[] = rawQueue.map((study) => {
              const stageVotes = votesByStudyStage(study.id, stage);
              const myVote = stageVotes.find((v) => v.reviewerId === ctx.user.id) ?? null;
              const evalState = evaluateDualBlindStage(stageVotes);
              const showOtherVotes = !isDualBlind || (!!myVote && evalState.status !== "awaiting_second");
              return {
                id: study.id,
                paperCode: study.paperCode,
                title: study.title,
                authors: study.authors,
                year: study.year,
                venue: study.venue,
                doi: study.doi,
                abstract: study.abstract,
                fullTextStatus: study.fullTextStatus,
                retrievalNote: study.retrievalNote,
                pdfFileName: study.pdfFileName,
                assignedToMe: study.assignedReviewerId === ctx.user.id,
                rqIds: isDualBlind && !myVote ? [] : study.rqIds,
                personalNote: personalNoteByStudy.get(study.id) ?? "",
                criterionChecks: myChecksByStudy.get(study.id) ?? {},
                openEscalationCount: openEscalationCountByStudy.get(study.id) ?? 0,
                myVote: myVote
                  ? {
                      vote: myVote.vote,
                      criterionId: myVote.criterionId,
                      reason: myVote.reason,
                      evidenceLocation: myVote.evidenceLocation,
                    }
                  : null,
                dualBlindStatus: evalState.status,
                visibleVotes: showOtherVotes
                  ? stageVotes.map((v) => ({ id: v.id, reviewerName: v.reviewerName, vote: v.vote }))
                  : [],
              };
            });
            return (
              <ScreeningQueueWorkbench
                key={stage}
                tenantSlug={ctx.tenant.slug}
                basePath={ctx.basePath}
                reviewId={review.id}
                stage={stage}
                isDualBlind={isDualBlind}
                canContribute={canContribute && !!review.protocolLockedAt}
                canManage={canManage}
                eligibility={eligibility}
                items={queueItems}
                allCriteria={criteria
                  .filter((c) => c.applicability !== (stage === "title_abstract" ? "Full text" : "Title and abstract"))
                  .map((c) => ({ id: c.id, code: c.code, description: c.description, kind: c.kind }))}
                exclusionCriteria={exclusionCriteria.filter(
                  (c) => c.applicability !== (stage === "title_abstract" ? "Full text" : "Title and abstract"),
                )}
                researchQuestions={rqs}
                suggestedIncludeTerms={suggestedIncludeTerms}
              />
            );
          })()}

        {/* ---------- Deferred Queue (Decide later) ---------- */}
        {activeView === "deferred" && (
          <Card className="space-y-3">
            <div>
              <h2 className="font-semibold text-slate-900">Deferred studies ({deferredStudies.length})</h2>
              <p className="text-xs text-slate-500">
                Papers you marked “Decide later” remain pending until you submit a final include or exclude decision.
              </p>
            </div>
            {deferredStudies.length === 0 ? (
              <EmptyState>No deferred papers in your queue right now.</EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {deferredStudies.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <code className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                        {s.paperCode}
                      </code>
                      <span className="font-medium text-slate-900">{s.title}</span>
                      <span className="ml-2 text-xs text-slate-500">
                        {s.screeningStage === "title_abstract" ? "Title & Abstract" : "Full-text"}
                      </span>
                    </div>
                    <Link
                      href={`${ctx.basePath}/reviews/${review.id}/screening?view=${s.screeningStage === "title_abstract" ? "ta" : "ft"}&mode=focus&paper=${s.id}`}
                      className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                    >
                      Resume decision →
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {/* ---------- Conflicts & Escalations Tab ---------- */}
        {activeView === "conflicts" && (isDualBlind || escalations.length > 0) && (
          <ConflictWorkbench
            tenantSlug={ctx.tenant.slug}
            basePath={ctx.basePath}
            reviewId={review.id}
            currentUserId={ctx.user.id}
            canManage={canManage}
            exclusionCriteria={exclusionCriteria.map((c) => ({ id: c.id, code: c.code, description: c.description }))}
            researchQuestions={rqs}
            conflicts={conflictStudies.map(({ study, stage, stageVotes, reasonConflict }): ConflictStudyCard => {
              const canSeeVotes = canManage || stageVotes.some((v) => v.reviewerId === ctx.user.id);
              return {
                studyId: study.id,
                paperCode: study.paperCode,
                title: study.title,
                authors: study.authors,
                venue: study.venue,
                year: study.year,
                doi: study.doi,
                abstract: study.abstract,
                pdfFileName: study.pdfFileName,
                stage,
                screeningRound: study.screeningRound,
                kind: reasonConflict ? "reason_conflict" : "decision_conflict",
                adjudicationRequested: Boolean(study.adjudicationRequestedAt),
                canSeeVotes,
                stageVotes: canSeeVotes
                  ? stageVotes.map((v) => ({
                      id: v.id,
                      reviewerId: v.reviewerId,
                      reviewerName: v.reviewerName,
                      vote: v.vote,
                      criterionCode: v.criterionId ? (criteriaById.get(v.criterionId)?.code ?? null) : null,
                      criterionDescription: v.criterionId ? (criteriaById.get(v.criterionId)?.description ?? null) : null,
                      reason: v.reason,
                      evidenceLocation: v.evidenceLocation,
                      criterionChecks: checksByStudyReviewer.get(`${study.id}::${v.reviewerId}`) ?? [],
                    }))
                  : [],
                messages: canSeeVotes ? (messagesByStudyStage.get(`${study.id}::${stage}`) ?? []) : [],
              };
            })}
            escalations={escalations.map((e): EscalationCard => {
              const st = formalStudiesById.get(e.studyId);
              return {
                id: e.id,
                studyId: e.studyId,
                paperCode: st?.paperCode ?? "—",
                title: st?.title ?? "Study",
                stage: e.stage,
                kind: e.kind,
                summary: e.summary,
                evidenceLocation: e.evidenceLocation,
                reporterName: e.reporterName,
                createdAtIso: e.createdAt.toISOString(),
                messages: [],
              };
            })}
          />
        )}

        {/* ---------- Decided List ---------- */}
        {activeView === "decided" && (
          <DecidedStudiesWorkbench
            tenantSlug={ctx.tenant.slug}
            basePath={ctx.basePath}
            reviewId={review.id}
            canReopen={!!review.protocolLockedAt && canContribute && (!isDualBlind || canManage)}
            studies={decidedList.map(
              (s): DecidedStudyItem => ({
                id: s.id,
                paperCode: s.paperCode,
                title: s.title,
                authors: s.authors,
                year: s.year,
                venue: s.venue,
                finalDecision: s.finalDecision,
                fullTextStatus: s.fullTextStatus,
                screeningStage: s.screeningStage,
                resolutionNote: s.resolutionNote,
                exclusionSummary:
                  s.exclusionCriterionId && criteriaById.has(s.exclusionCriterionId)
                    ? `${criteriaById.get(s.exclusionCriterionId)!.code}: ${criteriaById.get(s.exclusionCriterionId)!.description}`
                    : s.exclusionReason || null,
                pdfFileName: s.pdfFileName,
              }),
            )}
          />
        )}

        {/* ---------- PRISMA 2020 Diagram & 42-item Checklist ---------- */}
        {activeView === "prisma" && (
          <div className="space-y-6">
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-slate-900">PRISMA 2020 flow diagram (§23)</h2>
                  <p className="text-xs text-slate-500">
                    Computed live from formal searches, deduplication counts, screening decisions, and exclusion
                    reasons.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 print:hidden">
                  <Link
                    href={`${ctx.basePath}/reviews/${review.id}/reporting`}
                    className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    Open Reporting &amp; PRISMA workspace →
                  </Link>
                  <a
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=prisma-svg`}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Download SVG
                  </a>
                  <a
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=bib&pool=included`}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Export included (.bib)
                  </a>
                  <a
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=ris&pool=included`}
                    download
                    className="rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Export included (.ris)
                  </a>
                  <a
                    className="p-2 text-xs underline"
                    href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=csv-exclusions`}
                  >
                    Excluded reports (16b)
                  </a>
                  {features.prismaChecklist && (
                    <a
                      className="p-2 text-xs underline"
                      href={`/api/t/${ctx.tenant.slug}/reviews/${review.id}/export?format=csv-prisma`}
                    >
                      Checklist CSV
                    </a>
                  )}
                  <PrintButton />
                </div>
              </div>
              <PrismaDiagram counts={prismaCounts} />
              <div className="mt-3 flex flex-wrap gap-2 text-xs print:hidden">
                <Link
                  href={`${ctx.basePath}/reviews/${review.id}/searches?pool=formal`}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                >
                  Records screened: <strong>{prismaCounts.dbRecordsScreened}</strong> →
                </Link>
                <Link
                  href={`${ctx.basePath}/reviews/${review.id}/screening?view=decided`}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                >
                  Not retrieved: <strong>{prismaCounts.dbReportsNotRetrieved + prismaCounts.otherReportsNotRetrieved}</strong> →
                </Link>
                <Link
                  href={`${ctx.basePath}/reviews/${review.id}/screening?view=decided`}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                >
                  Excluded (FT): <strong>{prismaCounts.dbExcludedFT + prismaCounts.otherExcludedFT}</strong> →
                </Link>
                <Link
                  href={`${ctx.basePath}/reviews/${review.id}/studies?pool=included`}
                  className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800 hover:bg-emerald-100"
                >
                  Included studies: <strong>{prismaCounts.totalIncluded}</strong> ({prismaCounts.dbIncluded + prismaCounts.otherIncluded} reports) →
                </Link>
              </div>
            </Card>

            {features.prismaChecklist ? (
              <Card>
                <h2 className="font-semibold text-slate-900">PRISMA 2020 reporting checklist (42 items)</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Track where each item is reported in your manuscript. PRISMA is a reporting guideline, not a quality
                  score.
                </p>
                <div className="mt-3">
                  <ProgressBar
                    done={prismaDone}
                    total={prismaChecklist.length}
                    label="PRISMA 2020 checklist progress"
                  />
                </div>
                <ul className="mt-3 divide-y divide-slate-100" aria-label="PRISMA 2020 checklist">
                  {prismaChecklist.map((item) => (
                    <li key={item.id} className="space-y-2 py-2.5 text-sm">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="mr-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                            {prismaSectionByKey.get(item.itemKey) ?? "Item"}
                          </span>
                          <span className={item.done ? "text-slate-500 line-through" : "text-slate-800"}>
                            {item.label}
                          </span>
                        </div>
                        {canContribute && (
                          <ActionForm action={updatePrismaChecklistItem} success={item.done ? "Unchecked" : "Checked"}>
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="reviewId" value={review.id} />
                            <input type="hidden" name="itemId" value={item.id} />
                            <input type="hidden" name="mode" value="toggle" />
                            <Button
                              type="submit"
                              variant="secondary"
                              aria-pressed={item.done}
                              aria-label={item.done ? `Uncheck PRISMA: ${item.label}` : `Check PRISMA: ${item.label}`}
                              className={cn(
                                "px-2 py-1 text-xs",
                                item.done && "border-emerald-200 bg-emerald-50 text-emerald-800",
                              )}
                            >
                              {item.done ? "✓ Done" : "Mark"}
                            </Button>
                          </ActionForm>
                        )}
                      </div>
                      {canContribute ? (
                        <DraftForm
                          name={`prisma:${item.id}`}
                          action={updatePrismaChecklistItem}
                          success="Location note saved"
                          className="flex flex-wrap items-center gap-2 print:hidden"
                        >
                          <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                          <input type="hidden" name="reviewId" value={review.id} />
                          <input type="hidden" name="itemId" value={item.id} />
                          <input type="hidden" name="mode" value="note" />
                          <input
                            type="text"
                            name="note"
                            defaultValue={item.note ?? ""}
                            placeholder="Reported location (e.g. Section 2.2, p. 4)"
                            aria-label={`Location note for ${item.label}`}
                            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                          />
                          <SubmitButton variant="ghost" className="px-2 py-1 text-xs text-indigo-600">
                            Save note
                          </SubmitButton>
                        </DraftForm>
                      ) : (
                        item.note && <p className="text-xs text-slate-500">Location: {item.note}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            ) : (
              canManage && (
                <p className="text-xs text-slate-500 print:hidden">
                  Optional 42-item PRISMA 2020 checklist is turned off. Enable it under{" "}
                  <Link href={`${ctx.basePath}/reviews/${review.id}`} className="text-indigo-600 underline">
                    Overview → Configure optional SLR modules
                  </Link>{" "}
                  if needed.
                </p>
              )
            )}
          </div>
        )}
        <StageFooter step="screening" />
      </div>
    </>
  );
}
