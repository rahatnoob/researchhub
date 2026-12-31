"use client";

import { useActionState, useState } from "react";
import {
  EXTRACTION_VERIFICATION_STATUS_LABELS,
  compareDualExtractionObservations,
  type ExtractionVerificationStatus,
} from "@/lib/extraction-verification";
import { useToast } from "@/components/toast";
import { Button, Card, FormMessage, cn } from "@/components/ui";
import {
  graduatePilotExtraction,
  reconcileDualExtraction,
  submitIndependentExtraction,
  verifyExtractionValue,
  verifyStudyExtractions,
} from "./actions";

export type PdfVersionOption = {
  id: string;
  name: string;
  createdAt: string;
};

export type VerificationValueItem = {
  id: string;
  fieldId: string;
  fieldLabel: string;
  status: string;
  value: string | null;
  unit: string | null;
  conditionNote: string | null;
  sourceLocation: string | null;
  revision: number;
  isPilot: boolean;
  verificationStatus: ExtractionVerificationStatus;
  verifiedById: string | null;
  verificationNote: string | null;
  updatedById: string | null;
  supersededAt?: string | null;
};

export type DualObservationItem = {
  id: string;
  fieldId: string;
  reviewerId: string;
  value: string;
  unit: string | null;
  conditionNote: string | null;
  sourceLocation: string | null;
  note: string;
  isPilot: boolean;
  reconciledAt: string | null;
  reconciliationDisposition: string | null;
  blinded?: boolean;
};

export function PilotCalibrationBar({
  tenantSlug,
  reviewId,
  studyId,
  pilotValueCount,
  pilotObservationCount = 0,
  pilotStudyCount,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId?: string;
  pilotValueCount: number;
  pilotObservationCount?: number;
  pilotStudyCount?: number;
  canContribute: boolean;
}) {
  const toast = useToast();
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof graduatePilotExtraction>[0], fd: FormData) => {
      const res = await graduatePilotExtraction(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  if (pilotValueCount === 0) return null;

  const cellCount = Math.max(0, pilotValueCount - pilotObservationCount);
  const summaryLabel =
    pilotObservationCount > 0 && cellCount > 0
      ? `${cellCount} pilot value${cellCount === 1 ? "" : "s"} and ${pilotObservationCount} pilot observation${pilotObservationCount === 1 ? "" : "s"}`
      : pilotObservationCount > 0
        ? `${pilotObservationCount} pilot observation${pilotObservationCount === 1 ? "" : "s"}`
        : `${pilotValueCount} pilot value${pilotValueCount === 1 ? "" : "s"}`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-950">
      <div>
        <strong>Pilot extraction active:</strong> {summaryLabel}
        {pilotStudyCount !== undefined
          ? ` across ${pilotStudyCount} stud${pilotStudyCount === 1 ? "y" : "ies"}`
          : ""}
        . Calibrate field wording and rules before graduating to formal extraction.
      </div>
      {canContribute && (
        <form action={action} className="flex items-center gap-2">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          {studyId && <input type="hidden" name="studyId" value={studyId} />}
          <Button type="submit" variant="secondary" disabled={pending} className="px-2.5 py-1 text-xs">
            {pending ? "Graduating…" : "Graduate pilot to formal"}
          </Button>
        </form>
      )}
      <FormMessage error={state?.message} />
    </div>
  );
}

