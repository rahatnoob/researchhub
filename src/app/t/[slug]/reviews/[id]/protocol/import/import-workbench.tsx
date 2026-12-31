"use client";

import Link from "next/link";
import { useState } from "react";
import type { ProtocolImportItem, ReviewProtocolImport } from "@/db/schema";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, cn } from "@/components/ui";
import { IMPORT_STATUS_META, splitProtocolPages, summarizeProtocolImport } from "@/lib/protocol-import";
import {
  applyProtocolImport,
  bulkConfirmRoutineImportItems,
  discardProtocolImport,
  startProtocolImport,
  updateProtocolImportItem,
} from "./actions";

function HighlightedPageText({ text, excerpt }: { text: string; excerpt?: string | null }) {
  if (!excerpt) return <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">{text}</p>;
  const needle = excerpt.replace(/…$/, "").trim();
  const idx = needle.length >= 6 ? text.toLowerCase().indexOf(needle.toLowerCase().slice(0, 60)) : -1;
  if (idx < 0) return <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">{text}</p>;
  const len = Math.min(needle.length, text.length - idx);
  return (
    <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
      {text.slice(0, idx)}
      <mark className="rounded bg-amber-200/80 px-0.5 text-slate-900">{text.slice(idx, idx + len)}</mark>
      {text.slice(idx + len)}
    </p>
  );
}

export function ProtocolImportStart({
  tenantSlug,
  reviewId,
  basePath,
  initialMethod,
}: {
  tenantSlug: string;
  reviewId: string;
  basePath: string;
  initialMethod: "upload" | "structured";
}) {
  const [method, setMethod] = useState<"upload" | "structured">(initialMethod);

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-900">Import &amp; verify an existing protocol</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Extracted fields are kept as suggestions until verified. Missing sections are never fabricated, and importing
            never locks the protocol automatically.
          </p>
        </div>
        <Link
          href={`${basePath}/reviews/${reviewId}/protocol`}
          className="text-xs font-medium text-indigo-700 hover:underline"
        >
          Switch to manual entry →
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setMethod("upload")}
          aria-pressed={method === "upload"}
          className={cn(
            "rounded-md border px-3 py-1.5 text-xs font-medium",
            method === "upload"
              ? "border-indigo-500 bg-indigo-50 text-indigo-800"
              : "border-slate-200 bg-surface text-slate-700",
          )}
        >
          Upload file (.pdf, .txt, .md)
        </button>
        <button
          type="button"
          onClick={() => setMethod("structured")}
          aria-pressed={method === "structured"}
          className={cn(
            "rounded-md border px-3 py-1.5 text-xs font-medium",
            method === "structured"
              ? "border-indigo-500 bg-indigo-50 text-indigo-800"
              : "border-slate-200 bg-surface text-slate-700",
          )}
        >
          Structured guided entry
        </button>
      </div>

      <ActionForm action={startProtocolImport} className="space-y-3">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <input type="hidden" name="sourceMethod" value={method} />
        {method === "upload" ? (
          <div className="space-y-2">
            <label htmlFor="protocol-file" className="block text-xs font-medium text-slate-700">
              Protocol document (PDF, Markdown, or plain text · max 10 MB)
            </label>
            <input
              id="protocol-file"
              name="file"
              type="file"
              accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
              required
              className="block w-full rounded-md border border-slate-300 bg-surface p-2 text-xs text-slate-900"
            />
          </div>
        ) : (
          <div className="space-y-2">
            <label htmlFor="protocol-text" className="block text-xs font-medium text-slate-700">
              Paste protocol sections (use headings like Title:, Topic:, Objective:, RQ1:, IC1:, EC1:, Search strategy:, Databases:)
            </label>
            <textarea
              id="protocol-text"
              name="protocolText"
              rows={10}
              required
              placeholder={"Title: ...\nTopic: ...\nObjective: ...\nRQ1: ...\nIC1: ...\nEC1: ...\nSearch strategy: ...\nDatabases: Scopus, IEEE Xplore"}
              className="block w-full rounded-md border border-slate-300 bg-surface p-3 font-mono text-xs text-slate-900"
            />
          </div>
        )}
        <SubmitButton pendingText="Extracting...">Extract &amp; review</SubmitButton>
      </ActionForm>
    </Card>
  );
}

