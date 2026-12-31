"use client";

import Link from "next/link";
import { DraftStatus, useDraftAction } from "../draft";
import { startTransition, useEffect, useRef, useState } from "react";
import { formatExtractionCell, type ExtractionValueStatus } from "@/lib/extraction-templates";
import { isProseExtractionField } from "@/lib/slr-ux";
import { useToast } from "@/components/toast";
import { Button, FormMessage, cn } from "@/components/ui";
import { quickSaveExtractionCell, quickUpdateStudyInline } from "./actions";
import type { ExtractionValueRow, FieldRow } from "./studies-workbench";

export function InlineExtractionCell({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  field,
  cell,
  outcomesHref,
  replacementCount = 0,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  field: FieldRow;
  cell?: ExtractionValueRow;
  outcomesHref?: string;
  replacementCount?: number;
  canContribute: boolean;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ExtractionValueStatus>(cell?.status ?? "empty");
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const dirty = useRef(false);
  const [revision, setRevision] = useState(0);
  const [showError, setShowError] = useState(false);
  const clearing = status === "empty";
  const reporting = status === "extracted";
  const verifying = status === "nr" || status === "na";

  const [state, formAction, pending] = useDraftAction(`cell:${studyId}:${field.id}`,
    async (prev: Parameters<typeof quickSaveExtractionCell>[0], fd: FormData) => {
      const res = await quickSaveExtractionCell(prev, fd);
      if (res?.message) {
        setShowError(true);
        toast.error(res.message);
      } else if (res?.success) {
        toast.success(res.success);
        dialogRef.current?.close();
        setOpen(false);
      }
      return res;
    },
    undefined,
  );

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[name=value]:enabled, [name=sourceLocation]:enabled")?.focus();
    return () => dialog.close();
  }, [open]);

  function dismiss() {
    if (pending || (dirty.current && !window.confirm("Discard unsaved changes to this cell?"))) return;
    dialogRef.current?.close();
    setOpen(false);
  }

  const formatted = formatExtractionCell(cell);
  const selectedMulti = new Set(
    (cell?.value ?? "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const isProse = isProseExtractionField(field);

  const displayContent =
    cell?.status === "nr" ? (
      <span
        title={cell.sourceLocation ?? "Not Reported"}
        className="inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800"
      >
        NR
      </span>
    ) : cell?.status === "na" ? (
      <span
        title={cell.sourceLocation ?? "Not Applicable"}
        className="inline-flex rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700"
      >
        NA
      </span>
    ) : formatted ? (
      <div className="space-y-0.5">
        <div className="break-words">{formatted}</div>
        {cell?.isPilot && (
          <span className="inline-flex rounded bg-indigo-50 px-1 py-0.5 text-[10px] font-medium text-indigo-700">Pilot</span>
        )}
      </div>
    ) : (
      <span className="text-slate-300">—</span>
    );

  if (cell?.supersededAt) {
    return (
      <div className="space-y-1">
        {formatted ? (
          <div className="break-words text-slate-400 line-through">{formatted}</div>
        ) : (
          <span className="text-slate-400">—</span>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            title="This single cell was superseded by condition-specific measurements. Edit the replacement rows in Repeated outcomes and excerpts."
            className="inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
          >
            Superseded
          </span>
          {outcomesHref && (
            <Link
              href={outcomesHref}
              className="text-[11px] font-medium text-indigo-600 underline hover:text-indigo-700"
            >
              Edit outcomes{replacementCount > 0 ? ` (${replacementCount})` : ""} →
            </Link>
          )}
        </div>
      </div>
    );
  }

  if (!canContribute) {
    return displayContent;
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setStatus(cell && cell.status !== "empty" ? cell.status : "extracted");
          setRevision(cell?.revision ?? 0);
          dirty.current = false;
          setShowError(false);
          setOpen(true);
        }}
        aria-label={`Edit ${field.label} for ${paperCode}`}
        title={`Edit ${field.label} for ${paperCode}`}
        className="group block w-full rounded px-1 py-0.5 text-left transition-colors hover:bg-indigo-50/70 focus-visible:outline-2 focus-visible:outline-indigo-500"
      >
        {displayContent}
      </button>

      {open && (
        <dialog
          ref={dialogRef}
          onCancel={(event) => {
            event.preventDefault();
            dismiss();
          }}
          aria-label={`Edit ${field.label} for ${paperCode}`}
          className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg text-slate-900 backdrop:bg-slate-900/35 border border-slate-200 bg-surface p-4 shadow-xl"
        >
          <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div>
              <div className="flex items-center gap-1.5">
                <code className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                  {paperCode}
                </code>
                <h3 className="text-sm font-semibold text-slate-900">{field.label}</h3>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Type a value directly, or mark NR (Not Reported) / NA (Not Applicable).
              </p>
            </div>
            <button
              type="button"
              disabled={pending}
              onClick={dismiss}
              aria-label="Close cell editor"
              className="rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              ×
            </button>
          </div>

          <form
            onChange={() => {
              dirty.current = true;
            }}
            onSubmit={(event) => {
              event.preventDefault();
              if (pending) return;
              const data = new FormData(event.currentTarget);
              setShowError(false);
              startTransition(() => formAction(data));
            }}
          >
            <DraftStatus name={`cell:${studyId}:${field.id}`} />
            <fieldset disabled={pending} className="mt-3 min-w-0 space-y-3">
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <input type="hidden" name="studyId" value={studyId} />
              <input type="hidden" name="fieldId" value={field.id} />
              <input type="hidden" name="revision" value={revision} />
              <input type="hidden" name="status" value={status} />
              {showError && <FormMessage error={state?.message} />}

              {/* One-click status pills */}
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    ["extracted", "Extracted"],
                    ["nr", "NR (Not Reported)"],
                    ["na", "NA"],
                    ["empty", "Clear"],
                  ] as const
                ).map(([st, lbl]) => (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={status === st}
                    onClick={() => {
                      if (status !== st) dirty.current = true;
                      setShowError(false);
                      setStatus(st);
                    }}
                    className={cn(
                      "rounded-md border px-2.5 py-1 font-medium transition-colors",
                      status === st
                        ? st === "nr"
                          ? "border-amber-300 bg-amber-100 text-amber-900"
                          : st === "na"
                            ? "border-slate-400 bg-slate-200 text-slate-900"
                            : st === "extracted"
                              ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                              : "border-slate-300 bg-slate-100 text-slate-800"
                        : "border-slate-200 bg-surface text-slate-600 hover:bg-slate-50",
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {clearing && (
                <p role="status" className="text-sm text-rose-700">
                  Saving will remove the value, notes and pilot flag. Choose Extracted to return to the value.
                </p>
              )}
              <fieldset hidden={!reporting} disabled={!reporting} className="min-w-0 space-y-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">Reported value</label>
                  {field.fieldType === "select" ? (
                    <select
                      name="value"
                      aria-label="Reported value"
                      defaultValue={cell?.value ?? ""}
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="">Select…</option>
                      {field.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : field.fieldType === "boolean" ? (
                    <select
                      name="value"
                      aria-label="Reported value"
                      defaultValue={cell?.value ?? ""}
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="">Select…</option>
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                  ) : field.fieldType === "multi_select" ? (
                    <div className="mt-1 flex flex-wrap gap-2">
                      {field.options.map((opt) => (
                        <label key={opt} className="flex items-center gap-1 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            name="value"
                            aria-label={opt}
                            value={opt}
                            defaultChecked={selectedMulti.has(opt)}
                            className="size-3.5 accent-indigo-600"
                          />
                          {opt}
                        </label>
                      ))}
                    </div>
                  ) : isProse ? (
                    <textarea
                      name="value"
                      aria-label="Reported value"
                      rows={3}
                      defaultValue={cell?.value ?? ""}
                      placeholder="Record exact reported finding / method…"
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  ) : (
                    <input
                      type="text"
                      name="value"
                      aria-label="Reported value"
                      defaultValue={cell?.value ?? ""}
                      placeholder={field.fieldType === "number_unit" ? "e.g. 0.15" : "Exact reported value"}
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  )}
                </div>

                {field.fieldType === "number_unit" && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">Unit</label>
                    <input
                      type="text"
                      name="unit"
                      aria-label="Unit"
                      defaultValue={cell?.unit ?? ""}
                      placeholder="e.g. m RMSE, ms, W, %"
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                )}

                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">Condition / setting</label>
                    <input
                      type="text"
                      name="conditionNote"
                      aria-label="Condition or setting"
                      defaultValue={cell?.conditionNote ?? ""}
                      placeholder="Dataset / hardware"
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">Source location</label>
                    <input
                      type="text"
                      name="sourceLocation"
                      aria-label="Source location"
                      defaultValue={cell?.sourceLocation ?? ""}
                      placeholder="e.g. Table II, p. 5"
                      className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>
              </fieldset>

              <fieldset hidden={!verifying} disabled={!verifying}>
                <label className="block text-[11px] font-medium text-slate-600">
                  Verification note / section checked (optional)
                </label>
                <input
                  type="text"
                  name="sourceLocation"
                  aria-label="Verification note"
                  defaultValue={cell?.sourceLocation ?? ""}
                  placeholder={status === "nr" ? "e.g. Checked §IV — not reported" : "e.g. Not applicable"}
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
                />
              </fieldset>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                <label className="flex items-center gap-1.5 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    name="isPilot"
                    disabled={clearing}
                    value="1"
                    defaultChecked={cell?.isPilot ?? false}
                    className="size-3.5 accent-indigo-600"
                  />
                  Pilot extraction
                </label>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    onClick={dismiss}
                    className="px-2.5 py-1 text-xs"
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={pending} className="px-3 py-1 text-xs">
                    {pending ? "Saving…" : clearing ? "Clear cell" : "Save cell"}
                  </Button>
                </div>
              </div>
            </fieldset>
          </form>
        </dialog>
      )}
    </div>
  );
}

export function InlineStudySelect({
  tenantSlug,
  reviewId,
  studyId,
  field,
  value,
  options,
  ariaLabel,
  className,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  field: "readingStatus" | "passCompleted" | "relevance";
  value: string;
  options: { value: string; label: string }[];
  ariaLabel: string;
  className?: string;
}) {
  const toast = useToast();

  const [optimistic, setOptimistic] = useState<string | null>(null);
  const [, formAction, pending] = useDraftAction(`inline:${studyId}:${field}`,
    async (prev: Parameters<typeof quickUpdateStudyInline>[0], fd: FormData) => {
      const res = await quickUpdateStudyInline(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      setOptimistic(null);
      return res;
    },
    undefined,
  );
  const current = optimistic ?? value;

  return (
    <form action={formAction} className="inline-block">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <DraftStatus name={`inline:${studyId}:${field}`} />
      <input type="hidden" name="field" value={field} />
      <select
        name="value"
        value={current}
        disabled={pending}
        aria-label={ariaLabel}
        onChange={(e) => {
          setOptimistic(e.target.value);

        }}
        className={cn(
          "rounded border border-slate-200 bg-surface px-1.5 py-0.5 text-xs text-slate-700 hover:border-indigo-300",
          pending && "opacity-60",
          className,
        )}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {optimistic !== null && <button type="submit" disabled={pending} className="p-2 text-xs text-indigo-700">Save</button>}
    </form>
  );
}

export function InlineGapNoteCell({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  field,
  label,
  value,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  field:
    | "authorsLimitations"
    | "futureWork"
    | "criticalObservation"
    | "debateEvidence"
    | "potentialGap"
    | "supportingPapersNote";
  label: string;
  value: string | null;
  canContribute: boolean;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [state, formAction, pending] = useDraftAction(`inline:${studyId}:${field}`,
    async (prev: Parameters<typeof quickUpdateStudyInline>[0], fd: FormData) => {
      const res = await quickUpdateStudyInline(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setEditing(false);
      }
      return res;
    },
    undefined,
  );

  if (!canContribute) {
    return value ? <span className="break-words">{value}</span> : <span className="text-slate-300">—</span>;
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        title={`Edit ${label} for ${paperCode}`}
        className="block w-full rounded px-1 py-0.5 text-left transition-colors hover:bg-indigo-50/70"
      >
        {value ? <span className="break-words">{value}</span> : <span className="text-slate-300">—</span>}
      </button>
    );
  }

  return (
    <form action={formAction} className="space-y-1.5">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <DraftStatus name={`inline:${studyId}:${field}`} />
      <input type="hidden" name="field" value={field} />
      <FormMessage error={state?.message} />
      <textarea
        name="value"
        rows={3}
        autoFocus
        defaultValue={value ?? ""}
        aria-label={`${label} for ${paperCode}`}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
        }}
        className="block w-full min-w-44 rounded-md border border-indigo-300 bg-surface px-2 py-1 text-xs text-slate-900"
      />
      <div className="flex items-center gap-1.5">
        <Button type="submit" disabled={pending} className="px-2 py-0.5 text-[11px]">
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setEditing(false)} className="px-2 py-0.5 text-[11px]">
          Cancel
        </Button>
      </div>
    </form>
  );
}
