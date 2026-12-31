"use client";

import { useSearchParams } from "next/navigation";
import { useWorkspace } from "../workspace";
import { useDraftAction, DraftStatus } from "../draft";

import Link from "next/link";
import { useActionState, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { normalizeDoi } from "@/lib/bibtex";
import { FULL_TEXT_STATUS_LABELS } from "@/lib/prisma";
import { parseHighlightTerms, segmentHighlightedText } from "@/lib/slr-ux";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { useToast } from "@/components/toast";
import { Button, Card, EmptyState, FormMessage, SelectField, cn } from "@/components/ui";
import { StudyPdfPreview } from "../study-pdf-preview";
import {
  bulkScreenStudies,
  castScreeningVote,
  createScreeningEscalation,
  reopenStudyScreening,
  resolveScreeningConflict,
  saveCriterionCheck,
  savePersonalScreeningNote,
  updateFullTextStatus,
} from "./actions";

const highlightListeners = new Set<() => void>();
const highlightMemoryFallback = new Map<string, string>();

function subscribeHighlights(cb: () => void) {
  highlightListeners.add(cb);
  if (typeof window !== "undefined") {
    window.addEventListener("storage", cb);
  }
  return () => {
    highlightListeners.delete(cb);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", cb);
    }
  };
}

function readHighlightStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? highlightMemoryFallback.get(key) ?? "";
  } catch {
    return highlightMemoryFallback.get(key) ?? "";
  }
}

function writeHighlightStorage(key: string, value: string): void {
  highlightMemoryFallback.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors; in-memory fallback still updates UI
  }
  for (const cb of highlightListeners) cb();
}

type CriterionOption = { id: string; code: string; description: string; kind?: "inclusion" | "exclusion" };
type RqOption = { id: string; code: string; question: string };
export type CriterionCheckMap = Record<string, { status: "met" | "not_met" | "unclear" | "not_applicable"; evidenceLocation: string | null; note: string | null }>;

export type ScreeningQueueItem = {
  assignedToMe: boolean;
  id: string;
  paperCode: string;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  doi: string | null;
  abstract: string | null;
  fullTextStatus: "unknown" | "sought" | "retrieved" | "not_retrieved";
  retrievalNote?: string | null;
  pdfFileName: string | null;
  rqIds: string[];
  personalNote?: string;
  criterionChecks?: CriterionCheckMap;
  openEscalationCount?: number;
  myVote: {
    vote: "include" | "exclude" | "maybe";
    criterionId: string | null;
    reason: string | null;
    evidenceLocation?: string | null;
  } | null;
  dualBlindStatus: "awaiting_votes" | "awaiting_second" | "agreed_include" | "agreed_exclude" | "conflict";
  /** Server-sanitized: empty array whenever peer votes must stay blinded. */
  visibleVotes: { id: string; reviewerName: string; vote: "include" | "exclude" | "maybe" }[];
};

export type DecidedStudyItem = {
  resolutionNote: string | null;
  id: string;
  paperCode: string;
  title: string;
  authors: string | null;
  year: number | null;
  venue: string | null;
  finalDecision: "pending" | "included" | "excluded_ta" | "excluded_ft" | "background_only";
  fullTextStatus: "unknown" | "sought" | "retrieved" | "not_retrieved";
  screeningStage: "title_abstract" | "full_text";
  exclusionSummary: string | null;
  pdfFileName: string | null;
};

