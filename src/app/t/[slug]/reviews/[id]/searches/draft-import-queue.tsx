"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { ImportBatchRecord, ImportRecordResolution } from "@/db/schema";
import { evaluateDraftBatchReadiness, summarizeClassifiedRecords } from "@/lib/dedup";
import { DISCOVERY_METHOD_LABELS } from "@/lib/prisma";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { useToast } from "@/components/toast";
import { Button, Card, EmptyState, FormMessage, cn } from "@/components/ui";
import { discardImportBatch, releaseImportBatch, updateImportBatchDraft } from "./actions";

export type DraftBatchItem = {
  id: string;
  searchId: string | null;
  format: string;
  fileName: string | null;
  pool: "formal" | "exploratory";
  discoveryMethod: "database" | "backward_citation" | "forward_citation" | "related" | "manual";
  status: "draft" | "released" | "discarded";
  records: ImportBatchRecord[];
  totalCount: number;
  releasedNewCount: number;
  releasedLinkedCount: number;
  releasedPromotedCount: number;
  createdAtIso: string;
};

export type SearchRunOption = {
  id: string;
  databaseName: string;
  phase: "exploratory" | "formal";
  runNumber: number;
  searchedDate: string;
};

export function classificationBadge(c: ImportBatchRecord["classification"]): { label: string; cls: string } {
  switch (c) {
    case "new":
      return { label: "New", cls: "bg-emerald-50 text-emerald-800" };
    case "exact_formal_doi":
      return { label: "Duplicate DOI", cls: "bg-amber-50 text-amber-800" };
    case "exploratory_match":
      return { label: "Exploratory match", cls: "bg-indigo-50 text-indigo-700" };
    case "related_version_candidate":
      return { label: "Related version", cls: "bg-violet-50 text-violet-800" };
    case "uncertain_duplicate":
      return { label: "Possible duplicate", cls: "bg-amber-100 text-amber-900" };
    case "invalid_metadata":
      return { label: "Invalid metadata", cls: "bg-rose-50 text-rose-800" };
  }
}

