"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { normalizeDoi } from "@/lib/bibtex";
import { conflictKindLabel, type ResolutionQueueKind } from "@/lib/prisma";
import { useToast } from "@/components/toast";
import { Button, Card, EmptyState, FormMessage, SelectField, cn } from "@/components/ui";
import {
  confirmConflictConsensus,
  postConflictMessage,
  proposeConflictConsensus,
  requestAdjudication,
  resolveScreeningEscalation,
} from "./actions";
import { ConflictResolveForm, StudyPdfPreviewToggle } from "./screening-workbench";

type CriterionOption = { id: string; code: string; description: string };
type RqOption = { id: string; code: string; question: string };

export type ConflictVoteView = {
  id: string;
  reviewerId: string;
  reviewerName: string;
  vote: "include" | "exclude" | "maybe";
  criterionCode: string | null;
  criterionDescription: string | null;
  reason: string | null;
  evidenceLocation: string | null;
  criterionChecks: { criterionCode: string; status: string; evidenceLocation: string | null }[];
};

export type ConflictMessageView = {
  id: string;
  authorId: string;
  authorName: string;
  kind: "comment" | "consensus_proposal" | "consensus_confirm" | "adjudication_request";
  screeningRound: number;
  body: string;
  proposedResolution: string | null;
  proposedCriterionCode: string | null;
  createdAtIso: string;
};

export type ConflictStudyCard = {
  studyId: string;
  paperCode: string;
  title: string;
  authors: string | null;
  venue: string | null;
  year: number | null;
  doi: string | null;
  abstract: string | null;
  pdfFileName: string | null;
  stage: "title_abstract" | "full_text";
  screeningRound: number;
  kind: "decision_conflict" | "reason_conflict";
  adjudicationRequested: boolean;
  canSeeVotes: boolean;
  stageVotes: ConflictVoteView[];
  messages: ConflictMessageView[];
};

export type EscalationCard = {
  id: string;
  studyId: string;
  paperCode: string;
  title: string;
  stage: "title_abstract" | "full_text";
  kind: "protocol_escalation" | "insufficient_information" | "retrieval_issue";
  summary: string;
  evidenceLocation: string | null;
  reporterName: string | null;
  createdAtIso: string;
  messages: ConflictMessageView[];
};

