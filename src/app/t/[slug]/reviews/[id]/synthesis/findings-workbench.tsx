"use client";

import { useActionState, useState } from "react";
import { FINDING_SOURCE_STANCE_LABELS, type FindingSourceStance } from "@/lib/extraction-verification";
import { useToast } from "@/components/toast";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Button, Card, FormMessage, cn } from "@/components/ui";
import {
  addFindingSource,
  confirmAnswerImpact,
  confirmFindingImpact,
  createFinding,
  deleteFinding,
  removeFindingSource,
  updateFinding,
} from "./findings-actions";

export type FindingSourceDisplay = {
  id: string;
  studyId: string;
  paperCode: string;
  extractionValueId: string | null;
  outcomeId?: string | null;
  fieldLabel: string | null;
  citedRevision: number | null;
  citedValueSnapshot: string | null;
  currentRevision: number | null;
  currentValueSnapshot: string | null;
  obsoleteReason?: string | null;
  stance: FindingSourceStance;
  sourceLocation: string | null;
  note: string | null;
};

export type FindingDisplay = {
  id: string;
  questionId: string;
  questionCode: string;
  title: string;
  statement: string;
  conditionsNote: string | null;
  qualityConcernsNote: string | null;
  confidenceLevel: string | null;
  confidenceRationale: string | null;
  impactStatus: "current" | "needs_review";
  impactReason: string | null;
  impactReviewNote: string | null;
  revision: number;
  sources: FindingSourceDisplay[];
};

export type ExtractionValueOption = {
  id: string;
  studyId: string;
  paperCode: string;
  fieldLabel: string;
  revision: number;
  summary: string;
};

export type OutcomeOption = {
  id: string;
  studyId: string;
  paperCode: string;
  metric: string;
  value: string;
  unit: string;
  conditionNote: string;
  revision: number;
};

export type FlaggedAnswerDisplay = {
  questionId: string;
  questionCode: string;
  answer: string;
  impactReason: string | null;
};

function ConfirmFindingButton({
  tenantSlug,
  reviewId,
  findingId,
}: {
  tenantSlug: string;
  reviewId: string;
  findingId: string;
}) {
  const toast = useToast();
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof confirmFindingImpact>[0], fd: FormData) => {
      const res = await confirmFindingImpact(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="findingId" value={findingId} />
      <input
        type="text"
        name="impactReviewNote"
        placeholder="Review note (optional)"
        aria-label="Impact review note"
        className="w-48 rounded border border-amber-300 bg-surface px-2 py-1 text-xs"
      />
      <Button type="submit" variant="secondary" disabled={pending} className="px-2.5 py-1 text-xs">
        {pending ? "Confirming…" : "Confirm finding still holds"}
      </Button>
      <FormMessage error={state?.message} />
    </form>
  );
}

function ConfirmAnswerButton({
  tenantSlug,
  reviewId,
  questionId,
  questionCode,
}: {
  tenantSlug: string;
  reviewId: string;
  questionId: string;
  questionCode: string;
}) {
  const toast = useToast();
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof confirmAnswerImpact>[0], fd: FormData) => {
      const res = await confirmAnswerImpact(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="questionId" value={questionId} />
      <Button type="submit" variant="secondary" disabled={pending} className="px-2.5 py-1 text-xs">
        {pending ? "Confirming…" : `Confirm ${questionCode} answer`}
      </Button>
      <FormMessage error={state?.message} />
    </form>
  );
}