function ImportItemCard({
  item,
  tenantSlug,
  reviewId,
  importId,
  selected,
  onSelect,
  readOnly,
}: {
  item: ProtocolImportItem;
  tenantSlug: string;
  reviewId: string;
  importId: string;
  selected: boolean;
  onSelect: () => void;
  readOnly: boolean;
}) {
  const [editing, setEditing] = useState(item.status === "missing" || item.status === "ambiguous");
  const meta = IMPORT_STATUS_META[item.status];
  const isMulti = [
    "questions",
    "inclusionCriteria",
    "exclusionCriteria",
    "searchStrategyNotes",
    "plannedDatabases",
    "qualityPlan",
    "synthesisPlan",
    "extractionPlan",
    "topic",
    "objective",
  ].includes(item.fieldKey);

  return (
    <div
      className={cn(
        "rounded-lg border p-3 transition-colors",
        selected ? "border-indigo-400 bg-indigo-50/30" : "border-slate-200 bg-surface",
      )}
      onClick={onSelect}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-900">{item.label}</span>
            {item.critical && (
              <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                Critical
              </span>
            )}
            <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset", meta.badgeClass)}>
              {meta.label}
            </span>
          </div>
          {item.sourcePage && (
            <p className="mt-0.5 text-[11px] text-slate-500">
              Source: Page {item.sourcePage}
            </p>
          )}
        </div>
        {!readOnly && (
          <button
            type="button"
            className="text-[11px] font-medium text-indigo-700 hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              setEditing((prev) => !prev);
            }}
          >
            {editing ? "Cancel edit" : "Edit"}
          </button>
        )}
      </div>

      {!editing ? (
        <p className="mt-2 whitespace-pre-wrap text-xs text-slate-700">
          {item.value || <span className="italic text-slate-400">Not found in source document</span>}
        </p>
      ) : (
        <ActionForm action={updateProtocolImportItem} className="mt-2 space-y-2">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="importId" value={importId} />
          <input type="hidden" name="fieldKey" value={item.fieldKey} />
          <input type="hidden" name="decision" value="edit" />
          <label className="sr-only" htmlFor={`import-val-${item.fieldKey}`}>
            {item.label}
          </label>
          {isMulti ? (
            <textarea
              id={`import-val-${item.fieldKey}`}
              name="value"
              rows={3}
              defaultValue={item.value}
              placeholder={`Enter ${item.label.toLowerCase()}...`}
              className="block w-full rounded-md border border-slate-300 bg-surface p-2 text-xs text-slate-900"
            />
          ) : (
            <input
              id={`import-val-${item.fieldKey}`}
              name="value"
              defaultValue={item.value}
              placeholder={`Enter ${item.label.toLowerCase()}...`}
              className="block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-xs text-slate-900"
            />
          )}
          <div className="flex flex-wrap gap-2">
            <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
              Save entry
            </SubmitButton>
          </div>
        </ActionForm>
      )}

      {!readOnly && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
          {item.value.trim() && item.status !== "confirmed" && (
            <ActionForm action={updateProtocolImportItem}>
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <input type="hidden" name="importId" value={importId} />
              <input type="hidden" name="fieldKey" value={item.fieldKey} />
              <input type="hidden" name="decision" value="confirm" />
              <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                Confirm
              </SubmitButton>
            </ActionForm>
          )}
          {item.status !== "rejected" && (
            <ActionForm action={updateProtocolImportItem}>
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <input type="hidden" name="importId" value={importId} />
              <input type="hidden" name="fieldKey" value={item.fieldKey} />
              <input type="hidden" name="decision" value="reject" />
              <Button type="submit" variant="ghost" className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50">
                Reject
              </Button>
            </ActionForm>
          )}
        </div>
      )}
    </div>
  );
}