function ConsensusPanel({
  tenantSlug,
  reviewId,
  conflict,
  currentUserId,
  exclusionCriteria,
  researchQuestions,
}: {
  tenantSlug: string;
  reviewId: string;
  conflict: ConflictStudyCard;
  currentUserId: string;
  exclusionCriteria: CriterionOption[];
  researchQuestions: RqOption[];
}) {
  const toast = useToast();
  const [resolution, setResolution] = useState(conflict.stage === "title_abstract" ? "advance_ft" : "included");
  const [msgState, msgAction, msgPending] = useActionState(
    async (prev: Parameters<typeof postConflictMessage>[0], fd: FormData) => {
      const res = await postConflictMessage(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  const [propState, propAction, propPending] = useActionState(
    async (prev: Parameters<typeof proposeConflictConsensus>[0], fd: FormData) => {
      const res = await proposeConflictConsensus(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  const [confirmState, confirmAction, confirmPending] = useActionState(
    async (prev: Parameters<typeof confirmConflictConsensus>[0], fd: FormData) => {
      const res = await confirmConflictConsensus(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  const [adjState, adjAction, adjPending] = useActionState(
    async (prev: Parameters<typeof requestAdjudication>[0], fd: FormData) => {
      const res = await requestAdjudication(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  const currentRoundMessages = conflict.messages.filter((m) => m.screeningRound === conflict.screeningRound);
  const priorRoundMessages = conflict.messages.filter((m) => m.screeningRound < conflict.screeningRound);
  const latestProposal = [...currentRoundMessages].reverse().find((m) => m.kind === "consensus_proposal");

  return (
    <div className="space-y-3 border-t border-slate-200 pt-3">
      {/* Discussion log */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
          Discussion &amp; consensus — Round {conflict.screeningRound} ({currentRoundMessages.length})
        </h3>
        {currentRoundMessages.length > 0 && (
          <ul className="space-y-1.5 text-xs">
            {currentRoundMessages.map((m) => (
              <li
                key={m.id}
                className={cn(
                  "rounded-md border px-3 py-2",
                  m.kind === "consensus_proposal" && "border-indigo-200 bg-indigo-50/60",
                  m.kind === "adjudication_request" && "border-amber-200 bg-amber-50/60",
                  m.kind === "consensus_confirm" && "border-emerald-200 bg-emerald-50/60",
                  m.kind === "comment" && "border-slate-200 bg-slate-50",
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-slate-900">{m.authorName}</strong>
                  {m.kind === "consensus_proposal" && (
                    <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800">
                      Proposed consensus: {m.proposedResolution?.replace(/_/g, " ")}
                      {m.proposedCriterionCode ? ` (${m.proposedCriterionCode})` : ""}
                    </span>
                  )}
                  {m.kind === "adjudication_request" && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                      Escalated to adjudicator
                    </span>
                  )}
                  <span className="ml-auto text-[11px] text-slate-500">{m.createdAtIso.slice(0, 16).replace("T", " ")}</span>
                </div>
                <p className="mt-1 text-slate-700">{m.body}</p>
              </li>
            ))}
          </ul>
        )}
        {priorRoundMessages.length > 0 && (
          <details className="rounded-md border border-slate-200 bg-slate-50/70 p-2 text-xs">
            <summary className="cursor-pointer font-medium text-slate-600">
              Prior rounds history ({priorRoundMessages.length} archived)
            </summary>
            <ul className="mt-2 space-y-1 text-[11px] text-slate-500">
              {priorRoundMessages.map((m) => (
                <li key={m.id} className="rounded border border-slate-200 bg-surface px-2 py-1">
                  <strong>Round {m.screeningRound} · {m.authorName}</strong>{" "}
                  {m.kind === "consensus_proposal" && (
                    <span>(stale proposal: {m.proposedResolution?.replace(/_/g, " ")}) </span>
                  )}
                  — {m.body}
                </li>
              ))}
            </ul>
          </details>
        )}

        <form action={msgAction} className="flex flex-wrap gap-2">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="studyId" value={conflict.studyId} />
          <input type="hidden" name="stage" value={conflict.stage} />
          <input
            type="text"
            name="body"
            placeholder="Compare evidence or discuss criteria…"
            aria-label={`Discussion note for ${conflict.paperCode}`}
            className="min-w-48 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
          />
          <Button type="submit" variant="secondary" disabled={msgPending} className="px-3 py-1.5 text-xs">
            Post note
          </Button>
          {msgState?.message && <FormMessage error={msgState.message} />}
        </form>
      </div>

      {/* Confirm pending consensus proposal from another reviewer */}
      {latestProposal && latestProposal.authorId !== currentUserId && (
        <form
          action={confirmAction}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50/60 p-3 text-xs"
        >
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="messageId" value={latestProposal.id} />
          <div>
            <strong>{latestProposal.authorName}</strong> proposed consensus:{" "}
            <span className="font-semibold">{latestProposal.proposedResolution?.replace(/_/g, " ")}</span>
            {latestProposal.proposedCriterionCode && <> ({latestProposal.proposedCriterionCode})</>} — {latestProposal.body}
          </div>
          <Button type="submit" disabled={confirmPending} className="bg-emerald-600 px-3 py-1.5 text-xs hover:bg-emerald-700 dark:bg-[#059669] dark:text-white dark:hover:bg-[#047857]">
            Confirm consensus
          </Button>
          {confirmState?.message && <FormMessage error={confirmState.message} />}
        </form>
      )}

      {/* Propose consensus */}
      <details className="rounded-md border border-slate-200 bg-surface p-3 text-xs">
        <summary className="cursor-pointer font-medium text-indigo-700">Step 1: Propose reviewer consensus</summary>
        <form action={propAction} className="mt-2 space-y-2.5">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="studyId" value={conflict.studyId} />
          <FormMessage error={propState?.message} />
          <div className="grid gap-2 sm:grid-cols-3">
            <SelectField
              id={`cons-res-${conflict.studyId}`}
              label="Proposed decision"
              name="resolution"
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
              options={
                conflict.stage === "title_abstract"
                  ? [
                      { value: "advance_ft", label: "Send to full text" },
                      { value: "excluded_ta", label: "Exclude at title/abstract" },
                      { value: "background_only", label: "Background only" },
                    ]
                  : [
                      { value: "included", label: "Include in review" },
                      { value: "excluded_ft", label: "Exclude at full text" },
                      { value: "background_only", label: "Background only" },
                    ]
              }
            />
            <SelectField
              id={`cons-ec-${conflict.studyId}`}
              label={conflict.stage === "full_text" && resolution === "excluded_ft" ? "Exclusion criterion (required)" : "Exclusion criterion"}
              name="criterionId"
              placeholder="None"
              options={exclusionCriteria.map((c) => ({ value: c.id, label: `${c.code}: ${c.description.slice(0, 48)}` }))}
            />
            <div>
              <label htmlFor={`cons-reason-${conflict.studyId}`} className="block text-sm font-medium text-slate-700">
                Consensus rationale
              </label>
              <input
                id={`cons-reason-${conflict.studyId}`}
                type="text"
                name="reason"
                required
                placeholder="Shared evidence-based rationale"
                className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-2 text-xs text-slate-900"
              />
            </div>
          </div>
          {conflict.stage === "full_text" && resolution === "included" && researchQuestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium text-slate-700">RQs:</span>
              {researchQuestions.map((rq) => (
                <label key={rq.id} className="flex items-center gap-1">
                  <input type="checkbox" name="rqIds" value={rq.id} className="size-3.5 accent-indigo-600" />
                  <span>{rq.code}</span>
                </label>
              ))}
            </div>
          )}
          <Button type="submit" variant="secondary" disabled={propPending} className="px-3 py-1.5 text-xs">
            Propose consensus
          </Button>
        </form>
      </details>

      {/* Escalate unresolved conflict to adjudicator */}
      {!conflict.adjudicationRequested && (
        <form action={adjAction} className="flex flex-wrap items-center gap-2 text-xs">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="studyId" value={conflict.studyId} />
          <input
            type="text"
            name="note"
            placeholder="Optional note for adjudicator"
            className="min-w-44 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
          />
          <Button type="submit" variant="ghost" disabled={adjPending} className="border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs text-amber-900 hover:bg-amber-100">
            Escalate to adjudicator
          </Button>
          {adjState?.message && <FormMessage error={adjState.message} />}
        </form>
      )}
    </div>
  );
}

function EscalationResolveForm({
  tenantSlug,
  reviewId,
  escalationId,
}: {
  tenantSlug: string;
  reviewId: string;
  escalationId: string;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof resolveScreeningEscalation>[0], fd: FormData) => {
      const res = await resolveScreeningEscalation(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  return (
    <form action={formAction} className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="escalationId" value={escalationId} />
      <input
        type="text"
        name="resolutionNote"
        required
        placeholder="Document rule clarification or protocol amendment…"
        aria-label="Escalation resolution note"
        className="min-w-52 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
      />
      <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
        Resolve escalation
      </Button>
      {state?.message && <FormMessage error={state.message} />}
    </form>
  );
}

export function ConflictWorkbench({
  tenantSlug,
  basePath,
  reviewId,
  currentUserId,
  canManage,
  conflicts,
  escalations,
  exclusionCriteria,
  researchQuestions,
}: {
  tenantSlug: string;
  basePath: string;
  reviewId: string;
  currentUserId: string;
  canManage: boolean;
  conflicts: ConflictStudyCard[];
  escalations: EscalationCard[];
  exclusionCriteria: CriterionOption[];
  researchQuestions: RqOption[];
}) {
  const [queueFilter, setQueueFilter] = useState<"all" | ResolutionQueueKind>("all");

  const counts = {
    all: conflicts.length + escalations.length,
    decision_conflict: conflicts.filter((c) => c.kind === "decision_conflict").length,
    reason_conflict: conflicts.filter((c) => c.kind === "reason_conflict").length,
    protocol_escalation: escalations.filter((e) => e.kind === "protocol_escalation").length,
    insufficient_information: escalations.filter((e) => e.kind === "insufficient_information").length,
    retrieval_issue: escalations.filter((e) => e.kind === "retrieval_issue").length,
  };

  const visibleConflicts = conflicts.filter((c) => queueFilter === "all" || c.kind === queueFilter);
  const visibleEscalations = escalations.filter((e) => queueFilter === "all" || e.kind === queueFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5 text-xs">
        {(
          [
            ["all", `All (${counts.all})`],
            ["decision_conflict", `Decision conflicts (${counts.decision_conflict})`],
            ["reason_conflict", `Reason conflicts (${counts.reason_conflict})`],
            ["protocol_escalation", `Protocol escalations (${counts.protocol_escalation})`],
            ["insufficient_information", `Insufficient info (${counts.insufficient_information})`],
            ["retrieval_issue", `Retrieval issues (${counts.retrieval_issue})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setQueueFilter(key)}
            className={cn(
              "rounded-full border px-2.5 py-1 font-medium transition-colors",
              queueFilter === key
                ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-surface text-slate-600 hover:bg-slate-50",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {visibleConflicts.length === 0 && visibleEscalations.length === 0 ? (
        <EmptyState>No open conflicts or escalations in this queue.</EmptyState>
      ) : (
        <>
          {visibleConflicts.map((c) => (
            <Card key={c.studyId} className="space-y-3 border-amber-200">
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                  {c.paperCode}
                </code>
                <h2 className="font-semibold text-slate-900">{c.title}</h2>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                  {c.stage === "title_abstract" ? "Title & Abstract" : "Full-text"} · {conflictKindLabel(c.kind)}
                </span>
                {c.adjudicationRequested && (
                  <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-medium text-rose-800">
                    Awaiting adjudicator
                  </span>
                )}
                <Link
                  href={`${basePath}/reviews/${reviewId}/protocol`}
                  className="ml-auto text-xs font-medium text-indigo-700 underline"
                >
                  View protocol
                </Link>
              </div>

              <p className="text-xs text-slate-600">
                {[c.authors, c.venue, c.year].filter(Boolean).join(" · ")}
                {c.doi && (
                  <>
                    {" · "}
                    <a
                      href={`https://doi.org/${normalizeDoi(c.doi) ?? c.doi}`}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-indigo-600 hover:underline"
                    >
                      doi:{normalizeDoi(c.doi) ?? c.doi}
                    </a>
                  </>
                )}
              </p>

              {c.abstract && (
                <p className="rounded bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700">{c.abstract}</p>
              )}

              {c.pdfFileName && (
                <StudyPdfPreviewToggle
                  tenantSlug={tenantSlug}
                  reviewId={reviewId}
                  studyId={c.studyId}
                  paperCode={c.paperCode}
                  pdfFileName={c.pdfFileName}
                />
              )}

              {c.canSeeVotes ? (
                <div className="grid gap-3 md:grid-cols-2" role="list" aria-label="Independent reviewer votes">
                  {c.stageVotes.map((v) => (
                    <div
                      key={v.id}
                      role="listitem"
                      className="rounded-md border border-slate-200 bg-slate-50/70 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-slate-900">{v.reviewerName}</strong>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 font-semibold uppercase",
                            v.vote === "include" && "bg-emerald-100 text-emerald-800",
                            v.vote === "exclude" && "bg-rose-100 text-rose-800",
                            v.vote === "maybe" && "bg-amber-100 text-amber-900",
                          )}
                        >
                          {v.vote}
                        </span>
                      </div>
                      {v.criterionCode && (
                        <p className="mt-1 font-medium text-slate-800">
                          {v.criterionCode}
                          {v.criterionDescription ? ` — ${v.criterionDescription}` : ""}
                        </p>
                      )}
                      {v.reason && <p className="mt-1 text-slate-700">{v.reason}</p>}
                      {v.evidenceLocation && (
                        <p className="mt-1 text-[11px] text-indigo-700">Evidence: {v.evidenceLocation}</p>
                      )}
                      {v.criterionChecks.length > 0 && (
                        <ul className="mt-2 space-y-0.5 border-t border-slate-200 pt-1.5 text-[11px] text-slate-600">
                          {v.criterionChecks.map((ck, i) => (
                            <li key={i}>
                              <strong>{ck.criterionCode}:</strong> {ck.status.replace(/_/g, " ")}
                              {ck.evidenceLocation ? ` (${ck.evidenceLocation})` : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs italic text-slate-500">
                  Individual reviewer votes are hidden (dual-blind) — only voting reviewers and managers can inspect them.
                </p>
              )}

              {c.canSeeVotes && (
                <ConsensusPanel
                  tenantSlug={tenantSlug}
                  reviewId={reviewId}
                  conflict={c}
                  currentUserId={currentUserId}
                  exclusionCriteria={exclusionCriteria}
                  researchQuestions={researchQuestions}
                />
              )}

              {canManage ? (
                <ConflictResolveForm
                  tenantSlug={tenantSlug}
                  reviewId={reviewId}
                  studyId={c.studyId}
                  stage={c.stage}
                  adjudicationRequested={c.adjudicationRequested}
                  exclusionCriteria={exclusionCriteria.filter(
                    () => true,
                  )}
                  researchQuestions={researchQuestions}
                />
              ) : (
                <p className="text-xs text-slate-500">
                  Seek consensus above or wait for the designated adjudicator/supervisor to finalize.
                </p>
              )}
            </Card>
          ))}

          {visibleEscalations.map((e) => (
            <Card key={e.id} className="space-y-2 border-indigo-200">
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                  {e.paperCode}
                </code>
                <h2 className="font-semibold text-slate-900">{e.title}</h2>
                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-800">
                  {conflictKindLabel(e.kind)}
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {e.stage === "title_abstract" ? "Title & Abstract" : "Full-text"}
                </span>
                <Link
                  href={`${basePath}/reviews/${reviewId}/protocol`}
                  className="ml-auto text-xs font-medium text-indigo-700 underline"
                >
                  Open protocol
                </Link>
              </div>
              <p className="text-sm text-slate-800">{e.summary}</p>
              <p className="text-xs text-slate-500">
                Flagged by {e.reporterName ?? "reviewer"} · {e.createdAtIso.slice(0, 16).replace("T", " ")}
                {e.evidenceLocation && <> · Location: {e.evidenceLocation}</>}
                {" · "}Study remains pending (no blinded votes exposed).
              </p>
              {canManage && (
                <EscalationResolveForm tenantSlug={tenantSlug} reviewId={reviewId} escalationId={e.id} />
              )}
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