function EditFindingForm({
  tenantSlug,
  reviewId,
  finding,
  markImpactReviewedDefault,
  onDone,
}: {
  tenantSlug: string;
  reviewId: string;
  finding: FindingDisplay;
  markImpactReviewedDefault: boolean;
  onDone?: () => void;
}) {
  const toast = useToast();
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof updateFinding>[0], fd: FormData) => {
      const res = await updateFinding(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        onDone?.();
      }
      return res;
    },
    undefined,
  );

  return (
    <form action={action} className="mt-2 space-y-2 rounded border border-slate-200 bg-slate-50/70 p-3 text-xs">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="findingId" value={finding.id} />
      {markImpactReviewedDefault && <input type="hidden" name="markImpactReviewed" value="1" />}
      <FormMessage error={state?.message} />
      <input
        type="text"
        name="title"
        defaultValue={finding.title}
        required
        aria-label="Finding title"
        className="w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
      />
      <textarea
        name="statement"
        rows={2}
        defaultValue={finding.statement}
        required
        aria-label="Finding statement"
        className="w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          type="text"
          name="conditionsNote"
          defaultValue={finding.conditionsNote ?? ""}
          placeholder="Experimental conditions / scope"
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
        />
        <input
          type="text"
          name="qualityConcernsNote"
          defaultValue={finding.qualityConcernsNote ?? ""}
          placeholder="Quality concerns"
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
        />
        <input
          type="text"
          name="confidenceLevel"
          defaultValue={finding.confidenceLevel ?? ""}
          placeholder="Confidence (e.g. Moderate)"
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
        />
        <input
          type="text"
          name="confidenceRationale"
          defaultValue={finding.confidenceRationale ?? ""}
          placeholder="Confidence rationale"
          className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
        />
      </div>
      {markImpactReviewedDefault && (
        <input
          type="text"
          name="impactReviewNote"
          placeholder="What changed in this revision? (optional)"
          className="w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
        />
      )}
      <div className="flex justify-end gap-2">
        {onDone && (
          <Button type="button" variant="secondary" onClick={onDone} className="px-2.5 py-1 text-xs">
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={pending} className="px-3 py-1 text-xs">
          {pending
            ? "Saving…"
            : markImpactReviewedDefault
              ? "Revise & mark reviewed"
              : "Save finding"}
        </Button>
      </div>
    </form>
  );
}

export function ImpactReviewQueue({
  tenantSlug,
  reviewId,
  flaggedFindings,
  flaggedAnswers,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  flaggedFindings: FindingDisplay[];
  flaggedAnswers: FlaggedAnswerDisplay[];
  canContribute: boolean;
}) {
  if (flaggedFindings.length === 0 && flaggedAnswers.length === 0) return null;

  return (
    <div id="impact-review">
      <Card className="space-y-3 border-amber-300 bg-amber-50/70">
        <div>
          <h3 className="text-sm font-semibold text-amber-950">
            Impact review required ({flaggedFindings.length} finding{flaggedFindings.length === 1 ? "" : "s"}
            {flaggedAnswers.length > 0 ? ` · ${flaggedAnswers.length} overall answer${flaggedAnswers.length === 1 ? "" : "s"}` : ""})
          </h3>
          <p className="text-xs text-amber-900">
            Upstream extraction values, outcomes, quality judgments, or study eligibility changed. Each affected finding
            must be confirmed or revised independently before final publication export is unlocked.
          </p>
        </div>

        {flaggedFindings.map((f) => (
          <div key={f.id} className="space-y-2 rounded-md border border-amber-200 bg-surface p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                {f.questionCode}
              </span>
              <span className="font-semibold text-slate-900">{f.title}</span>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                Needs impact review
              </span>
            </div>
            {f.impactReason && <p className="text-amber-900">Reason: {f.impactReason}</p>}
            <p className="text-slate-700">{f.statement}</p>
            {f.sources.some((s) => s.citedRevision !== null && s.currentRevision !== null && s.citedRevision !== s.currentRevision) && (
              <ul className="space-y-1 rounded bg-amber-50 p-2 text-[11px] text-amber-950">
                {f.sources
                  .filter((s) => s.citedRevision !== null && s.currentRevision !== null && s.citedRevision !== s.currentRevision)
                  .map((s) => (
                    <li key={s.id}>
                      <strong>
                        {s.paperCode}
                        {s.fieldLabel ? ` · ${s.fieldLabel}` : ""}:
                      </strong>{" "}
                      Cited rev {s.citedRevision} ({s.citedValueSnapshot ?? "—"}) → Current rev {s.currentRevision} (
                      {s.currentValueSnapshot ?? "—"})
                    </li>
                  ))}
              </ul>
            )}
            {canContribute && (
              <div className="space-y-2 pt-1">
                <ConfirmFindingButton tenantSlug={tenantSlug} reviewId={reviewId} findingId={f.id} />
                <details className="text-xs">
                  <summary className="cursor-pointer font-medium text-indigo-700">Revise &amp; mark reviewed</summary>
                  <EditFindingForm tenantSlug={tenantSlug} reviewId={reviewId} finding={f} markImpactReviewedDefault />
                </details>
              </div>
            )}
          </div>
        ))}

        {flaggedAnswers.map((a) => (
          <div
            key={a.questionId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-surface p-3 text-xs"
          >
            <div>
              <span className="font-semibold text-slate-900">{a.questionCode} overall answer</span>
              {a.impactReason && <span className="ml-2 text-amber-900">— {a.impactReason}</span>}
              <p className="mt-0.5 text-slate-600">{a.answer.slice(0, 180)}</p>
            </div>
            {canContribute && (
              <ConfirmAnswerButton
                tenantSlug={tenantSlug}
                reviewId={reviewId}
                questionId={a.questionId}
                questionCode={a.questionCode}
              />
            )}
          </div>
        ))}
      </Card>
    </div>
  );
}

export function FindingCard({
  tenantSlug,
  reviewId,
  finding,
  extractionOptions,
  outcomeOptions = [],
  studies,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  finding: FindingDisplay;
  extractionOptions: ExtractionValueOption[];
  outcomeOptions?: OutcomeOption[];
  studies: { id: string; paperCode: string }[];
  canContribute: boolean;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [srcState, srcAction, srcPending] = useActionState(
    async (prev: Parameters<typeof addFindingSource>[0], fd: FormData) => {
      const res = await addFindingSource(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  const needsReview = finding.impactStatus === "needs_review";
  const hasObsoleteSource = finding.sources.some((s) => Boolean(s.obsoleteReason));

  return (
    <div
      id={`finding-${finding.id}`}
      className={cn(
        "space-y-2 rounded-md border p-3 text-xs",
        needsReview ? "border-amber-300 bg-amber-50/50" : "border-slate-200 bg-surface",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-900">{finding.title}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">rev {finding.revision}</span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-medium",
                needsReview ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-800",
              )}
            >
              {needsReview ? "Needs impact review" : "Current"}
            </span>
            {finding.confidenceLevel && (
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                Confidence: {finding.confidenceLevel}
              </span>
            )}
          </div>
          {needsReview && finding.impactReason && (
            <p className="mt-1 text-[11px] text-amber-900">Impact: {finding.impactReason}</p>
          )}
          <p className="mt-1 text-slate-700">{finding.statement}</p>
          {finding.conditionsNote && (
            <p className="mt-0.5 text-[11px] text-slate-600">Conditions: {finding.conditionsNote}</p>
          )}
          {finding.qualityConcernsNote && (
            <p className="mt-0.5 text-[11px] text-rose-700">Quality concerns: {finding.qualityConcernsNote}</p>
          )}
          {finding.confidenceRationale && (
            <p className="mt-0.5 text-[11px] text-slate-500">Confidence rationale: {finding.confidenceRationale}</p>
          )}
        </div>
        {canContribute && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="rounded border border-slate-200 bg-surface px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
            >
              {editing ? "Close" : "Edit"}
            </button>
            <ActionForm action={deleteFinding}>
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <input type="hidden" name="findingId" value={finding.id} />
              <ConfirmButton
                variant="ghost"
                message={`Delete finding "${finding.title}"?`}
                className="px-2 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50"
              >
                Delete
              </ConfirmButton>
            </ActionForm>
          </div>
        )}
      </div>

      {finding.sources.length > 0 && (
        <ul className="space-y-1 border-t border-slate-100 pt-2">
          {finding.sources.map((s) => {
            const stale = s.citedRevision !== null && s.currentRevision !== null && s.citedRevision !== s.currentRevision;
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <code className="rounded bg-slate-100 px-1 py-0.5 font-semibold text-slate-700">{s.paperCode}</code>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                      s.stance === "contradictory"
                        ? "bg-rose-100 text-rose-800"
                        : s.stance === "contextual"
                          ? "bg-slate-200 text-slate-700"
                          : "bg-emerald-100 text-emerald-800",
                    )}
                  >
                    {FINDING_SOURCE_STANCE_LABELS[s.stance]}
                  </span>
                  {s.fieldLabel && <span className="font-medium text-slate-800">{s.fieldLabel}:</span>}
                  {s.citedValueSnapshot && <span className="text-slate-600">{s.citedValueSnapshot}</span>}
                  {s.citedRevision !== null && (
                    <span className={cn("rounded px-1 py-0.5 text-[10px]", stale ? "bg-amber-200 text-amber-950" : "bg-slate-100 text-slate-500")}>
                      cited rev {s.citedRevision}
                      {stale ? ` → current rev ${s.currentRevision}` : ""}
                    </span>
                  )}
                  {s.sourceLocation && <span className="text-slate-500">({s.sourceLocation})</span>}
                  {s.obsoleteReason && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium text-rose-800">
                      {s.obsoleteReason}
                    </span>
                  )}
                </div>
                {canContribute && (
                  <ActionForm action={removeFindingSource}>
                    <input type="hidden" name="tenantSlug" value={tenantSlug} />
                    <input type="hidden" name="reviewId" value={reviewId} />
                    <input type="hidden" name="sourceId" value={s.id} />
                    <button type="submit" className="text-[10px] text-slate-400 hover:text-rose-600">
                      Unlink
                    </button>
                  </ActionForm>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canContribute && needsReview && (
        <div className="border-t border-amber-200 pt-2">
          <ConfirmFindingButton tenantSlug={tenantSlug} reviewId={reviewId} findingId={finding.id} />
        </div>
      )}

      {editing && (
        <EditFindingForm
          tenantSlug={tenantSlug}
          reviewId={reviewId}
          finding={finding}
          markImpactReviewedDefault={needsReview}
          onDone={() => setEditing(false)}
        />
      )}

      {canContribute && (studies.length > 0 || extractionOptions.length > 0 || outcomeOptions.length > 0) && (
        <details open={hasObsoleteSource || (needsReview && finding.sources.length === 0)} className="border-t border-slate-100 pt-1.5 text-[11px]">
          <summary className="cursor-pointer text-slate-500 hover:text-indigo-700">Link another evidence source</summary>
          <form action={srcAction} className="mt-2 flex flex-wrap items-center gap-2">
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="findingId" value={finding.id} />
            <select
              name="extractionValueId"
              aria-label="Extraction value to link"
              defaultValue=""
              className="max-w-xs rounded border border-slate-300 bg-surface px-2 py-1 text-[11px]"
            >
              <option value="">Study-level or outcome citation</option>
              {extractionOptions.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.paperCode} · {ev.fieldLabel}: {ev.summary} (rev {ev.revision})
                </option>
              ))}
            </select>
            {outcomeOptions.length > 0 && (
              <select
                name="outcomeId"
                aria-label="Condition-specific outcome to link"
                defaultValue=""
                className="max-w-xs rounded border border-slate-300 bg-surface px-2 py-1 text-[11px]"
              >
                <option value="">No condition-specific outcome</option>
                {outcomeOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.paperCode} · {o.metric}: {o.value}
                    {o.unit ? ` ${o.unit}` : ""}
                    {o.conditionNote ? ` [${o.conditionNote}]` : ""} (rev {o.revision})
                  </option>
                ))}
              </select>
            )}
            <select
              name="studyId"
              aria-label="Study to link"
              defaultValue={studies[0]?.id ?? ""}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-[11px]"
            >
              {studies.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.paperCode}
                </option>
              ))}
            </select>
            <select
              name="stance"
              aria-label="Evidence stance"
              defaultValue="supporting"
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-[11px]"
            >
              {Object.entries(FINDING_SOURCE_STANCE_LABELS).map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </select>
            <Button type="submit" variant="secondary" disabled={srcPending} className="px-2 py-1 text-[11px]">
              {srcPending ? "Linking…" : "Link"}
            </Button>
            <FormMessage error={srcState?.message} />
          </form>
        </details>
      )}
    </div>
  );
}