export function DuplicateComparisonCard({
  record,
  resolution,
  onResolve,
  onSaveFields,
  disabled,
}: {
  record: ImportBatchRecord;
  resolution: ImportRecordResolution;
  onResolve: (next: ImportRecordResolution) => void;
  onSaveFields?: (fields: { title: string; year: string; authors: string; doi: string }) => void;
  disabled?: boolean;
}) {
  const badge = classificationBadge(record.classification);
  const [title, setTitle] = useState(record.title);
  const [year, setYear] = useState(record.year ? String(record.year) : "");
  const [authors, setAuthors] = useState(record.authors ?? "");
  const [doi, setDoi] = useState(record.doi ?? "");
  const hasSameDoi = Boolean(
    record.doi &&
      record.matchedDoi &&
      record.doi.trim().toLowerCase() === record.matchedDoi.trim().toLowerCase(),
  );
  const shouldOpenEditor = resolution === "keep_separate" && hasSameDoi;
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-full px-2 py-0.5 font-medium", badge.cls)}>{badge.label}</span>
          <span className="font-medium text-slate-900">
            {record.classification === "related_version_candidate"
              ? "Possible preprint / published pair"
              : "Compare existing vs. incoming"}
          </span>
        </div>
        {record.matchedPaperCode && (
          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
            {record.matchedPaperCode} · {record.matchedPool}
          </code>
        )}
      </div>

      <div className="grid gap-2 md:grid-cols-2">
        <div className="rounded-md border border-slate-200 bg-surface p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Existing in review</div>
          <p className="mt-1 font-medium text-slate-900">{record.matchedTitle ?? "—"}</p>
          <p className="mt-0.5 text-slate-600">
            {[record.matchedAuthors, record.matchedVenue, record.matchedYear].filter(Boolean).join(" · ") || "—"}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-slate-600">
            <span>DOI: {record.matchedDoi ?? "Missing"}</span>
            <span>· PDF: {record.matchedHasPdf ? "Attached" : "Not attached"}</span>
            <span>· Sources: {record.matchedSourceCount}</span>
          </div>
        </div>
        <div className="rounded-md border border-indigo-200 bg-surface p-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600">Incoming record</div>
          <p className="mt-1 font-medium text-slate-900">{record.title || "(missing title)"}</p>
          <p className="mt-0.5 text-slate-600">
            {[record.authors, record.venue, record.year].filter(Boolean).join(" · ") || "—"}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-slate-600">
            <span>DOI: {record.doi ?? "Missing"}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ["same_paper", "Same paper"],
            ["related_versions", "Related versions"],
            ["keep_separate", "Keep separate"],
            ["decide_later", "Decide later"],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            disabled={disabled}
            aria-pressed={resolution === val}
            onClick={() => onResolve(val)}
            className={cn(
              "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50",
              resolution === val
                ? "border-indigo-600 bg-indigo-600 text-white"
                : "border-slate-300 bg-surface text-slate-700 hover:bg-slate-50",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {onSaveFields && (
        <details open={shouldOpenEditor} className="rounded-md border border-slate-200 bg-surface/80 p-2 text-xs">
          <summary className="cursor-pointer font-medium text-indigo-700">
            Edit / clear DOI &amp; metadata
          </summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="text"
              value={doi}
              onChange={(e) => setDoi(e.target.value)}
              placeholder="DOI (leave blank to clear)"
              aria-label={`Edit DOI for record ${record.index + 1}`}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
            />
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title"
              aria-label={`Edit title for record ${record.index + 1}`}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
            />
            <input
              type="text"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              placeholder="Year"
              aria-label={`Edit year for record ${record.index + 1}`}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
            />
            <input
              type="text"
              value={authors}
              onChange={(e) => setAuthors(e.target.value)}
              placeholder="Authors"
              aria-label={`Edit authors for record ${record.index + 1}`}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSaveFields({ title, year, authors, doi })}
              className="rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              Save &amp; reclassify
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => setDoi("")}
              className="rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Clear DOI
            </button>
          </div>
        </details>
      )}
    </div>
  );
}