function HighlightedText({
  text,
  includeTerms,
  excludeTerms,
}: {
  text: string;
  includeTerms: string[];
  excludeTerms: string[];
}) {
  const segments = useMemo(
    () => segmentHighlightedText(text, includeTerms, excludeTerms),
    [text, includeTerms, excludeTerms],
  );
  if (segments.length <= 1 && segments[0]?.kind === "plain") {
    return <>{text}</>;
  }
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === "include" ? (
          <mark key={i} className="rounded bg-emerald-100 px-0.5 text-emerald-950">
            {seg.text}
          </mark>
        ) : seg.kind === "exclude" ? (
          <mark key={i} className="rounded bg-rose-100 px-0.5 text-rose-950">
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

export function StudyPdfPreviewToggle({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  pdfFileName,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  pdfFileName: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-100"
        >
          {open ? "Hide PDF preview" : `Preview PDF (${pdfFileName})`}
        </button>
        <a
          href={`/api/t/${tenantSlug}/reviews/${reviewId}/studies/${studyId}/pdf?inline=1`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-slate-600 underline hover:text-slate-900"
        >
          Open in new tab
        </a>
        <a
          href={`/api/t/${tenantSlug}/reviews/${reviewId}/studies/${studyId}/pdf`}
          download
          className="text-slate-600 underline hover:text-slate-900"
        >
          Download
        </a>
      </div>
      {open && (
        <StudyPdfPreview
          tenantSlug={tenantSlug}
          reviewId={reviewId}
          studyId={studyId}
          paperCode={paperCode}
          pdfFileName={pdfFileName}
          heightClass="h-[520px]"
          className="mt-2"
        />
      )}
    </div>
  );
}

function PersonalNotePanel({
  tenantSlug,
  reviewId,
  studyId,
  initialNote,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  initialNote: string;
}) {
  const toast = useToast();
  const [note, setNote] = useState(initialNote);
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof savePersonalScreeningNote>[0], fd: FormData) => {
      const res = await savePersonalScreeningNote(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  return (
    <details className="mt-2 rounded-md border border-slate-200 bg-surface px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-slate-700">
        Personal screening note <span className="font-normal text-slate-500">(private — only visible to you)</span>
      </summary>
      <form action={formAction} className="mt-2 space-y-2">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <input type="hidden" name="studyId" value={studyId} />
        <textarea
          name="note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Private reading note (never shared with teammates or exports)…"
          aria-label="Personal screening note"
          className="block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
        />
        <div className="flex items-center gap-2">
          <Button type="submit" variant="secondary" disabled={pending} className="px-2.5 py-1 text-xs">
            {pending ? "Saving…" : "Save private note"}
          </Button>
          {state?.message && <FormMessage error={state.message} />}
        </div>
      </form>
    </details>
  );
}

function CriterionCheckRow({
  tenantSlug,
  reviewId,
  studyId,
  criterion,
  existing,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  criterion: CriterionOption;
  existing?: { status: "met" | "not_met" | "unclear" | "not_applicable"; evidenceLocation: string | null; note: string | null };
}) {
  const toast = useToast();
  const [status, setStatus] = useState(existing?.status ?? "");
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof saveCriterionCheck>[0], fd: FormData) => {
      const res = await saveCriterionCheck(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  return (
    <form action={formAction} className="grid gap-2 border-t border-slate-100 py-2 text-xs sm:grid-cols-[1fr_auto_1fr_auto]">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <input type="hidden" name="criterionId" value={criterion.id} />
      <div className="min-w-0">
        <span className="font-semibold text-slate-900">{criterion.code}</span>{" "}
        <span className="text-slate-600">{criterion.description}</span>
      </div>
      <select
        name="status"
        value={status}
        required
        aria-label={`Assessment for ${criterion.code}`}
        onChange={(e) => setStatus(e.target.value)}
        className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
      >
        <option value="">Unassessed</option>
        <option value="met">Met</option>
        <option value="not_met">Not met</option>
        <option value="unclear">Unclear</option>
        <option value="not_applicable">N/A</option>
      </select>
      <input
        type="text"
        name="evidenceLocation"
        defaultValue={existing?.evidenceLocation ?? ""}
        placeholder="Page / section / table"
        aria-label={`Evidence location for ${criterion.code}`}
        className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
      />
      <Button type="submit" variant="secondary" disabled={pending || !status} className="px-2 py-1 text-xs">
        Save
      </Button>
      {state?.message && <div className="sm:col-span-4"><FormMessage error={state.message} /></div>}
    </form>
  );
}

function EscalateIssuePanel({
  tenantSlug,
  reviewId,
  studyId,
  stage,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  stage: "title_abstract" | "full_text";
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof createScreeningEscalation>[0], fd: FormData) => {
      const res = await createScreeningEscalation(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  return (
    <details className="mt-2 rounded-md border border-indigo-200 bg-indigo-50/40 px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-indigo-800">
        Flag / escalate issue <span className="font-normal text-indigo-700">(keeps study pending without excluding)</span>
      </summary>
      <form action={formAction} className="mt-2 space-y-2">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <input type="hidden" name="studyId" value={studyId} />
        <input type="hidden" name="stage" value={stage} />
        <FormMessage error={state?.message} />
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            name="kind"
            aria-label="Escalation type"
            defaultValue="protocol_escalation"
            className="rounded border border-slate-300 bg-surface px-2 py-1.5 text-slate-900"
          >
            <option value="protocol_escalation">No predefined EC fits (protocol escalation)</option>
            <option value="insufficient_information">Insufficient information</option>
            <option value="retrieval_issue">Full-text retrieval issue</option>
          </select>
          <input
            type="text"
            name="evidenceLocation"
            placeholder="Optional page / section"
            className="rounded border border-slate-300 bg-surface px-2 py-1.5 text-slate-900"
          />
        </div>
        <textarea
          name="summary"
          required
          rows={2}
          placeholder="Explain why this paper needs clarification or a protocol amendment…"
          aria-label="Escalation summary"
          className="block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-slate-900"
        />
        <Button type="submit" variant="secondary" disabled={pending} className="px-3 py-1 text-xs">
          {pending ? "Escalating…" : "Send to review queue"}
        </Button>
      </form>
    </details>
  );
}

export function ScreeningVoteForm({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  stage,
  isDualBlind = false,
  exclusionCriteria,
  researchQuestions,
  existingVote,
  existingRqIds,
  formRef,
  showShortcuts = false,
  onRecorded,
  candidates,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  stage: "title_abstract" | "full_text";
  isDualBlind?: boolean;
  exclusionCriteria: CriterionOption[];
  researchQuestions: RqOption[];
  existingVote: {
    vote: "include" | "exclude" | "maybe";
    criterionId: string | null;
    reason: string | null;
    evidenceLocation?: string | null;
  } | null;
  existingRqIds: string[];
  formRef?: React.RefObject<HTMLFormElement | null>;
  showShortcuts?: boolean;
  onRecorded?: (id: string) => void;
  candidates?: string[];
}) {
  const toast = useToast();
  const [voteBase, setVoteBase] = useState(() => JSON.stringify(existingVote));
  const [state, formAction, pending] = useDraftAction(
    `vote:${stage}:${studyId}`,
    async (prev: Parameters<typeof castScreeningVote>[0], formData: FormData) => {
      for (const id of candidates ?? []) formData.append("nextCandidate", id);
      const res = await castScreeningVote(prev, formData);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setVoteBase(
          JSON.stringify({
            vote: formData.get("vote"),
            criterionId: formData.get("criterionId") || null,
            reason: String(formData.get("reason") ?? "").trim() || null,
            evidenceLocation: String(formData.get("evidenceLocation") ?? "").trim() || null,
          }),
        );
        if (res.nextId) onRecorded?.(res.nextId);
      }
      return res;
    },
    undefined,
  );
  const [showExcludeFields, setShowExcludeFields] = useState(
    Boolean(existingVote?.criterionId || existingVote?.reason || existingVote?.vote === "exclude"),
  );
  const selectedRqs = new Set(existingRqIds);

  return (
    <form
      ref={formRef}
      action={formAction}
      className="mt-3 space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-3"
    >
      <DraftStatus name={`vote:${stage}:${studyId}`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <input type="hidden" name="stage" value={stage} />
      <input type="hidden" name="voteBase" value={voteBase} />
      <FormMessage error={state?.message} />

      {stage === "full_text" && researchQuestions.length > 0 && (
        <fieldset>
          <legend className="text-xs font-medium text-slate-700">
            Which RQs does {paperCode} answer if included? (§10)
          </legend>
          <div className="mt-1.5 flex flex-wrap gap-3">
            {researchQuestions.map((rq) => (
              <label key={rq.id} className="flex items-center gap-1.5 text-xs text-slate-700">
                <input
                  type="checkbox"
                  name="rqIds"
                  value={rq.id}
                  defaultChecked={selectedRqs.has(rq.id)}
                  className="size-3.5 accent-indigo-600"
                />
                <span>{rq.code}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div hidden={stage === "title_abstract" && !showExcludeFields}>
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectField
            id={`vote-ec-${studyId}-${stage}`}
            label={
              stage === "full_text"
                ? "Exclusion criterion (required — predefined EC only)"
                : "Exclusion criterion (optional)"
            }
            name="criterionId"
            placeholder="None selected"
            defaultValue={existingVote?.criterionId ?? ""}
            options={exclusionCriteria.map((c) => ({ value: c.id, label: `${c.code}: ${c.description.slice(0, 60)}` }))}
          />
          <div>
            <label htmlFor={`vote-reason-${studyId}-${stage}`} className="block text-sm font-medium text-slate-700">
              Exclusion / decision note
            </label>
            <input
              id={`vote-reason-${studyId}-${stage}`}
              type="text"
              name="reason"
              defaultValue={existingVote?.reason ?? ""}
              placeholder={stage === "full_text" ? "Optional supporting rationale" : "Optional rationale"}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
            />
          </div>
          <div>
            <label htmlFor={`vote-loc-${studyId}-${stage}`} className="block text-sm font-medium text-slate-700">
              Evidence location
            </label>
            <input
              id={`vote-loc-${studyId}-${stage}`}
              type="text"
              name="evidenceLocation"
              defaultValue={existingVote?.evidenceLocation ?? ""}
              placeholder="e.g. p. 4, Section 3.2"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          name="vote"
          value="include"
          data-vote-btn="include"
          disabled={pending}
          className="bg-emerald-600 px-3 py-1.5 text-xs hover:bg-emerald-700 dark:bg-[#059669] dark:text-white dark:hover:bg-[#047857]"
        >
          {stage === "full_text" ? "Include" : "Send to full text"}
          {showShortcuts && <kbd className="ml-1.5 rounded bg-emerald-800/40 px-1 text-[10px]">I</kbd>}
        </Button>
        <Button
          type="submit"
          name="vote"
          value="maybe"
          data-vote-btn="maybe"
          variant="secondary"
          disabled={pending}
          className="px-3 py-1.5 text-xs"
        >
          Decide later
          {showShortcuts && <kbd className="ml-1.5 rounded bg-slate-200 px-1 text-[10px] text-slate-600">M</kbd>}
        </Button>
        <Button
          type="submit"
          name="vote"
          value="exclude"
          data-vote-btn="exclude"
          variant="danger"
          disabled={pending}
          className="px-3 py-1.5 text-xs"
        >
          Exclude
          {showShortcuts && <kbd className="ml-1.5 rounded bg-rose-800/40 px-1 text-[10px]">E</kbd>}
        </Button>
        {isDualBlind && (
          <span className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
            Independent vote (blinded)
          </span>
        )}
        {stage === "title_abstract" && (
          <button
            type="button"
            onClick={() => setShowExcludeFields((v) => !v)}
            className="text-xs font-medium text-slate-600 underline hover:text-slate-900"
          >
            {showExcludeFields ? "Hide reason fields" : "Add exclusion criterion / note"}
          </button>
        )}
        {existingVote && (
          <span className="ml-auto text-xs text-slate-600">
            Your vote: <strong className="capitalize">{existingVote.vote}</strong>
          </span>
        )}
      </div>
    </form>
  );
}

export function ScreeningQueueWorkbench({
  eligibility,
  tenantSlug,
  basePath,
  reviewId,
  stage,
  isDualBlind,
  canContribute,
  canManage,
  items,
  exclusionCriteria,
  allCriteria = [],
  researchQuestions,
  suggestedIncludeTerms,
}: {
  tenantSlug: string;
  basePath: string;
  reviewId: string;
  stage: "title_abstract" | "full_text";
  isDualBlind: boolean;
  canContribute: boolean;
  canManage: boolean;
  items: ScreeningQueueItem[];
  exclusionCriteria: CriterionOption[];
  allCriteria?: CriterionOption[];
  researchQuestions: RqOption[];
  eligibility: React.ReactNode;
  suggestedIncludeTerms: string[];
}) {
  const toast = useToast();
  const params = useSearchParams();
  const { prefs, change } = useWorkspace();
  const queueOpen = prefs.queue ?? true;
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [assignedOnly, setAssignedOnly] = useState(params.get("assigned") === "1");
  const pageSize = 25;
  const [order, setOrder] = useState(params.get("sort") ?? "code");
  const [unvotedOnly, setUnvotedOnly] = useState(params.get("unvoted") === "1");
  const [maybeOnly, setMaybeOnly] = useState(params.get("maybe") === "1");
  const [missingAbstractOnly, setMissingAbstractOnly] = useState(params.get("missing") === "1");
  const [pdfFilter, setPdfFilter] = useState<"all" | "has_pdf" | "no_pdf">(
    params.get("pdf") === "has_pdf" ? "has_pdf" : params.get("pdf") === "no_pdf" ? "no_pdf" : "all",
  );
  const [viewMode, setViewMode] = useState<"list" | "focus" | "pilot">(
    params.get("mode") === "list"
      ? "list"
      : params.get("mode") === "focus"
        ? "focus"
        : "focus",
  );
  const [pilot, setPilot] = useState<Record<string, string>>({});
  const [cursor, setCursor] = useState<{ id?: string; index: number }>({
    index: 0,
    id: params.get("paper") ?? undefined,
  });

  // Keyword highlighter state (persisted per review via useSyncExternalStore)
  const storageKey = `slr-highlights-${reviewId}`;
  const [showHighlighter, setShowHighlighter] = useState(false);
  const rawHighlightJson = useSyncExternalStore(
    subscribeHighlights,
    () => readHighlightStorage(storageKey),
    () => "",
  );
  const { includeRaw, excludeRaw } = useMemo(() => {
    if (!rawHighlightJson) return { includeRaw: "", excludeRaw: "" };
    try {
      const parsed = JSON.parse(rawHighlightJson) as { inc?: string; exc?: string };
      return {
        includeRaw: typeof parsed.inc === "string" ? parsed.inc : "",
        excludeRaw: typeof parsed.exc === "string" ? parsed.exc : "",
      };
    } catch {
      return { includeRaw: "", excludeRaw: "" };
    }
  }, [rawHighlightJson]);

  const setIncludeRaw = (next: string | ((prev: string) => string)) => {
    const resolved = typeof next === "function" ? next(includeRaw) : next;
    writeHighlightStorage(storageKey, JSON.stringify({ inc: resolved, exc: excludeRaw }));
  };
  const setExcludeRaw = (next: string | ((prev: string) => string)) => {
    const resolved = typeof next === "function" ? next(excludeRaw) : next;
    writeHighlightStorage(storageKey, JSON.stringify({ inc: includeRaw, exc: resolved }));
  };

  const includeTerms = useMemo(() => parseHighlightTerms(includeRaw), [includeRaw]);
  const excludeTerms = useMemo(() => parseHighlightTerms(excludeRaw), [excludeRaw]);

  // Bulk selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkAction, setBulkAction] = useState<string>("vote_include");
  const [bulkState, bulkFormAction, bulkPending] = useActionState(
    async (prev: Parameters<typeof bulkScreenStudies>[0], fd: FormData) => {
      const res = await bulkScreenStudies(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setSelectedIds(new Set());
      }
      return res;
    },
    undefined,
  );

  // Filtered list
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((item) => {
        if (assignedOnly && !item.assignedToMe) return false;
        if (unvotedOnly && item.myVote) return false;
        if (maybeOnly && item.myVote?.vote !== "maybe") return false;
        if (missingAbstractOnly && item.abstract?.trim()) return false;
        if (stage === "full_text") {
          if (pdfFilter === "has_pdf" && !item.pdfFileName) return false;
          if (pdfFilter === "no_pdf" && item.pdfFileName) return false;
        }
        if (q) {
          const hay =
            `${item.paperCode} ${item.title} ${item.authors ?? ""} ${item.venue ?? ""} ${item.doi ?? ""} ${item.abstract ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) =>
        order === "newest" ? (b.year ?? 0) - (a.year ?? 0) : order === "title" ? a.title.localeCompare(b.title) : 0,
      );
  }, [items, query, assignedOnly, order, unvotedOnly, maybeOnly, missingAbstractOnly, pdfFilter, stage]);

  // Follow the paper through queue refreshes. If a vote removed it, use its successor.
  const matchedIndex = cursor.id ? filtered.findIndex((item) => item.id === cursor.id) : -1;
  const safeFocusIndex = matchedIndex >= 0 ? matchedIndex : Math.max(0, Math.min(cursor.index, filtered.length - 1));
  const currentId = filtered[safeFocusIndex]?.id;
  if (cursor.id !== currentId || cursor.index !== safeFocusIndex) {
    setCursor({ id: currentId, index: safeFocusIndex });
  }
  useEffect(() => {
    if (viewMode === "pilot") return;
    const url = new URL(location.href);
    const fields = {
      mode: viewMode,
      paper: currentId,
      q: query,
      sort: order !== "code" && order,
      assigned: assignedOnly && "1",
      unvoted: unvotedOnly && "1",
      maybe: maybeOnly && "1",
      missing: missingAbstractOnly && "1",
      pdf: pdfFilter !== "all" && pdfFilter,
    };
    for (const [key, value] of Object.entries(fields)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (location.href !== url.href) window.history.replaceState(null, "", url);
  }, [viewMode, currentId, query, order, assignedOnly, unvotedOnly, maybeOnly, missingAbstractOnly, pdfFilter]);
  function switchMode(mode: typeof viewMode) {
    if (mode === viewMode) return;
    setSelectedIds(new Set());
    setViewMode(mode);
  }
  const activeFocusItem = viewMode === "focus" ? (filtered[safeFocusIndex] ?? null) : null;
  const focusFormRef = useRef<HTMLFormElement | null>(null);
  const [openPdfIds, setOpenPdfIds] = useState<Set<string>>(() => new Set());

  // Keyboard shortcuts in Focus Mode
  useEffect(() => {
    if (viewMode !== "focus" || !activeFocusItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;

      const key = e.key.toLowerCase();
      if (key === "j" || e.key === "ArrowRight") {
        e.preventDefault();
        setCursor({ index: safeFocusIndex + 1 });
      } else if (key === "k" || e.key === "ArrowLeft") {
        e.preventDefault();
        setCursor({ index: safeFocusIndex - 1 });
      } else if (key === "p" && stage === "full_text" && activeFocusItem.pdfFileName) {
        e.preventDefault();
        setOpenPdfIds((prev) => {
          const next = new Set(prev);
          if (next.has(activeFocusItem.id)) next.delete(activeFocusItem.id);
          else next.add(activeFocusItem.id);
          return next;
        });
      } else if (canContribute && (key === "i" || key === "m" || key === "e")) {
        e.preventDefault();
        const form = focusFormRef.current;
        if (!form) return;
        const voteVal = key === "i" ? "include" : key === "m" ? "maybe" : "exclude";
        if (voteVal === "exclude" && stage === "full_text") {
          const ecSelect = form.querySelector<HTMLSelectElement>("select[name='criterionId']");
          if (!ecSelect?.value) {
            ecSelect?.focus();
            toast.error("Select a predefined exclusion criterion (EC) before pressing E to exclude.");
            return;
          }
        }
        const btn = form.querySelector<HTMLButtonElement>(`button[data-vote-btn="${voteVal}"]`);
        if (btn && !btn.disabled) {
          form.requestSubmit(btn);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewMode, activeFocusItem, safeFocusIndex, filtered.length, canContribute, stage, toast]);

  const unvotedCount = useMemo(() => items.filter((i) => !i.myVote).length, [items]);
  const maybeCount = useMemo(() => items.filter((i) => i.myVote?.vote === "maybe").length, [items]);
  const missingAbsCount = useMemo(() => items.filter((i) => !i.abstract?.trim()).length, [items]);
  const hasPdfCount = useMemo(() => items.filter((i) => Boolean(i.pdfFileName)).length, [items]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const shownPage = Math.floor(safeFocusIndex / pageSize) + 1;
  const pageRows = filtered.slice((shownPage - 1) * pageSize, shownPage * pageSize);
  const visibleIds = pageRows.map((i) => i.id);
  const selectedVisible = visibleIds.filter((id) => selectedIds.has(id));
  const hasFilters = Boolean(
    query || assignedOnly || unvotedOnly || maybeOnly || missingAbstractOnly || pdfFilter !== "all",
  );
  function resetSelection() {
    setCursor({ index: 0 });
    setSelectedIds(new Set());
  }

  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  };

  const renderCard = (study: ScreeningQueueItem, isFocus: boolean) => {
    const isPdfOpen = openPdfIds.has(study.id);
    const togglePdf = () =>
      setOpenPdfIds((prev) => {
        const next = new Set(prev);
        if (next.has(study.id)) next.delete(study.id);
        else next.add(study.id);
        return next;
      });

    return (
      <Card key={study.id} className={cn(selectedIds.has(study.id) && "border-indigo-300 ring-1 ring-indigo-100")}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            {canContribute && viewMode === "list" && (
              <input
                type="checkbox"
                checked={selectedIds.has(study.id)}
                onChange={() => toggleSelect(study.id)}
                aria-label={`Select ${study.paperCode} for bulk screening`}
                className="mt-1 size-4 shrink-0 accent-indigo-600"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                  {study.paperCode}
                </code>
                <h2 className="font-semibold text-slate-900">
                  <HighlightedText text={study.title} includeTerms={includeTerms} excludeTerms={excludeTerms} />
                </h2>
                {study.assignedToMe && <span className="text-xs text-indigo-700">Assigned to me</span>}
                {!study.abstract?.trim() && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">No abstract</span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                {[study.authors, study.venue, study.year].filter(Boolean).join(" · ")}
                {study.doi && (
                  <>
                    {" · "}
                    <a
                      href={`https://doi.org/${normalizeDoi(study.doi) ?? study.doi}`}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-indigo-600 hover:underline"
                    >
                      doi:{normalizeDoi(study.doi) ?? study.doi}
                    </a>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {stage === "full_text" && (
              <Link
                href={`${basePath}/reviews/${reviewId}/studies?study=${study.id}`}
                className="rounded border border-slate-200 bg-surface px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Open reader
              </Link>
            )}
            {isDualBlind && (
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                {study.dualBlindStatus === "awaiting_votes" && "0 votes"}
                {study.dualBlindStatus === "awaiting_second" &&
                  (study.myVote ? "Waiting for 2nd reviewer" : "1 vote recorded (hidden until you vote)")}
                {study.dualBlindStatus === "conflict" && "Conflict — needs resolution"}
              </span>
            )}
          </div>
        </div>

        {study.abstract && (
          <p className="mt-3 rounded bg-slate-50 px-3 py-2 text-sm leading-relaxed text-slate-700">
            <HighlightedText text={study.abstract} includeTerms={includeTerms} excludeTerms={excludeTerms} />
          </p>
        )}

        {stage === "full_text" && study.pdfFileName && (
          <div className="mt-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={togglePdf}
                className="rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700 hover:bg-indigo-100"
              >
                {isPdfOpen ? "Hide PDF preview" : `Preview PDF (${study.pdfFileName})`}
                {isFocus && <kbd className="ml-1.5 rounded bg-indigo-200/70 px-1 text-[10px]">P</kbd>}
              </button>
              <a
                href={`/api/t/${tenantSlug}/reviews/${reviewId}/studies/${study.id}/pdf?inline=1`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-600 underline hover:text-slate-900"
              >
                Open in tab
              </a>
              <a
                href={`/api/t/${tenantSlug}/reviews/${reviewId}/studies/${study.id}/pdf`}
                download
                className="text-slate-600 underline hover:text-slate-900"
              >
                Download
              </a>
            </div>
            {isPdfOpen && (
              <StudyPdfPreview
                tenantSlug={tenantSlug}
                reviewId={reviewId}
                studyId={study.id}
                paperCode={study.paperCode}
                pdfFileName={study.pdfFileName}
                heightClass="h-[520px]"
                className="mt-2"
              />
            )}
          </div>
        )}

        {/* Server-enforced blinding: visibleVotes is empty unless allowed */}
        {study.visibleVotes.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {study.visibleVotes.map((v) => (
              <span key={v.id} className="rounded-full border border-slate-200 bg-surface px-2.5 py-0.5 text-slate-700">
                {v.reviewerName}: <strong className="capitalize">{v.vote}</strong>
              </span>
            ))}
          </div>
        )}

        {viewMode === "pilot" ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {["Include", "Maybe", "Exclude"].map((choice) => (
              <button
                key={choice}
                type="button"
                className="rounded border p-2 text-sm aria-pressed:bg-indigo-100"
                aria-pressed={pilot[study.id] === choice}
                onClick={() => setPilot((prev) => ({ ...prev, [study.id]: choice }))}
              >
                {choice}
              </button>
            ))}
          </div>
        ) : canContribute ? (
          <ScreeningVoteForm
            tenantSlug={tenantSlug}
            reviewId={reviewId}
            studyId={study.id}
            paperCode={study.paperCode}
            stage={stage}
            isDualBlind={isDualBlind}
            exclusionCriteria={exclusionCriteria}
            researchQuestions={researchQuestions}
            existingVote={study.myVote}
            existingRqIds={study.rqIds}
            formRef={isFocus ? focusFormRef : undefined}
            showShortcuts={isFocus}
            candidates={
              isFocus
                ? [...filtered.slice(safeFocusIndex + 1), ...filtered.slice(0, safeFocusIndex)]
                    .filter((item) => !item.myVote)
                    .slice(0, 100)
                    .map((item) => item.id)
                : undefined
            }
            onRecorded={(id) =>
              setCursor((current) => (current.id === study.id ? { id, index: current.index } : current))
            }
          />
        ) : (
          <p className="mt-3 text-xs text-slate-500">Read-only access — screening votes are disabled.</p>
        )}

        {canContribute && viewMode !== "pilot" && (
          <PersonalNotePanel
            tenantSlug={tenantSlug}
            reviewId={reviewId}
            studyId={study.id}
            initialNote={study.personalNote ?? ""}
          />
        )}

        {stage === "full_text" && canContribute && viewMode !== "pilot" && allCriteria.length > 0 && (
          <details className="mt-2 rounded-md border border-slate-200 bg-surface px-3 py-2 text-xs">
            <summary className="cursor-pointer font-medium text-slate-800">
              Eligibility assessment ({Object.keys(study.criterionChecks ?? {}).length}/{allCriteria.length} IC/EC assessed)
            </summary>
            <div className="mt-2">
              {allCriteria.map((crit) => (
                <CriterionCheckRow
                  key={crit.id}
                  tenantSlug={tenantSlug}
                  reviewId={reviewId}
                  studyId={study.id}
                  criterion={crit}
                  existing={study.criterionChecks?.[crit.id]}
                />
              ))}
            </div>
          </details>
        )}

        {canContribute && viewMode !== "pilot" && (
          <EscalateIssuePanel
            tenantSlug={tenantSlug}
            reviewId={reviewId}
            studyId={study.id}
            stage={stage}
          />
        )}

        {stage === "full_text" && canContribute && viewMode !== "pilot" && (
          <ActionForm
            action={updateFullTextStatus}
            success="Updated"
            className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs"
          >
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="studyId" value={study.id} />
            <span className="font-medium text-slate-600">Full-text retrieval:</span>
            <select
              name="fullTextStatus"
              defaultValue={study.fullTextStatus}
              aria-label={`Full-text status for ${study.paperCode}`}
              className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
            >
              {Object.entries(FULL_TEXT_STATUS_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
            <input
              type="text"
              name="retrievalNote"
              defaultValue={study.retrievalNote ?? ""}
              placeholder="Retrieval documentation (e.g. paywall, ILL requested)"
              aria-label={`Retrieval documentation for ${study.paperCode}`}
              className="min-w-44 flex-1 rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
            />
            <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
              Save status
            </SubmitButton>
            {(!isDualBlind || canManage) && (
              <Button
                type="submit"
                name="markBackground"
                value="1"
                variant="ghost"
                className="ml-auto px-2.5 py-1 text-xs text-slate-600"
              >
                Mark background only
              </Button>
            )}
          </ActionForm>
        )}
      </Card>
    );
  };

  if (items.length === 0) {
    return (
      <>
        {eligibility}
        <EmptyState>
          No formal studies pending at the {stage === "title_abstract" ? "title & abstract" : "full-text"} stage.
        </EmptyState>
      </>
    );
  }

  return (
    <div className="space-y-4">
      {(!activeFocusItem || !queueOpen) && eligibility}
      {/* High-Velocity Toolbar: Search, Quick Filters, View Mode, Keyword Highlighter */}
      <Card className="space-y-3 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              resetSelection();
            }}
            placeholder="Search paper ID, title, author, abstract, DOI…"
            aria-label="Filter screening queue"
            className="min-w-52 flex-1 rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />

          <button
            type="button"
            onClick={() => {
              setMaybeOnly(false);
              setUnvotedOnly((v) => !v);
              resetSelection();
            }}
            aria-pressed={unvotedOnly}
            className={cn(
              "rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
              unvotedOnly
                ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-surface text-slate-700 hover:bg-slate-50",
            )}
          >
            Unvoted by me ({unvotedCount})
          </button>

          {(maybeCount > 0 || maybeOnly) && (
            <button
              type="button"
              onClick={() => {
                setUnvotedOnly(false);
                setMaybeOnly((v) => !v);
                resetSelection();
              }}
              aria-pressed={maybeOnly}
              className={cn(
                "rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
                maybeOnly
                  ? "border-amber-300 bg-amber-50 text-amber-800"
                  : "border-slate-200 bg-surface text-slate-700 hover:bg-slate-50",
              )}
            >
              Maybe ({maybeCount})
            </button>
          )}

          {(missingAbsCount > 0 || missingAbstractOnly) && (
            <button
              type="button"
              onClick={() => {
                setMissingAbstractOnly((v) => !v);
                resetSelection();
              }}
              aria-pressed={missingAbstractOnly}
              className={cn(
                "rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
                missingAbstractOnly
                  ? "border-slate-400 bg-slate-200 text-slate-900"
                  : "border-slate-200 bg-surface text-slate-700 hover:bg-slate-50",
              )}
            >
              No abstract ({missingAbsCount})
            </button>
          )}

          {stage === "full_text" && (
            <select
              value={pdfFilter}
              onChange={(e) => {
                setPdfFilter(e.target.value as "all" | "has_pdf" | "no_pdf");
                resetSelection();
              }}
              aria-label="Filter by PDF availability"
              className="rounded-md border border-slate-200 bg-surface px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">PDF: All ({items.length})</option>
              <option value="has_pdf">Has PDF ({hasPdfCount})</option>
              <option value="no_pdf">Missing PDF ({items.length - hasPdfCount})</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowHighlighter((v) => !v)}
            className={cn(
              "rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
              showHighlighter || includeTerms.length > 0 || excludeTerms.length > 0
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-surface text-slate-700 hover:bg-slate-50",
            )}
          >
            Highlights
            {includeTerms.length + excludeTerms.length > 0 && ` (${includeTerms.length + excludeTerms.length})`}
          </button>

          <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              aria-pressed={viewMode === "list"}
              onClick={() => switchMode("list")}
              className={cn(
                "rounded px-2.5 py-1 font-medium",
                viewMode === "list" ? "bg-surface text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900",
              )}
            >
              List
            </button>
            <button
              type="button"
              onClick={() => switchMode("focus")}
              aria-pressed={viewMode === "focus"}
              className={cn(
                "rounded px-2.5 py-1 font-medium",
                viewMode === "focus" ? "bg-surface text-indigo-700 shadow-xs" : "text-slate-600 hover:text-slate-900",
              )}
            >
              Focus mode
            </button>
            <button
              type="button"
              className="rounded px-2.5 py-1 font-medium aria-pressed:bg-indigo-100"
              aria-pressed={viewMode === "pilot"}
              onClick={() => switchMode("pilot")}
            >
              Pilot
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span role="status">
            {filtered.length} of {items.length} studies {pages > 1 ? "matched" : "shown"}
          </span>
          <button
            type="button"
            aria-pressed={assignedOnly}
            className="rounded border p-1 aria-pressed:bg-indigo-100"
            onClick={() => {
              resetSelection();
              setAssignedOnly(!assignedOnly);
            }}
          >
            Assigned to me ({items.filter((i) => i.assignedToMe).length})
          </button>
          <select
            aria-label="Sort screening queue"
            className="rounded border bg-surface p-1"
            value={order}
            onChange={(e) => {
              resetSelection();
              setOrder(e.target.value);
            }}
          >
            <option value="code">Paper code</option>
            <option value="newest">Newest first</option>
            <option value="title">Title</option>
          </select>
          {pages > 1 && viewMode === "list" && (
            <>
              <button
                type="button"
                className="rounded border p-2 disabled:opacity-50"
                disabled={shownPage === 1}
                onClick={() => {
                  setSelectedIds(new Set());
                  setCursor({ index: (shownPage - 2) * pageSize });
                }}
              >
                Previous page
              </button>
              Page {shownPage} of {pages}
              <button
                type="button"
                className="rounded border p-2 disabled:opacity-50"
                disabled={shownPage === pages}
                onClick={() => {
                  setSelectedIds(new Set());
                  setCursor({ index: shownPage * pageSize });
                }}
              >
                Next page
              </button>
            </>
          )}
          {hasFilters && (
            <button
              type="button"
              className="font-medium text-indigo-700 underline"
              onClick={() => {
                setQuery("");
                setAssignedOnly(false);
                setUnvotedOnly(false);
                setMaybeOnly(false);
                setMissingAbstractOnly(false);
                setPdfFilter("all");
                resetSelection();
              }}
            >
              Clear queue filters
            </button>
          )}
          {selectedVisible.length > 0 && <span>Changing filters clears your selection.</span>}
        </div>

        {/* Keyword Highlighting Bar */}
        {showHighlighter && (
          <div className="grid gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`hl-inc-${stage}`} className="block text-[11px] font-medium text-emerald-800">
                Include highlight terms (green, comma-separated)
              </label>
              <input
                id={`hl-inc-${stage}`}
                type="text"
                value={includeRaw}
                onChange={(e) => setIncludeRaw(e.target.value)}
                placeholder="e.g. UAV, SLAM, real-time, benchmark"
                className="mt-1 block w-full rounded-md border border-emerald-200 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
              />
              {suggestedIncludeTerms.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-500">From search concepts:</span>
                  {suggestedIncludeTerms.slice(0, 8).map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => {
                        const existing = parseHighlightTerms(includeRaw);
                        if (!existing.some((t) => t.toLowerCase() === term.toLowerCase())) {
                          setIncludeRaw(existing.length ? `${includeRaw}, ${term}` : term);
                        }
                      }}
                      className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 hover:bg-emerald-100"
                    >
                      + {term}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <label htmlFor={`hl-exc-${stage}`} className="block text-[11px] font-medium text-rose-800">
                Exclude red-flag terms (rose, comma-separated)
              </label>
              <input
                id={`hl-exc-${stage}`}
                type="text"
                value={excludeRaw}
                onChange={(e) => setExcludeRaw(e.target.value)}
                placeholder="e.g. simulation only, editorial, survey, underwater"
                className="mt-1 block w-full rounded-md border border-rose-200 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>
        )}

        {/* Bulk Selection Bar (List View) */}
        {canContribute && viewMode === "list" && filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleSelectAllVisible}
                className="size-3.5 accent-indigo-600"
              />
              <span>
                Select all visible ({pageRows.length})
                {selectedVisible.length > 0 && (
                  <strong className="ml-1 text-indigo-700">· {selectedVisible.length} selected</strong>
                )}
              </span>
            </label>
            {selectedVisible.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-xs text-slate-500 underline hover:text-slate-800"
              >
                Clear selection
              </button>
            )}
          </div>
        )}

        {canContribute && viewMode === "list" && selectedVisible.length > 0 && (
          <form
            action={bulkFormAction}
            className="space-y-2.5 rounded-md border border-indigo-200 bg-indigo-50/50 p-3 text-xs"
          >
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="stage" value={stage} />
            {selectedVisible.map((id) => (
              <input key={id} type="hidden" name="studyIds" value={id} />
            ))}
            <FormMessage error={bulkState?.message} />
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-indigo-900">Bulk action ({selectedVisible.length}):</span>
              <select
                name="bulkAction"
                value={bulkAction}
                onChange={(e) => setBulkAction(e.target.value)}
                aria-label="Bulk screening action"
                className="rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
              >
                <option value="vote_include">
                  {stage === "full_text" ? "Vote: Include" : "Vote: Include → Full-text"}
                </option>
                <option value="vote_maybe">Vote: Maybe</option>
                <option value="vote_exclude">Vote: Exclude</option>
                {stage === "full_text" && (
                  <>
                    <option value="ft_sought">Set retrieval: Sought</option>
                    <option value="ft_retrieved">Set retrieval: Retrieved</option>
                    <option value="ft_not_retrieved">Set retrieval: Not retrieved</option>
                  </>
                )}
              </select>
              {bulkAction === "vote_exclude" && (
                <>
                  <select
                    name="criterionId"
                    defaultValue=""
                    aria-label="Bulk exclusion criterion"
                    className="max-w-56 rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                  >
                    <option value="">Exclusion criterion…</option>
                    {exclusionCriteria.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code}: {c.description.slice(0, 45)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    name="reason"
                    placeholder={stage === "full_text" ? "Reason (required if no EC)" : "Optional reason"}
                    className="min-w-44 flex-1 rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                  />
                </>
              )}
              <Button type="submit" disabled={bulkPending} className="px-3 py-1 text-xs">
                {bulkPending ? "Applying…" : "Apply"}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {viewMode === "pilot" && (
        <Card>
          <p className="text-sm">
            Calibration only · {filtered.slice(0, 10).filter((item) => pilot[item.id]).length} of{" "}
            {Math.min(filtered.length, 10)} practice decisions. Compare your choices with a colleague before formal
            screening. Practice decisions stay in this tab and are discarded on reload.
          </p>
          <button type="button" className="mt-2 text-xs underline" onClick={() => setPilot({})}>
            Reset practice votes
          </button>
        </Card>
      )}
      {/* Queue Body */}
      {filtered.length === 0 ? (
        <EmptyState>No studies in this queue match your current filter.</EmptyState>
      ) : viewMode === "focus" && activeFocusItem ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-xs text-indigo-900">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-surface px-2 py-1.5 text-xs"
                aria-expanded={queueOpen}
                onClick={() => change({ queue: !queueOpen })}
              >
                {queueOpen ? "Hide queue" : "Show queue"}
              </button>
              <span className="font-semibold">
                Study {safeFocusIndex + 1} of {filtered.length}
              </span>
              <span className="hidden text-indigo-700 xl:inline">
                · Shortcuts: <kbd className="rounded border border-slate-200 bg-surface px-1 text-slate-800">I</kbd> Include,{" "}
                <kbd className="rounded border border-slate-200 bg-surface px-1 text-slate-800">M</kbd> Maybe, <kbd className="rounded border border-slate-200 bg-surface px-1 text-slate-800">E</kbd>{" "}
                Exclude, <kbd className="rounded border border-slate-200 bg-surface px-1 text-slate-800">J</kbd>/<kbd className="rounded border border-slate-200 bg-surface px-1 text-slate-800">K</kbd>{" "}
                Next/Prev
                {stage === "full_text" && (
                  <>
                    , <kbd className="rounded border border-slate-200 bg-surface px-1 text-slate-800">P</kbd> PDF
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                disabled={safeFocusIndex <= 0}
                onClick={() => setCursor({ index: safeFocusIndex - 1 })}
                className="px-2.5 py-1 text-xs"
              >
                ← Prev
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={safeFocusIndex >= filtered.length - 1}
                onClick={() => setCursor({ index: safeFocusIndex + 1 })}
                className="px-2.5 py-1 text-xs"
              >
                Next →
              </Button>
            </div>
          </div>
          <div className={queueOpen ? "grid items-start gap-4 md:grid-cols-[minmax(10rem,25%)_minmax(0,1fr)]" : ""}>
            {queueOpen && (
              <div className="space-y-3 max-md:order-last">
                <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-surface md:max-h-[38vh]">
                  {filtered.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCursor({ id: item.id, index })}
                      aria-current={index === safeFocusIndex ? "true" : undefined}
                      className="block w-full border-b border-slate-100 p-3 text-left text-sm hover:bg-slate-50 aria-[current]:bg-indigo-50 aria-[current]:text-indigo-800"
                    >
                      <span className="line-clamp-2">
                        {item.paperCode} · {item.title}
                      </span>
                    </button>
                  ))}
                </div>
                {eligibility}
              </div>
            )}
            {renderCard(activeFocusItem, true)}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {(viewMode === "pilot" ? filtered.slice(0, 10) : pageRows).map((study) => renderCard(study, false))}
        </div>
      )}
    </div>
  );
}

export function DecidedStudiesWorkbench({
  tenantSlug,
  basePath,
  reviewId,
  canReopen,
  studies,
}: {
  tenantSlug: string;
  basePath: string;
  reviewId: string;
  canReopen: boolean;
  studies: DecidedStudyItem[];
}) {
  const [filter, setFilter] = useState<
    "all" | "included" | "excluded_ta" | "excluded_ft" | "not_retrieved" | "background_only"
  >("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    let included = 0;
    let excludedTa = 0;
    let excludedFt = 0;
    let notRetrieved = 0;
    let backgroundOnly = 0;
    for (const s of studies) {
      if (s.finalDecision === "included") included += 1;
      else if (s.finalDecision === "excluded_ta") excludedTa += 1;
      else if (s.finalDecision === "excluded_ft") excludedFt += 1;
      else if (s.finalDecision === "background_only") backgroundOnly += 1;
      else if (s.finalDecision === "pending" && s.fullTextStatus === "not_retrieved") notRetrieved += 1;
    }
    return { included, excludedTa, excludedFt, notRetrieved, backgroundOnly };
  }, [studies]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return studies.filter((s) => {
      if (filter === "included" && s.finalDecision !== "included") return false;
      if (filter === "excluded_ta" && s.finalDecision !== "excluded_ta") return false;
      if (filter === "excluded_ft" && s.finalDecision !== "excluded_ft") return false;
      if (filter === "background_only" && s.finalDecision !== "background_only") return false;
      if (filter === "not_retrieved" && !(s.finalDecision === "pending" && s.fullTextStatus === "not_retrieved")) {
        return false;
      }
      if (q) {
        const hay = `${s.paperCode} ${s.title} ${s.authors ?? ""} ${s.exclusionSummary ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [studies, filter, query]);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-slate-900">Decided studies ({studies.length})</h2>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by ID, title, or exclusion reason…"
          aria-label="Filter decided studies"
          className="w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900 sm:w-64"
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
        {(
          [
            ["all", `All (${studies.length})`],
            ["included", `Included (${counts.included})`],
            ["excluded_ta", `Excluded T/A (${counts.excludedTa})`],
            ["excluded_ft", `Excluded FT (${counts.excludedFt})`],
            ["not_retrieved", `Not retrieved (${counts.notRetrieved})`],
            ["background_only", `Background (${counts.backgroundOnly})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={cn(
              "rounded-full border px-2.5 py-0.5 font-medium transition-colors",
              filter === key
                ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                : "border-slate-200 bg-surface text-slate-600 hover:bg-slate-50",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="mt-3">
          <EmptyState>
            {studies.length === 0 ? "No screening decisions finalized yet." : "No decided studies match this filter."}
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100" aria-label="Decided studies">
          {filtered.map((s) => {
            const isNotRetrieved = s.finalDecision === "pending" && s.fullTextStatus === "not_retrieved";
            const reopenTarget = s.finalDecision === "excluded_ta" ? "title_abstract" : "full_text";
            return (
              <li key={s.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                      {s.paperCode}
                    </code>
                    <span className="font-medium text-slate-900">{s.title}</span>
                    {s.finalDecision === "included" && (
                      <Link
                        href={`${basePath}/reviews/${reviewId}/studies?study=${s.id}`}
                        className="text-xs font-medium text-indigo-600 hover:underline"
                      >
                        Extract →
                      </Link>
                    )}
                  </div>
                  {s.resolutionNote && <p className="text-xs">Resolution · {s.resolutionNote}</p>}
                  {s.exclusionSummary && <p className="mt-0.5 text-xs text-slate-500">{s.exclusionSummary}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-xs font-medium",
                      s.finalDecision === "included" && "bg-emerald-50 text-emerald-800",
                      s.finalDecision === "background_only" && "bg-slate-100 text-slate-700",
                      isNotRetrieved && "bg-amber-50 text-amber-800",
                      (s.finalDecision === "excluded_ta" || s.finalDecision === "excluded_ft") &&
                        "bg-rose-50 text-rose-700",
                    )}
                  >
                    {isNotRetrieved ? "not retrieved" : s.finalDecision.replace(/_/g, " ")}
                  </span>

                  {canReopen && (
                    <ActionForm action={reopenStudyScreening} success="Study re-opened">
                      <input type="hidden" name="tenantSlug" value={tenantSlug} />
                      <input type="hidden" name="reviewId" value={reviewId} />
                      <input type="hidden" name="studyId" value={s.id} />
                      <input type="hidden" name="targetStage" value={reopenTarget} />
                      <ConfirmButton
                        variant="ghost"
                        message={`Re-open ${s.paperCode} back to ${reopenTarget === "full_text" ? "full-text" : "title & abstract"} screening? Existing votes for that stage will be cleared so it can be re-screened cleanly.`}
                        className="px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100"
                      >
                        Undo / Re-open
                      </ConfirmButton>
                    </ActionForm>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export function ConflictResolveForm({
  tenantSlug,
  reviewId,
  studyId,
  stage,
  adjudicationRequested = false,
  exclusionCriteria,
  researchQuestions,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  stage: "title_abstract" | "full_text";
  adjudicationRequested?: boolean;
  exclusionCriteria: CriterionOption[];
  researchQuestions: RqOption[];
}) {
  const toast = useToast();
  const [state, formAction, pending] = useDraftAction(
    `resolution:${stage}:${studyId}`,
    async (prev: Parameters<typeof resolveScreeningConflict>[0], formData: FormData) => {
      const res = await resolveScreeningConflict(prev, formData);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="mt-3 space-y-3 rounded-md border border-amber-200 bg-amber-50/50 p-3">
      <DraftStatus name={`resolution:${stage}:${studyId}`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <FormMessage error={state?.message} />

      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          id={`resolve-action-${studyId}`}
          label="Final decision"
          name="resolution"
          defaultValue={stage === "title_abstract" ? "advance_ft" : "included"}
          options={
            stage === "title_abstract"
              ? [
                  { value: "advance_ft", label: "Send to full text" },
                  { value: "excluded_ta", label: "Exclude at title/abstract" },
                  { value: "background_only", label: "Background only" },
                ]
              : [
                  { value: "included", label: "Include in review" },
                  { value: "excluded_ft", label: "Exclude at full-text" },
                  { value: "background_only", label: "Background only" },
                ]
          }
        />
        <SelectField
          id={`resolve-ec-${studyId}`}
          label={stage === "full_text" ? "Exclusion criterion (required for FT exclude)" : "Exclusion criterion (if excluding)"}
          name="criterionId"
          placeholder="None"
          options={exclusionCriteria.map((c) => ({ value: c.id, label: `${c.code}: ${c.description.slice(0, 50)}` }))}
        />
        <div>
          <label htmlFor={`resolve-reason-${studyId}`} className="block text-sm font-medium text-slate-700">
            Resolution note
          </label>
          <input
            id={`resolve-reason-${studyId}`}
            type="text"
            name="reason"
            placeholder="Tie-break rationale"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs"
          />
        </div>
      </div>

      {stage === "full_text" && researchQuestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
          <span className="font-medium">RQs if included:</span>
          {researchQuestions.map((rq) => (
            <label key={rq.id} className="flex items-center gap-1">
              <input type="checkbox" name="rqIds" value={rq.id} className="size-3.5 accent-indigo-600" />
              <span>{rq.code}</span>
            </label>
          ))}
        </div>
      )}

      {!adjudicationRequested && (
        <label className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-950">
          <input
            type="checkbox"
            name="adjudicationOverride"
            value="1"
            className="mt-0.5 size-3.5 accent-amber-600"
          />
          <span>
            Override consensus workflow (direct manager adjudication — requires a written resolution note of at least
            5 characters)
          </span>
        </label>
      )}

      <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
        {pending ? "Resolving..." : "Resolve conflict"}
      </Button>
    </form>
  );
}