export function ProtocolImportVerifier({
  session,
  tenantSlug,
  reviewId,
  basePath,
  isLocked,
  canEdit,
}: {
  session: ReviewProtocolImport;
  tenantSlug: string;
  reviewId: string;
  basePath: string;
  isLocked: boolean;
  canEdit: boolean;
}) {
  const pages = splitProtocolPages(session.extractedText ?? "");
  const [pageIdx, setPageIdx] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string>(session.items[0]?.fieldKey ?? "");
  const selectedItem = session.items.find((i) => i.fieldKey === selectedKey);
  const activePage = pages[pageIdx] ?? { page: 1, text: "No extracted text available." };

  const summary = summarizeProtocolImport(session.items);
  const criticalItems = session.items.filter((i) => i.critical);
  const routineItems = session.items.filter((i) => !i.critical);
  const readOnly = !canEdit || session.status === "applied";

  const handleSelectItem = (item: ProtocolImportItem) => {
    setSelectedKey(item.fieldKey);
    if (item.sourcePage) {
      const idx = pages.findIndex((p) => p.page === item.sourcePage);
      if (idx >= 0) setPageIdx(idx);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-surface px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-900">Upload</span>
          <span className="text-slate-300">──</span>
          <span className={cn("font-semibold", session.status !== "applied" ? "text-indigo-700" : "text-slate-500")}>
            Verify ({summary.criticalPending} critical pending)
          </span>
          <span className="text-slate-300">──</span>
          <span className={cn("font-semibold", session.status === "applied" ? "text-emerald-700" : "text-slate-500")}>
            Complete
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`${basePath}/reviews/${reviewId}/protocol`} className="font-medium text-indigo-700 hover:underline">
            Open protocol builder →
          </Link>
          {!readOnly && (
            <ActionForm action={discardProtocolImport}>
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <input type="hidden" name="importId" value={session.id} />
              <ConfirmButton
                variant="ghost"
                className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                message="Discard this protocol import draft?"
              >
                Discard draft
              </ConfirmButton>
            </ActionForm>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left pane — Original Document */}
        <Card className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Original document</p>
              <h3 className="text-sm font-semibold text-slate-900">{session.fileName || "Uploaded protocol"}</h3>
            </div>
            {pages.length > 1 && (
              <div className="flex items-center gap-1.5 text-xs">
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2 py-1 text-xs"
                  disabled={pageIdx <= 0}
                  onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
                >
                  Prev
                </Button>
                <span className="px-1 text-slate-600">
                  Page {activePage.page} ({pageIdx + 1}/{pages.length})
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  className="px-2 py-1 text-xs"
                  disabled={pageIdx >= pages.length - 1}
                  onClick={() => setPageIdx((i) => Math.min(pages.length - 1, i + 1))}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
          <div className="max-h-[540px] overflow-y-auto rounded-md bg-slate-50 p-3">
            <HighlightedPageText
              text={activePage.text}
              excerpt={selectedItem?.sourcePage === activePage.page ? selectedItem.sourceExcerpt : null}
            />
          </div>
        </Card>

        {/* Right pane — Extracted Protocol Verification */}
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Extracted protocol</p>
                <h3 className="text-sm font-semibold text-slate-900">
                  Critical fields ({criticalItems.length}) — individual verification required
                </h3>
              </div>
            </div>
            <div className="space-y-2.5">
              {criticalItems.map((item) => (
                <ImportItemCard
                  key={item.fieldKey}
                  item={item}
                  tenantSlug={tenantSlug}
                  reviewId={reviewId}
                  importId={session.id}
                  selected={selectedKey === item.fieldKey}
                  onSelect={() => handleSelectItem(item)}
                  readOnly={readOnly}
                />
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Routine metadata ({routineItems.length})</h3>
              {!readOnly && summary.routineSuggested > 0 && (
                <ActionForm action={bulkConfirmRoutineImportItems}>
                  <input type="hidden" name="tenantSlug" value={tenantSlug} />
                  <input type="hidden" name="reviewId" value={reviewId} />
                  <input type="hidden" name="importId" value={session.id} />
                  <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                    Confirm routine metadata ({summary.routineSuggested})
                  </SubmitButton>
                </ActionForm>
              )}
            </div>
            <div className="space-y-2.5">
              {routineItems.map((item) => (
                <ImportItemCard
                  key={item.fieldKey}
                  item={item}
                  tenantSlug={tenantSlug}
                  reviewId={reviewId}
                  importId={session.id}
                  selected={selectedKey === item.fieldKey}
                  onSelect={() => handleSelectItem(item)}
                  readOnly={readOnly}
                />
              ))}
            </div>
          </Card>

          {!readOnly && (
            <Card className="space-y-3 border-indigo-200 bg-indigo-50/40">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Apply verified fields to protocol draft</h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  {summary.readyToApply
                    ? "All critical extracted fields have been reviewed. Applying updates your draft protocol without locking it."
                    : `${summary.criticalPending} critical field${summary.criticalPending === 1 ? "" : "s"} still need individual confirmation, editing, or rejection before applying.`}
                </p>
              </div>
              <ActionForm action={applyProtocolImport} className="space-y-2">
                <input type="hidden" name="tenantSlug" value={tenantSlug} />
                <input type="hidden" name="reviewId" value={reviewId} />
                <input type="hidden" name="importId" value={session.id} />
                {isLocked && (
                  <input
                    name="changeRationale"
                    required
                    placeholder="Amendment rationale (protocol is locked)"
                    className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
                  />
                )}
                <SubmitButton disabled={!summary.readyToApply} pendingText="Applying...">
                  Apply verified protocol fields
                </SubmitButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