function VerificationRow({
  tenantSlug,
  reviewId,
  studyId,
  currentUserId,
  item,
  extractorName,
  verifierName,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  currentUserId: string;
  item: VerificationValueItem;
  extractorName: string;
  verifierName: string | null;
  canContribute: boolean;
}) {
  const toast = useToast();
  const [note, setNote] = useState(item.verificationNote ?? "");
  const isSelf = Boolean(item.updatedById && item.updatedById === currentUserId);
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof verifyExtractionValue>[0], fd: FormData) => {
      const res = await verifyExtractionValue(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  const badgeClass =
    item.verificationStatus === "verified"
      ? "bg-emerald-100 text-emerald-800"
      : item.verificationStatus === "needs_revision"
        ? "bg-rose-100 text-rose-800"
        : "bg-amber-100 text-amber-900";

  return (
    <div className="rounded-md border border-slate-200 bg-surface p-3 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-slate-900">{item.fieldLabel}</span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">rev {item.revision}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", badgeClass)}>
              {EXTRACTION_VERIFICATION_STATUS_LABELS[item.verificationStatus]}
            </span>
          </div>
          <p className="mt-1 text-slate-700">
            {item.status === "nr"
              ? "NR (Not reported)"
              : item.status === "na"
                ? "NA (Not applicable)"
                : [item.value, item.unit].filter(Boolean).join(" ")}
            {item.conditionNote ? ` [${item.conditionNote}]` : ""}
            {item.sourceLocation ? ` (${item.sourceLocation})` : ""}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Extracted by {extractorName}
            {verifierName ? ` · Checked by ${verifierName}` : ""}
            {item.verificationNote ? ` · “${item.verificationNote}”` : ""}
          </p>
        </div>
        {canContribute && (
          <form action={action} className="flex flex-wrap items-center gap-1.5">
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="studyId" value={studyId} />
            <input type="hidden" name="valueId" value={item.id} />
            <input type="hidden" name="expectedRevision" value={item.revision} />
            <input
              type="text"
              name="verificationNote"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Check note (optional)"
              aria-label={`Verification note for ${item.fieldLabel}`}
              disabled={isSelf || pending}
              className="w-40 rounded border border-slate-300 bg-surface px-2 py-1 text-[11px] disabled:bg-slate-50"
            />
            <button
              type="submit"
              name="decision"
              value="verified"
              disabled={isSelf || pending}
              title={isSelf ? "Extracted by you — needs a second reviewer" : "Mark value verified"}
              className="rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Verify
            </button>
            <button
              type="submit"
              name="decision"
              value="needs_revision"
              disabled={isSelf || pending}
              title={isSelf ? "Extracted by you — needs a second reviewer" : "Flag value as needing revision"}
              className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Needs revision
            </button>
          </form>
        )}
      </div>
      {isSelf && (
        <p className="mt-1.5 text-[11px] text-amber-800">
          Extracted by you — a second reviewer must verify this value.
        </p>
      )}
      <FormMessage error={state?.message} />
    </div>
  );
}

