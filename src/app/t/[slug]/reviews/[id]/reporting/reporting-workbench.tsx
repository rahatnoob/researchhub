"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { useToast } from "@/components/toast";
import { Button, FormMessage, SubmissionStatusBadge, cn } from "@/components/ui";
import { DECISION_LABEL, type Decision, type SubmissionStatus } from "@/lib/pipeline";
import {
  createEvidencePackage,
  handoffExternalManuscriptToSubmission,
  registerExternalManuscript,
  saveReportingLocation,
} from "./actions";

export type ExternalManuscriptOption = {
  id: string;
  versionNumber: number;
  label: string;
  externalUrl: string | null;
  fileName: string | null;
};

export function RegisterExternalManuscriptForm({
  tenantSlug,
  reviewId,
  nextVersion,
}: {
  tenantSlug: string;
  reviewId: string;
  nextVersion: number;
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof registerExternalManuscript>[0], fd: FormData) => {
      const res = await registerExternalManuscript(prev, fd);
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
    <form key={formKey} action={action} className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50/60 p-3 text-xs">
      <div className="font-semibold text-slate-900">Register external manuscript version v{nextVersion}</div>
      <FormMessage error={state?.message} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="ext-ms-label" className="block text-[11px] font-medium text-slate-700">
            Version label
          </label>
          <input
            id="ext-ms-label"
            type="text"
            name="label"
            required
            placeholder="e.g. Initial submission draft"
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label htmlFor="ext-ms-url" className="block text-[11px] font-medium text-slate-700">
            External link (Overleaf / Drive, optional)
          </label>
          <input
            id="ext-ms-url"
            type="url"
            name="externalUrl"
            placeholder="https://"
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label htmlFor="ext-ms-file" className="block text-[11px] font-medium text-slate-700">
            File name (optional)
          </label>
          <input
            id="ext-ms-file"
            type="text"
            name="fileName"
            placeholder="e.g. slr-manuscript-v1.docx"
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label htmlFor="ext-ms-notes" className="block text-[11px] font-medium text-slate-700">
            Notes (optional)
          </label>
          <input
            id="ext-ms-notes"
            type="text"
            name="notes"
            placeholder="e.g. Response to R1 comments"
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
          {pending ? "Registering…" : `Register v${nextVersion}`}
        </Button>
      </div>
    </form>
  );
}

export function ReportingLocationRow({
  tenantSlug,
  reviewId,
  externalManuscriptId,
  itemKey,
  label,
  section,
  evidence,
  currentLocation,
  currentConfirmed,
  previousVersionLabel,
  previousLocation,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  externalManuscriptId: string;
  itemKey: string;
  label: string;
  section: string;
  evidence: { available: boolean; summary: string } | null;
  currentLocation: string;
  currentConfirmed: boolean;
  previousVersionLabel: string | null;
  previousLocation: string | null;
  canContribute: boolean;
}) {
  const toast = useToast();
  const [loc, setLoc] = useState(currentLocation);
  const [confirmed, setConfirmed] = useState(currentConfirmed);
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof saveReportingLocation>[0], fd: FormData) => {
      const res = await saveReportingLocation(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <li className="py-2.5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">{section}</span>
            <span className={cn("font-medium", confirmed ? "text-emerald-800" : "text-slate-900")}>{label}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
            {evidence ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 font-medium",
                  evidence.available ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600",
                )}
              >
                Evidence: {evidence.summary}
              </span>
            ) : (
              <span className="text-slate-400">Narrative / manual reporting item</span>
            )}
            {previousVersionLabel && previousLocation && (
              <span className="inline-flex items-center gap-1.5 rounded bg-sky-50 px-2 py-0.5 text-sky-900">
                Prev {previousVersionLabel}: {previousLocation}
                {canContribute && loc !== previousLocation && (
                  <button
                    type="button"
                    onClick={() => setLoc(previousLocation)}
                    className="font-semibold underline hover:text-sky-700"
                  >
                    Use prev
                  </button>
                )}
              </span>
            )}
          </div>
        </div>
        {canContribute ? (
          <form action={action} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <input type="hidden" name="externalManuscriptId" value={externalManuscriptId} />
            <input type="hidden" name="itemKey" value={itemKey} />
            <input
              type="text"
              name="location"
              value={loc}
              onChange={(e) => setLoc(e.target.value)}
              aria-label={`Location for ${itemKey}`}
              placeholder="Section / page (e.g. Methods, p. 4)"
              className="w-52 rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            />
            <label className="flex items-center gap-1 text-[11px] font-medium text-slate-700">
              <input
                type="checkbox"
                name="confirmed"
                value="1"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                aria-label={`Confirm ${itemKey}`}
                className="size-3.5 accent-emerald-600"
              />
              Confirmed
            </label>
            <Button type="submit" variant="secondary" disabled={pending} className="px-2.5 py-1 text-[11px]">
              {pending ? "Saving…" : "Save"}
            </Button>
          </form>
        ) : (
          <div className="text-right text-[11px] text-slate-600">
            <div>{currentLocation || "—"}</div>
            <div>{currentConfirmed ? "Confirmed" : "Unconfirmed"}</div>
          </div>
        )}
      </div>
      <FormMessage error={state?.message} />
    </li>
  );
}