function InvalidRecordEditor({
  record,
  onSave,
  onRemove,
  disabled,
}: {
  record: ImportBatchRecord;
  onSave: (fields: { title: string; year: string; authors: string; doi: string }) => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const [title, setTitle] = useState(record.title);
  const [year, setYear] = useState(record.year ? String(record.year) : "");
  const [authors, setAuthors] = useState(record.authors ?? "");
  const [doi, setDoi] = useState(record.doi ?? "");

  return (
    <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50/40 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-rose-800">
          Correction needed: {record.validationErrors.join(" ")}
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={onRemove}
          className="text-rose-700 underline hover:text-rose-900"
        >
          Remove row
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (required)"
          aria-label={`Fix title for record ${record.index + 1}`}
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
        />
        <input
          type="text"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          placeholder="Year (e.g. 2025)"
          aria-label={`Fix year for record ${record.index + 1}`}
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
        />
        <input
          type="text"
          value={authors}
          onChange={(e) => setAuthors(e.target.value)}
          placeholder="Authors"
          aria-label={`Fix authors for record ${record.index + 1}`}
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
        />
        <input
          type="text"
          value={doi}
          onChange={(e) => setDoi(e.target.value)}
          placeholder="DOI"
          aria-label={`Fix DOI for record ${record.index + 1}`}
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-slate-900"
        />
      </div>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        className="px-2.5 py-1 text-xs"
        onClick={() => onSave({ title, year, authors, doi })}
      >
        Save record fix
      </Button>
    </div>
  );
}

export function DraftImportQueueCard({
  tenantSlug,
  reviewId,
  protocolLocked,
  searches,
  drafts,
  recentReleased,
}: {
  tenantSlug: string;
  reviewId: string;
  protocolLocked: boolean;
  searches: SearchRunOption[];
  drafts: DraftBatchItem[];
  recentReleased: DraftBatchItem[];
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [filterByBatch, setFilterByBatch] = useState<Record<string, string>>({});

  return (
    <div id="draft-imports">
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">Draft import queue ({drafts.length})</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Incomplete or unreviewed imports wait here safely outside formal screening until source documentation and
            duplicate checks are complete.
          </p>
        </div>
        {!protocolLocked && (
          <Link href={`/t/${tenantSlug}/reviews/${reviewId}/protocol`} className="text-xs font-medium text-indigo-700 underline">
            Lock protocol to release formal batches
          </Link>
        )}
      </div>

      {drafts.length === 0 ? (
        <EmptyState>No draft import batches waiting. Upload records above and choose “Save to draft queue” when needed.</EmptyState>
      ) : (
        <div className="space-y-4">
          {drafts.map((batch) => {
            const linkedSearch = searches.find((s) => s.id === batch.searchId);
            const readiness = evaluateDraftBatchReadiness(
              { pool: batch.pool, discoveryMethod: batch.discoveryMethod, records: batch.records },
              { protocolLocked, hasLinkedFormalSearch: linkedSearch?.phase === "formal" },
            );
            const activeTab = filterByBatch[batch.id] ?? "all";
            const visible = batch.records.filter((r) => {
              if (activeTab === "new") return r.classification === "new";
              if (activeTab === "duplicates") return r.classification === "exact_formal_doi";
              if (activeTab === "exploratory") return r.classification === "exploratory_match";
              if (activeTab === "uncertain")
                return r.classification === "uncertain_duplicate" || r.classification === "related_version_candidate";
              if (activeTab === "errors") return r.classification === "invalid_metadata";
              return true;
            });

            const mutate = (patch: Omit<Parameters<typeof updateImportBatchDraft>[0], "tenantSlug" | "reviewId" | "batchId">) =>
              startTransition(async () => {
                const res = await updateImportBatchDraft({
                  tenantSlug,
                  reviewId,
                  batchId: batch.id,
                  ...patch,
                });
                if (res.error) toast.error(res.error);
                else if (res.success) toast.success(res.success);
              });

            return (
              <div key={batch.id} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">
                        {batch.fileName || `${batch.format.toUpperCase()} draft batch`}
                      </span>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                        Draft · {batch.pool}
                      </span>
                      <span className="text-xs text-slate-500">
                        {readiness.counts.total} total · {readiness.counts.newCount} new · {readiness.counts.exactFormalCount}{" "}
                        exact dup · {readiness.counts.exploratoryMatchCount} exploratory ·{" "}
                        {readiness.counts.unresolvedUncertainCount} review needed · {readiness.counts.invalidCount} errors
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <ActionForm action={releaseImportBatch} success="Draft batch released">
                      <input type="hidden" name="tenantSlug" value={tenantSlug} />
                      <input type="hidden" name="reviewId" value={reviewId} />
                      <input type="hidden" name="batchId" value={batch.id} />
                      <SubmitButton disabled={!readiness.canRelease || pending} className="px-3 py-1.5 text-xs">
                        Release to {batch.pool === "formal" ? "formal screening" : "exploratory pool"}
                      </SubmitButton>
                    </ActionForm>
                    <ActionForm action={discardImportBatch} success="Draft discarded">
                      <input type="hidden" name="tenantSlug" value={tenantSlug} />
                      <input type="hidden" name="reviewId" value={reviewId} />
                      <input type="hidden" name="batchId" value={batch.id} />
                      <ConfirmButton
                        variant="ghost"
                        className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                        message="Discard this draft import batch? No studies have been released from it."
                      >
                        Discard
                      </ConfirmButton>
                    </ActionForm>
                  </div>
                </div>

                <div className="grid gap-2 text-xs sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Linked search run</span>
                    <select
                      aria-label={`Linked search run for draft ${batch.id}`}
                      value={batch.searchId ?? ""}
                      disabled={pending}
                      onChange={(e) => mutate({ searchId: e.target.value || null })}
                      className="block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-slate-900"
                    >
                      <option value="">Not linked yet</option>
                      {searches.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.databaseName} · Run #{s.runNumber} ({s.searchedDate}, {s.phase})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Target pool</span>
                    <select
                      value={batch.pool}
                      disabled={pending}
                      onChange={(e) => mutate({ pool: e.target.value })}
                      className="block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-slate-900"
                    >
                      <option value="formal">Formal (screening queue)</option>
                      <option value="exploratory">Exploratory (reading only)</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Discovery method</span>
                    <select
                      value={batch.discoveryMethod}
                      disabled={pending}
                      onChange={(e) => mutate({ discoveryMethod: e.target.value })}
                      className="block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-slate-900"
                    >
                      {Object.entries(DISCOVERY_METHOD_LABELS).map(([v, label]) => (
                        <option key={v} value={v}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {readiness.blockers.length > 0 && (
                  <FormMessage error={readiness.blockers.join(" ")} />
                )}

                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      ["all", `All (${readiness.counts.total})`],
                      ["new", `New (${readiness.counts.newCount})`],
                      ["duplicates", `Duplicates (${readiness.counts.exactFormalCount})`],
                      ["exploratory", `Exploratory (${readiness.counts.exploratoryMatchCount})`],
                      ["uncertain", `Uncertain (${readiness.counts.uncertainTotal})`],
                      ["errors", `Errors (${readiness.counts.invalidCount})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilterByBatch((prev) => ({ ...prev, [batch.id]: key }))}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 font-medium",
                        activeTab === key
                          ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 bg-surface text-slate-600 hover:bg-slate-50",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                  {visible.map((rec) => {
                    if (rec.classification === "invalid_metadata") {
                      return (
                        <InvalidRecordEditor
                          key={rec.index}
                          record={rec}
                          disabled={pending}
                          onSave={(editFields) => mutate({ recordIndex: rec.index, editFields })}
                          onRemove={() => mutate({ recordIndex: rec.index, removeRecord: true })}
                        />
                      );
                    }
                    if (
                      rec.classification === "uncertain_duplicate" ||
                      rec.classification === "related_version_candidate"
                    ) {
                      return (
                        <DuplicateComparisonCard
                          key={`${rec.index}:${rec.doi ?? ""}:${rec.title}`}
                          record={rec}
                          resolution={rec.resolution}
                          disabled={pending}
                          onResolve={(resolution) => mutate({ recordIndex: rec.index, resolution })}
                          onSaveFields={(editFields) => mutate({ recordIndex: rec.index, editFields })}
                        />
                      );
                    }
                    const badge = classificationBadge(rec.classification);
                    return (
                      <div
                        key={rec.index}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-surface px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="font-medium text-slate-900">{rec.title}</span>
                          {rec.year && <span className="text-slate-500"> ({rec.year})</span>}
                          {rec.matchedTitle && (
                            <span className="block text-[11px] text-slate-500">
                              Matched {rec.matchedPaperCode} ({rec.matchedPool}): {rec.matchedTitle}
                            </span>
                          )}
                        </div>
                        <span className={cn("rounded-full px-2 py-0.5 font-medium", badge.cls)}>{badge.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {recentReleased.length > 0 && (
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-medium text-slate-700">
            Recently released batches ({recentReleased.length})
          </summary>
          <ul className="mt-2 divide-y divide-slate-100">
            {recentReleased.map((b) => {
              const s = summarizeClassifiedRecords(b.records);
              return (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <span>
                    <strong>{b.fileName || `${b.format.toUpperCase()} batch`}</strong> · {b.pool} · {s.total} records
                  </span>
                  <span>
                    {b.releasedNewCount} new · {b.releasedPromotedCount} exploratory sent to screening ·{" "}
                    {b.releasedLinkedCount} duplicate source{b.releasedLinkedCount === 1 ? "" : "s"} linked
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </Card>
    </div>
  );
}
