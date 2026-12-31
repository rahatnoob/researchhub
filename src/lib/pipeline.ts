// =============================================================
// SUBMISSION PIPELINE — the state machine, in ONE place.
// The submission page asks `availableActions` which buttons to show;
// the server action asks `checkAction` before changing anything.
// Plain functions, no database: the caller passes in the facts.
//
//  drafting ──send for review──▶ internal_review ──(approve)──┐
//     ▲            ◀──request changes──┘                     │
//     │                                   mark as submitted ◀┘
//  start over                                   ▼
//  rejected ◀─┐                              submitted
//  accepted ◀─┼── record decision ◀── under_review ◀── mark under review
//  revision ◀─┘                           ▲
//     └──────────── resubmit ─────────────┘
//  accepted ──mark published──▶ published
// =============================================================

import type { DECISIONS, SUBMISSION_STATUSES } from "@/db/schema";

export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];
export type Decision = (typeof DECISIONS)[number];

export const SUBMISSION_STATUS_LABEL: Record<SubmissionStatus, string> = {
  drafting: "Drafting",
  internal_review: "Internal review",
  submitted: "Submitted",
  under_review: "Under review",
  revision: "Revision",
  accepted: "Accepted",
  rejected: "Rejected",
  published: "Published",
};

export const DECISION_LABEL: Record<Decision, string> = {
  minor_revision: "Minor revision",
  major_revision: "Major revision",
  accept: "Accept",
  reject: "Reject",
};

export const PIPELINE_ACTIONS = [
  "send_for_review",
  "approve",
  "request_changes",
  "mark_submitted",
  "mark_under_review",
  "record_decision",
  "resubmit",
  "mark_published",
  "start_over",
] as const;
export type PipelineAction = (typeof PIPELINE_ACTIONS)[number];

export const ACTION_LABEL: Record<PipelineAction, string> = {
  send_for_review: "Send for internal review",
  approve: "Approve",
  request_changes: "Request changes",
  mark_submitted: "Mark as submitted",
  mark_under_review: "Mark under review",
  record_decision: "Record decision",
  resubmit: "Resubmit",
  mark_published: "Mark published",
  start_over: "Start over for another venue",
};

// The facts about a submission that the rules need
export type PipelineState = {
  status: SubmissionStatus;
  approved: boolean;
  hasVenue: boolean;
  latestVersion: number; // 0 = nothing uploaded yet
  latestDecisionVersion: number | null; // latest version when the last decision came in
};

// Who is acting. Managers (admin / group supervisor) can do everything authors can.
export type PipelineActor = { isAuthor: boolean; isManager: boolean };

type Rule = {
  from: SubmissionStatus;
  alsoFrom?: (s: PipelineState) => boolean; // a second, special case where it's allowed
  who: "author" | "manager";
  requires?: (s: PipelineState) => string | null; // a reason when NOT allowed yet
};

const RULES: Record<PipelineAction, Rule> = {
  send_for_review: {
    from: "drafting",
    who: "author",
    requires: (s) => (s.latestVersion > 0 ? null : "Upload a manuscript PDF first."),
  },
  approve: {
    from: "internal_review",
    // A paper in revision normally keeps its approval, and resubmitting needs
    // one. If it's missing, the supervisor can give it here (it stays in revision).
    alsoFrom: (s) => s.status === "revision" && !s.approved,
    who: "manager",
    requires: (s) => (s.approved ? "It's already approved." : null),
  },
  request_changes: { from: "internal_review", who: "manager" },
  mark_submitted: {
    from: "internal_review",
    who: "author",
    requires: (s) =>
      !s.approved ? "The supervisor must approve it first." : !s.hasVenue ? "Choose a venue first." : null,
  },
  mark_under_review: { from: "submitted", who: "author" },
  record_decision: { from: "under_review", who: "author" },
  resubmit: {
    from: "revision",
    who: "author",
    requires: (s) =>
      !s.approved
        ? "The supervisor must approve it first."
        : s.latestVersion > (s.latestDecisionVersion ?? 0)
          ? null
          : "Upload a revised version before resubmitting.",
  },
  mark_published: { from: "accepted", who: "author" },
  start_over: { from: "rejected", who: "author" },
};

// null = allowed. Otherwise a short reason, shown to the user.
export function checkAction(state: PipelineState, actor: PipelineActor, action: PipelineAction): string | null {
  const rule = RULES[action];
  if (state.status !== rule.from && !rule.alsoFrom?.(state)) {
    return `That can't be done while the paper is "${SUBMISSION_STATUS_LABEL[state.status]}".`;
  }
  const roleOk = rule.who === "manager" ? actor.isManager : actor.isAuthor || actor.isManager;
  if (!roleOk) {
    return rule.who === "manager" ? "Only the group's supervisor can do that." : "Only the paper's authors can do that.";
  }
  return rule.requires?.(state) ?? null;
}

// The actions to show as buttons right now
export function availableActions(state: PipelineState, actor: PipelineActor): PipelineAction[] {
  return PIPELINE_ACTIONS.filter((a) => checkAction(state, actor, a) === null);
}

// Actions this user could take from this status but can't YET, with the reason
// (e.g. "Upload a revised version before resubmitting."), so the page can explain.
export function waitingActions(state: PipelineState, actor: PipelineActor) {
  return PIPELINE_ACTIONS.flatMap((a) => {
    const rule = RULES[a];
    const roleOk = rule.who === "manager" ? actor.isManager : actor.isAuthor || actor.isManager;
    const reason = rule.requires?.(state);
    return rule.from === state.status && roleOk && reason ? [{ action: a, reason }] : [];
  });
}

// Where a decision sends the paper
export function statusAfterDecision(decision: Decision): SubmissionStatus {
  if (decision === "accept") return "accepted";
  if (decision === "reject") return "rejected";
  return "revision";
}