export function CreateEvidencePackageForm({
  tenantSlug,
  reviewId,
  manuscripts,
  defaultManuscriptId,
  canExportFinal,
}: {
  tenantSlug: string;
  reviewId: string;
  manuscripts: ExternalManuscriptOption[];
  defaultManuscriptId: string;
  canExportFinal: boolean;
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [kind, setKind] = useState<"draft" | "final">(canExportFinal ? "final" : "draft");
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof createEvidencePackage>[0], fd: FormData) => {
      const res = await createEvidencePackage(prev, fd);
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
    <form key={formKey} action={action} className="space-y-3 rounded-md border border-slate-200 bg-slate-50/60 p-3 text-xs">
      <div className="font-semibold text-slate-900">Archive an immutable evidence package snapshot</div>
      <FormMessage error={state?.message} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <div className="grid gap-2.5 sm:grid-cols-3">
        <div>
          <label htmlFor="pkg-label" className="block text-[11px] font-medium text-slate-700">
            Package label
          </label>
          <input
            id="pkg-label"
            type="text"
            name="label"
            required
            placeholder="e.g. Submission package v1"
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label htmlFor="pkg-kind" className="block text-[11px] font-medium text-slate-700">
            Package kind
          </label>
          <select
            id="pkg-kind"
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as "draft" | "final")}
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          >
            <option value="draft">Draft / working snapshot</option>
            <option value="final" disabled={!canExportFinal}>
              Final publication package{canExportFinal ? "" : " (blocked — resolve readiness checks)"}
            </option>
          </select>
        </div>
        <div>
          <label htmlFor="pkg-ms" className="block text-[11px] font-medium text-slate-700">
            External manuscript version (optional)
          </label>
          <select
            key={defaultManuscriptId || "none"}
            id="pkg-ms"
            name="externalManuscriptId"
            defaultValue={defaultManuscriptId}
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          >
            <option value="">None linked</option>
            {manuscripts.map((m) => (
              <option key={m.id} value={m.id}>
                v{m.versionNumber} — {m.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-500">
          Each snapshot is append-only with a SHA-256 digest. Later review edits or Submissions updates never overwrite it.
        </p>
        <Button type="submit" disabled={pending || (kind === "final" && !canExportFinal)} className="px-3 py-1.5 text-xs">
          {pending
            ? "Creating…"
            : kind === "final"
              ? "Create final evidence package"
              : "Create draft evidence package"}
        </Button>
      </div>
    </form>
  );
}

export function SubmissionHandoffCard({
  tenantSlug,
  basePath,
  reviewId,
  protocolLocked,
  canCreateSubmissions,
  canManage,
  canContribute,
  manuscripts,
  handoffManuscriptId,
  tenantVenues,
  includedCount,
  linkedSubmission,
}: {
  tenantSlug: string;
  basePath: string;
  reviewId: string;
  protocolLocked: boolean;
  canCreateSubmissions: boolean;
  canManage: boolean;
  canContribute: boolean;
  manuscripts: ExternalManuscriptOption[];
  handoffManuscriptId: string | null;
  tenantVenues: { id: string; name: string }[];
  includedCount: number;
  linkedSubmission: {
    id: string;
    title: string;
    status: SubmissionStatus;
    latestDecision: { round: number; decision: Decision } | null;
  } | null;
}) {
  const toast = useToast();
  const [selectedMsId, setSelectedMsId] = useState(handoffManuscriptId ?? manuscripts.at(-1)?.id ?? "");
  const [state, action, pending] = useActionState(
    async (prev: Parameters<typeof handoffExternalManuscriptToSubmission>[0], fd: FormData) => {
      const res = await handoffExternalManuscriptToSubmission(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  const selectedMs = manuscripts.find((m) => m.id === selectedMsId) ?? null;

  if (linkedSubmission) {
    const activeMs = manuscripts.find((m) => m.id === handoffManuscriptId) ?? null;
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-emerald-950">{linkedSubmission.title}</strong>
              <SubmissionStatusBadge status={linkedSubmission.status} />
            </div>
            <div className="text-xs text-emerald-900">
              {linkedSubmission.latestDecision
                ? `Latest decision: Round ${linkedSubmission.latestDecision.round} · ${DECISION_LABEL[linkedSubmission.latestDecision.decision]}`
                : "No peer-review decision recorded yet."}
              {activeMs ? ` · Handed off manuscript: v${activeMs.versionNumber} (${activeMs.label})` : ""}
            </div>
          </div>
          <Link
            href={`${basePath}/submissions/${linkedSubmission.id}`}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-[#059669] dark:text-white dark:hover:bg-[#047857]"
          >
            Open in Submissions →
          </Link>
        </div>

        {(canManage || canContribute) && manuscripts.length > 0 && (
          <form action={action} className="space-y-2 rounded-md border border-slate-200 bg-slate-50/60 p-3 text-xs">
            <input type="hidden" name="tenantSlug" value={tenantSlug} />
            <input type="hidden" name="reviewId" value={reviewId} />
            <div className="font-medium text-slate-800">Record updated external manuscript handoff</div>
            <p className="text-[11px] text-slate-500">
              Updates the linked submission’s tracked manuscript revision without creating a duplicate submission or
              modifying earlier evidence packages.
            </p>
            <FormMessage error={state?.message} />
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-56 flex-1">
                <label htmlFor="handoff-ms" className="block text-[11px] font-medium text-slate-700">
                  Selected manuscript version
                </label>
                <select
                  id="handoff-ms"
                  name="externalManuscriptId"
                  value={selectedMsId}
                  onChange={(e) => setSelectedMsId(e.target.value)}
                  className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
                >
                  {manuscripts.map((m) => (
                    <option key={m.id} value={m.id}>
                      v{m.versionNumber} — {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit" variant="secondary" disabled={pending} className="px-3 py-1.5 text-xs">
                {pending
                  ? "Updating…"
                  : selectedMs
                    ? `Update handoff to v${selectedMs.versionNumber}`
                    : "Update handoff"}
              </Button>
            </div>
          </form>
        )}
      </div>
    );
  }

  if (!canCreateSubmissions && !canManage) {
    return (
      <p className="text-xs text-slate-500">
        You do not have permission to promote this review to the Submissions tracker.
      </p>
    );
  }

  return (
    <form action={action} className="space-y-3 rounded-md border border-indigo-200 bg-indigo-50/50 p-3 text-xs">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="handoff-promote-ms" className="block text-[11px] font-medium text-slate-700">
            External manuscript version to hand off
          </label>
          <select
            id="handoff-promote-ms"
            name="externalManuscriptId"
            value={selectedMsId}
            onChange={(e) => setSelectedMsId(e.target.value)}
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          >
            <option value="">None selected yet</option>
            {manuscripts.map((m) => (
              <option key={m.id} value={m.id}>
                v{m.versionNumber} — {m.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="handoff-promote-venue" className="block text-[11px] font-medium text-slate-700">
            Target workspace venue (optional)
          </label>
          <select
            id="handoff-promote-venue"
            name="venueId"
            defaultValue=""
            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
          >
            <option value="">Choose later</option>
            {tenantVenues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-600">
          Creates one internal drafting record in Submissions with <strong>{includedCount}</strong> included reference
          {includedCount === 1 ? "" : "s"}
          {selectedMs ? ` linked to manuscript v${selectedMs.versionNumber}` : ""}. Earlier evidence packages remain
          untouched.
        </p>
        <Button type="submit" disabled={pending || !protocolLocked} className="px-3 py-1.5 text-xs">
          {pending ? "Creating…" : "Hand off to Submissions"}
        </Button>
      </div>
      {!protocolLocked && (
        <p className="text-[11px] text-amber-800">Lock the formal protocol before handing off to Submissions.</p>
      )}
    </form>
  );
}