export function AddFindingForm({
  tenantSlug,
  reviewId,
  questionId,
  questionCode,
  extractionOptions,
  outcomeOptions = [],
  studies,
}: {
  tenantSlug: string;
  reviewId: string;
  questionId: string;
  questionCode: string;
  extractionOptions: ExtractionValueOption[];
  outcomeOptions?: OutcomeOption[];
  studies: { id: string; paperCode: string }[];
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof createFinding>[0], fd: FormData) => {
      const res = await createFinding(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setFormKey((k) => k + 1);
      }
      return res;
    },
    undefined,
  );

  return (
    <details className="rounded-md border border-dashed border-slate-300 bg-slate-50/50 p-3 text-xs">
      <summary className="cursor-pointer font-medium text-indigo-700">Add structured finding for {questionCode}</summary>
      <form key={formKey} action={action} className="mt-3 space-y-2.5">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <input type="hidden" name="questionId" value={questionId} />
        <FormMessage error={state?.message} />
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor={`finding-title-${questionId}`} className="block text-[11px] font-medium text-slate-700">
              Finding title
            </label>
            <input
              id={`finding-title-${questionId}`}
              type="text"
              name="title"
              required
              placeholder="e.g. Sub-0.2 m drift in indoor EuRoC runs"
              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            />
          </div>
          <div>
            <label htmlFor={`finding-stance-${questionId}`} className="block text-[11px] font-medium text-slate-700">
              Source stance
            </label>
            <select
              id={`finding-stance-${questionId}`}
              name="sourceStance"
              defaultValue="supporting"
              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            >
              {Object.entries(FINDING_SOURCE_STANCE_LABELS).map(([val, lbl]) => (
                <option key={val} value={val}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor={`finding-stmt-${questionId}`} className="block text-[11px] font-medium text-slate-700">
            Finding statement
          </label>
          <textarea
            id={`finding-stmt-${questionId}`}
            name="statement"
            rows={2}
            required
            placeholder="Describe the finding, noting scope and limitations."
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
          />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            type="text"
            name="conditionsNote"
            placeholder="Experimental conditions / applicability"
            className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
          />
          <input
            type="text"
            name="qualityConcernsNote"
            placeholder="Quality concerns (optional)"
            className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
          />
          <input
            type="text"
            name="confidenceLevel"
            placeholder="Confidence (e.g. High / Moderate / Low)"
            className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
          />
          <input
            type="text"
            name="confidenceRationale"
            placeholder="Confidence rationale"
            className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
          />
        </div>
        {extractionOptions.length > 0 && (
          <fieldset className="space-y-1">
            <legend className="text-[11px] font-medium text-slate-700">
              Link extracted values (tracked by revision for impact review)
            </legend>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded border border-slate-200 bg-surface p-2">
              {extractionOptions.map((ev) => (
                <label key={ev.id} className="flex items-center gap-2 text-[11px] text-slate-700">
                  <input
                    type="checkbox"
                    name="extractionValueIds"
                    value={ev.id}
                    className="size-3.5 accent-indigo-600"
                  />
                  <span>
                    <strong>{ev.paperCode}</strong> · {ev.fieldLabel}: {ev.summary}{" "}
                    <span className="text-slate-400">(rev {ev.revision})</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {outcomeOptions.length > 0 && (
          <fieldset className="space-y-1">
            <legend className="text-[11px] font-medium text-slate-700">
              Link condition-specific outcomes
            </legend>
            <div className="max-h-36 space-y-1 overflow-y-auto rounded border border-slate-200 bg-surface p-2">
              {outcomeOptions.map((o) => (
                <label key={o.id} className="flex items-center gap-2 text-[11px] text-slate-700">
                  <input
                    type="checkbox"
                    name="outcomeIds"
                    value={o.id}
                    className="size-3.5 accent-indigo-600"
                  />
                  <span>
                    <strong>{o.paperCode}</strong> · {o.metric}: {o.value}
                    {o.unit ? ` ${o.unit}` : ""}
                    {o.conditionNote ? ` [${o.conditionNote}]` : ""}{" "}
                    <span className="text-slate-400">(rev {o.revision})</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {studies.length > 0 && (
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1 text-[11px] font-medium text-slate-700">Link studies (optional)</legend>
            {studies.map((st) => (
              <label key={st.id} className="flex items-center gap-1 text-[11px] text-slate-700">
                <input type="checkbox" name="studyIds" value={st.id} className="size-3.5 accent-indigo-600" />
                {st.paperCode}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex justify-end">
          <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
            {pending ? "Adding…" : `Add finding to ${questionCode}`}
          </Button>
        </div>
      </form>
    </details>
  );
}
