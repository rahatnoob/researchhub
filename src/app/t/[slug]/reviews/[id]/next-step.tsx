"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { DECISION_LABEL, type Decision, type SubmissionStatus } from "@/lib/pipeline";
import { PIPELINE_STATUS_META, type ReviewPipelineSummary } from "@/lib/review-progress";
import { SubmissionStatusBadge } from "@/components/ui";
import { useWorkspace } from "./workspace";

export function NextStep({
  priority,
  guided,
  guidedDetail,
  summary,
  done,
  total,
  assigned,
  conflicts,
  draftImportBatches = 0,
  openEscalations = 0,
  missingFullText = 0,
  unresolvedImpactCount = 0,
  pendingVerificationCount = 0,
  evidencePackagesCount = 0,
  finalExportBlockersCount = 0,
  finalExportCanExport = false,
  linkedSubmission = null,
}: {
  priority: string[] | null;
  guided: string[];
  guidedDetail?: string;
  summary: ReviewPipelineSummary;
  done: number;
  total: number;
  assigned: number;
  conflicts: number;
  draftImportBatches?: number;
  openEscalations?: number;
  missingFullText?: number;
  unresolvedImpactCount?: number;
  pendingVerificationCount?: number;
  evidencePackagesCount?: number;
  finalExportBlockersCount?: number;
  finalExportCanExport?: boolean;
  linkedSubmission?: {
    id: string;
    title: string;
    status: SubmissionStatus;
    latestDecision: { round: number; decision: Decision } | null;
  } | null;
}) {
  const { root, resume, store, prefs } = useWorkspace();
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const drafts = [...store.saved.entries()].filter(([key]) => store.pending.get(key) !== null);
  const [expanded, setExpanded] = useState("");
  const [label, path] = priority ?? (drafts.length ? ["Review private drafts", "#drafts"] : guided);

  const hasIssues =
    conflicts > 0 ||
    openEscalations > 0 ||
    draftImportBatches > 0 ||
    missingFullText > 0 ||
    pendingVerificationCount > 0 ||
    unresolvedImpactCount > 0 ||
    summary.hasUnreviewedAmendment ||
    summary.searchesConfirmationInvalidated ||
    summary.reportingOutdated;

  return (
    <div className="space-y-4">
      {/* ---------- 6-Step Overall Progress Strip ---------- */}
      <section
        aria-label="Review pipeline progress"
        className="rounded-xl border border-slate-200 bg-surface p-5 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Overall SLR progress</h2>
            <p className="text-xs text-slate-500">
              Calculated from completed research activities. Optional modules never block completion.
            </p>
          </div>
          <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            {summary.completedSteps}/{summary.totalSteps} steps complete ({summary.percent}%)
          </span>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-indigo-600 transition-all"
            style={{ width: `${summary.percent}%` }}
          />
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {summary.steps.map((step, i) => {
            const meta = PIPELINE_STATUS_META[step.status];
            return (
              <Link
                key={step.key}
                href={root + step.href}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs hover:border-indigo-300 hover:bg-slate-50"
              >
                <span className="min-w-0 truncate font-medium text-slate-800">
                  <span aria-hidden="true" className={`mr-1.5 ${meta.textClass}`}>
                    {meta.symbol}
                  </span>
                  {i + 1}. {step.label}
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.pillClass}`}>
                  {step.badge}
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-[3fr_2fr]">
        <section className="rounded-xl border border-indigo-200 bg-surface p-5 shadow-xs">
          <p className="text-xs font-semibold tracking-wide text-indigo-700 uppercase">Recommended next</p>
          <h2 className="mt-2 text-xl font-semibold text-slate-900">{label}</h2>
          {guidedDetail && !priority && !drafts.length && (
            <p className="mt-1.5 text-sm text-slate-600">{guidedDetail}</p>
          )}
          {prefs.mode === "Beginner" && (
            <p className="mt-2 text-xs text-slate-500">
              Your team’s workflow phase and computed activity stage can differ. Jump to any section from the sidebar.
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-4 text-sm font-medium">
            <Link href={root + path} className="rounded-lg bg-indigo-600 px-4 py-2.5 text-white hover:bg-indigo-700">
              Continue →
            </Link>
            {resume && (
              <Link className="text-indigo-700" href={root + resume}>
                Resume {resume.slice(1).split("?")[0]}
              </Link>
            )}
          </div>
          {drafts.length > 0 && (
            <div id="drafts" className="mt-4 space-y-2 text-sm">
              {drafts.map(([key, draft]) => (
                <details
                  key={key}
                  open={expanded === key}
                  onToggle={(event) => {
                    if (event.currentTarget.open) setExpanded(key);
                    else setExpanded((current) => (current === key ? "" : current));
                  }}
                >
                  <summary className="cursor-pointer">Private draft · {key.split(":")[0]}</summary>
                  {expanded === key && (
                    <pre className="my-2 whitespace-pre-wrap">
                      {Object.entries(draft.edits)
                        .map(([name, values]) => name + " · " + values.join(", "))
                        .join("\n")}
                    </pre>
                  )}
                  <Link className="text-indigo-700" href={root + draft.path + "#draft-" + key}>
                    Open form
                  </Link>
                  <button
                    type="button"
                    className="ml-4 py-2 text-slate-600 underline"
                    onClick={() => {
                      if (window.confirm("Permanently discard this private draft?")) {
                        store.stage(key, null);
                        void store.flush(key);
                      }
                    }}
                  >
                    Discard
                  </button>
                </details>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-surface p-5 text-sm shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Outstanding issues &amp; status</h2>
            <span
              className={
                finalExportCanExport
                  ? "rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"
                  : "rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900"
              }
            >
              {finalExportCanExport ? "Export ready" : `${finalExportBlockersCount} export blockers`}
            </span>
          </div>
          <p className="mt-2.5 text-xs text-slate-600">
            Screening: {done} of {total} decided · Assigned to you: {assigned} awaiting a vote
          </p>
          <div className="my-2.5 h-1.5 rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-indigo-600" style={{ width: (100 * done) / (total || 1) + "%" }} />
          </div>

          <div className="space-y-1 text-xs">
            {summary.hasUnreviewedAmendment && (
              <p>
                <Link className="font-medium text-amber-800 underline" href={root + "/protocol#amendment-review"}>
                  ⚠ Post-lock protocol amendment awaiting review →
                </Link>
              </p>
            )}
            {summary.searchesConfirmationInvalidated && (
              <p>
                <Link className="font-medium text-amber-800 underline" href={root + "/searches#search-confirmation"}>
                  ⚠ Searches changed since last confirmation — re-confirm →
                </Link>
              </p>
            )}
            {summary.reportingOutdated && (
              <p>
                <Link className="font-medium text-amber-800 underline" href={root + "/reporting#reporting-confirmation"}>
                  ⚠ Reporting outdated after upstream evidence changes →
                </Link>
              </p>
            )}
            {conflicts > 0 && (
              <p>
                <Link className="font-medium text-amber-800 underline" href={root + "/screening?view=conflicts"}>
                  ⚠ {conflicts} unresolved screening conflict{conflicts === 1 ? "" : "s"} →
                </Link>
              </p>
            )}
            {openEscalations > 0 && (
              <p>
                <Link className="text-indigo-700 underline" href={root + "/screening?view=conflicts"}>
                  {openEscalations} open protocol / retrieval escalation{openEscalations === 1 ? "" : "s"} →
                </Link>
              </p>
            )}
            {draftImportBatches > 0 && (
              <p>
                <Link className="text-indigo-700 underline" href={root + "/searches?section=imports"}>
                  {draftImportBatches} draft import batch{draftImportBatches === 1 ? "" : "es"} awaiting release →
                </Link>
              </p>
            )}
            {missingFullText > 0 && (
              <p>
                <Link className="text-indigo-700 underline" href={root + "/screening?view=ft&pdf=no_pdf"}>
                  {missingFullText} full-text paper{missingFullText === 1 ? "" : "s"} missing PDF →
                </Link>
              </p>
            )}
            {pendingVerificationCount > 0 && (
              <p>
                <Link className="text-indigo-700 underline" href={root + "/studies?sheet=extraction&pool=included"}>
                  {pendingVerificationCount} extracted value{pendingVerificationCount === 1 ? "" : "s"} awaiting verification →
                </Link>
              </p>
            )}
            {unresolvedImpactCount > 0 && (
              <p>
                <Link className="font-medium text-amber-800 underline" href={root + "/synthesis?view=answers#impact-review"}>
                  ⚠ {unresolvedImpactCount} finding{unresolvedImpactCount === 1 ? "" : "s"} / answer
                  {unresolvedImpactCount === 1 ? "" : "s"} need impact review →
                </Link>
              </p>
            )}
            {!hasIssues && (
              <p className="text-slate-500">No urgent conflicts or stale reviews right now.</p>
            )}
            {evidencePackagesCount > 0 && (
              <p className="pt-1">
                <Link className="text-indigo-700 underline" href={root + "/reporting#evidence-packages"}>
                  {evidencePackagesCount} archived evidence package{evidencePackagesCount === 1 ? "" : "s"} →
                </Link>
              </p>
            )}
          </div>

          {linkedSubmission && (
            <div className="mt-3 border-t border-slate-100 pt-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-800">Submission:</span>
                <SubmissionStatusBadge status={linkedSubmission.status} />
              </div>
              {linkedSubmission.latestDecision && (
                <p className="mt-0.5 text-slate-600">
                  Round {linkedSubmission.latestDecision.round}: {DECISION_LABEL[linkedSubmission.latestDecision.decision]}
                </p>
              )}
              <Link
                className="mt-1 inline-block text-indigo-700 underline"
                href={root.replace(/\/reviews\/[^/]+$/, "") + "/submissions/" + linkedSubmission.id}
              >
                Open linked submission →
              </Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