export function SecondReviewerPanel({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  currentUserId,
  items,
  userNamesById,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  currentUserId: string;
  items: VerificationValueItem[];
  userNamesById: Record<string, string>;
  canContribute: boolean;
}) {
  const toast = useToast();
  const [batchState, batchAction, batchPending] = useActionState(
    async (prev: Parameters<typeof verifyStudyExtractions>[0], fd: FormData) => {
      const res = await verifyStudyExtractions(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  const nonEmpty = items.filter((i) => i.status !== "empty" && !i.supersededAt);
  const eligibleItems = nonEmpty.filter(
    (i) => i.verificationStatus !== "verified" && i.updatedById !== currentUserId,
  );
  const eligibleCount = eligibleItems.length;
  const expectedRevisionsJson = JSON.stringify(Object.fromEntries(eligibleItems.map((i) => [i.id, i.revision])));
  const verifiedCount = nonEmpty.filter((i) => i.verificationStatus === "verified").length;

  return (
    <Card className="space-y-3 border-emerald-200/80">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Second-reviewer verification · {paperCode} ({verifiedCount}/{nonEmpty.length} verified)
          </h3>
          <p className="text-xs text-slate-600">
            Each extracted value must be verified by a second distinct reviewer. Verification is separate from screening decisions.
          </p>
        </div>
        {canContribute && eligibleCount > 0 && (
          <form action={batchAction}>
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="studyId" value={studyId} />
            <input type="hidden" name="expectedRevisions" value={expectedRevisionsJson} />
            <Button type="submit" variant="secondary" disabled={batchPending} className="px-3 py-1.5 text-xs">
              {batchPending ? "Verifying…" : `Verify all eligible values (${eligibleCount})`}
            </Button>
          </form>
        )}
      </div>
      <FormMessage error={batchState?.message} />
      {nonEmpty.length === 0 ? (
        <p className="rounded bg-slate-50 p-3 text-xs text-slate-600">
          No extracted values recorded for {paperCode} yet. Save extraction fields above to begin second-reviewer checking.
        </p>
      ) : (
        <div className="space-y-2">
          {nonEmpty.map((item) => (
            <VerificationRow
              key={item.id}
              tenantSlug={tenantSlug}
              reviewId={reviewId}
              studyId={studyId}
              currentUserId={currentUserId}
              item={item}
              extractorName={item.updatedById ? (userNamesById[item.updatedById] ?? "Teammate") : "Unknown"}
              verifierName={item.verifiedById ? (userNamesById[item.verifiedById] ?? "Reviewer") : null}
              canContribute={canContribute}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function DualReconcileCard({
  tenantSlug,
  reviewId,
  studyId,
  fieldId,
  fieldLabel,
  currentUserId,
  pair,
  userNamesById,
  pdfVersions,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  fieldId: string;
  fieldLabel: string;
  currentUserId: string;
  pair: DualObservationItem[];
  userNamesById: Record<string, string>;
  pdfVersions: PdfVersionOption[];
  canContribute: boolean;
}) {
  const toast = useToast();
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof reconcileDualExtraction>[0], fd: FormData) => {
      const res = await reconcileDualExtraction(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  const mine = pair.find((o) => !o.blinded && o.reviewerId === currentUserId);
  const hasBlinded = pair.some((o) => o.blinded);
  const reconciled = !hasBlinded && pair.length >= 2 && pair.every((o) => Boolean(o.reconciledAt));
  if (pair.length < 2 || hasBlinded) {
    return (
      <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
        <strong>{fieldLabel}</strong> ·{" "}
        {mine ? "Submitted (blinded until a second reviewer submits)" : "Awaiting your independent submission"}
      </div>
    );
  }

  const cmp = compareDualExtractionObservations(pair[0], pair[1]);
  const badgeStyle = reconciled
    ? "bg-emerald-100 text-emerald-800"
    : cmp.kind === "agreed"
      ? "bg-emerald-100 text-emerald-800"
      : cmp.kind === "distinct_conditions"
        ? "bg-sky-100 text-sky-900"
        : "bg-amber-100 text-amber-900";
  const badgeText = reconciled
    ? `Resolved (${pair[0].reconciliationDisposition?.replace(/_/g, " ") ?? "reconciled"})`
    : cmp.kind === "agreed"
      ? "Agreement"
      : cmp.kind === "distinct_conditions"
        ? "Different experimental conditions"
        : "Discrepancy";

  return (
    <div className="space-y-2.5 rounded-md border border-slate-200 bg-surface p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-slate-900">{fieldLabel}</strong>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", badgeStyle)}>{badgeText}</span>
      </div>
      {!reconciled && <p className="text-slate-600">{cmp.reason}</p>}
      {reconciled && pair[0].reconciliationDisposition === "kept_both_conditions" && (
        <p className="text-slate-600">
          Saved as separate condition-specific outcomes (superseding any prior single-cell value for this field).
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {pair.map((o) => (
          <div key={o.id} className="rounded border border-slate-100 bg-slate-50 p-2">
            <div className="font-medium text-slate-800">
              {o.reviewerId === currentUserId ? "You" : (userNamesById[o.reviewerId] ?? "Peer reviewer")}
            </div>
            <div className="mt-0.5 text-slate-900">
              {o.value}
              {o.unit ? ` ${o.unit}` : ""}
            </div>
            {o.conditionNote && <div className="text-[11px] text-slate-600">Condition: {o.conditionNote}</div>}
            {o.sourceLocation && <div className="text-[11px] text-slate-500">Source: {o.sourceLocation}</div>}
            {o.note && o.note !== o.sourceLocation && o.note !== o.conditionNote && (
              <div className="text-[11px] text-slate-500">Note: {o.note}</div>
            )}
          </div>
        ))}
      </div>

      {canContribute && !reconciled && (
        <div className="space-y-2 border-t border-slate-100 pt-2">
          <FormMessage error={state?.message} />
          {cmp.kind === "distinct_conditions" && (
            <form action={action}>
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <input type="hidden" name="studyId" value={studyId} />
              <input type="hidden" name="fieldId" value={fieldId} />
              <input type="hidden" name="disposition" value="kept_both_conditions" />
              <Button type="submit" variant="secondary" disabled={pending} className="px-3 py-1 text-xs">
                {pending ? "Saving…" : "Keep both as separate measurements"}
              </Button>
            </form>
          )}
          <form action={action} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="studyId" value={studyId} />
            <input type="hidden" name="fieldId" value={fieldId} />
            <input type="hidden" name="disposition" value={cmp.kind === "agreed" ? "agreed" : "reconciled"} />
            <input type="hidden" name="status" value="extracted" />
            <input
              type="text"
              name="value"
              defaultValue={pair[0].value}
              required
              aria-label={`Reconciled value for ${fieldLabel}`}
              placeholder="Canonical value"
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            />
            <input
              type="text"
              name="unit"
              defaultValue={pair[0].unit ?? ""}
              aria-label={`Reconciled unit for ${fieldLabel}`}
              placeholder="Unit"
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            />
            <input
              type="text"
              name="conditionNote"
              defaultValue={pair[0].conditionNote ?? ""}
              aria-label={`Reconciled condition for ${fieldLabel}`}
              placeholder="Experimental condition"
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            />
            <input
              type="text"
              name="sourceLocation"
              defaultValue={pair[0].sourceLocation ?? ""}
              aria-label={`Reconciled source for ${fieldLabel}`}
              placeholder="Source location"
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            />
            {pdfVersions.length > 0 && (
              <select
                name="pdfVersionId"
                defaultValue=""
                aria-label={`PDF version for ${fieldLabel}`}
                className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
              >
                <option value="">Current PDF</option>
                {pdfVersions.map((pv) => (
                  <option key={pv.id} value={pv.id}>
                    {pv.name}
                  </option>
                ))}
              </select>
            )}
            <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
              <Button type="submit" disabled={pending} className="px-3 py-1 text-xs">
                {pending
                  ? "Saving…"
                  : cmp.kind === "agreed"
                    ? "Commit agreed value"
                    : "Save reconciled value"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function DualIndependentPanel({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  currentUserId,
  fields,
  observations,
  userNamesById,
  pdfVersions,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  currentUserId: string;
  fields: { id: string; label: string }[];
  observations: DualObservationItem[];
  userNamesById: Record<string, string>;
  pdfVersions: PdfVersionOption[];
  canContribute: boolean;
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof submitIndependentExtraction>[0], fd: FormData) => {
      const res = await submitIndependentExtraction(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setFormKey((k) => k + 1);
      }
      return res;
    },
    undefined,
  );

  const availableFields = fields.filter((f) => {
    const obs = observations.filter((o) => o.fieldId === f.id);
    return obs.length < 2 && !obs.some((o) => o.reviewerId === currentUserId);
  });

  const observedFields = fields.filter((f) => observations.some((o) => o.fieldId === f.id));

  return (
    <Card className="space-y-4 border-sky-200">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">
          Dual independent extraction &amp; reconciliation · {paperCode}
        </h3>
        <p className="text-xs text-slate-600">
          Each reviewer submits independently with experimental conditions and source location. Peer entries remain blinded
          until both reviewers submit. Differing experimental conditions can be kept as separate measurements.
        </p>
      </div>

      {canContribute && availableFields.length > 0 && (
        <form
          key={formKey}
          action={action}
          className="grid gap-2.5 rounded-md border border-slate-200 bg-slate-50/60 p-3 text-xs sm:grid-cols-2 lg:grid-cols-3"
        >
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="reviewId" value={reviewId} />
          <input type="hidden" name="studyId" value={studyId} />
          <div className="sm:col-span-2 lg:col-span-3">
            <FormMessage error={state?.message} />
          </div>
          <div>
            <label htmlFor={`dual-field-${studyId}`} className="block text-[11px] font-medium text-slate-700">
              Extraction field
            </label>
            <select
              id={`dual-field-${studyId}`}
              name="fieldId"
              required
              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-xs"
            >
              {availableFields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`dual-value-${studyId}`} className="block text-[11px] font-medium text-slate-700">
              Independent value
            </label>
            <input
              id={`dual-value-${studyId}`}
              type="text"
              name="value"
              required
              placeholder="e.g. 0.12, NR, or NA"
              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-xs"
            />
          </div>
          <div>
            <label htmlFor={`dual-unit-${studyId}`} className="block text-[11px] font-medium text-slate-700">
              Unit (optional)
            </label>
            <input
              id={`dual-unit-${studyId}`}
              type="text"
              name="unit"
              placeholder="e.g. m RMSE, ms, W"
              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-xs"
            />
          </div>
          <div>
            <label htmlFor={`dual-cond-${studyId}`} className="block text-[11px] font-medium text-slate-700">
              Experimental condition
            </label>
            <input
              id={`dual-cond-${studyId}`}
              type="text"
              name="conditionNote"
              placeholder="Dataset / hardware / sequence"
              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-xs"
            />
          </div>
          <div>
            <label htmlFor={`dual-src-${studyId}`} className="block text-[11px] font-medium text-slate-700">
              Source location
            </label>
            <input
              id={`dual-src-${studyId}`}
              type="text"
              name="sourceLocation"
              placeholder="e.g. Table II, p. 5"
              className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-xs"
            />
          </div>
          {pdfVersions.length > 0 && (
            <div>
              <label htmlFor={`dual-pdf-${studyId}`} className="block text-[11px] font-medium text-slate-700">
                PDF version
              </label>
              <select
                id={`dual-pdf-${studyId}`}
                name="pdfVersionId"
                defaultValue=""
                className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-xs"
              >
                <option value="">Current PDF</option>
                {pdfVersions.map((pv) => (
                  <option key={pv.id} value={pv.id}>
                    {pv.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input type="checkbox" name="isPilot" value="1" className="size-3.5 accent-indigo-600" />
              Mark as pilot extraction
            </label>
            <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
              {pending ? "Submitting…" : "Submit independent extraction"}
            </Button>
          </div>
        </form>
      )}

      {observedFields.length > 0 && (
        <div className="space-y-2.5">
          {observedFields.map((f) => (
            <DualReconcileCard
              key={f.id}
              tenantSlug={tenantSlug}
              reviewId={reviewId}
              studyId={studyId}
              fieldId={f.id}
              fieldLabel={f.label}
              currentUserId={currentUserId}
              pair={observations.filter((o) => o.fieldId === f.id)}
              userNamesById={userNamesById}
              pdfVersions={pdfVersions}
              canContribute={canContribute}
            />
          ))}
        </div>
      )}
    </Card>
  );
}
