"use client";

import { useDraftAction, DraftStatus } from "../draft";

import { startTransition, useEffect, useState } from "react";
import { MANUSCRIPT_SECTIONS, TARGET_VENUE_STATUS_LABELS, VENUE_REVIEW_POLICY_LABELS } from "@/lib/review-synthesis";
import { useToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import { addTargetVenue, promoteReviewToSubmission, saveManuscriptDraft } from "./actions";

export function PromoteReviewForm({
  tenantSlug,
  reviewId,
  tenantVenues,
  defaultVenueId,
  includedCount,
}: {
  tenantSlug: string;
  reviewId: string;
  tenantVenues: { id: string; name: string }[];
  defaultVenueId: string;
  includedCount: number;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useDraftAction(`venue-link`,
    async (prev: Parameters<typeof promoteReviewToSubmission>[0], fd: FormData) => {
      const res = await promoteReviewToSubmission(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-3 rounded-md border border-indigo-200 bg-indigo-50/50 p-3">
      <DraftStatus name={`venue-link`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor="promote-venue" className="block text-xs font-medium text-slate-700">
            Target workspace venue (optional)
          </label>
          <select
            id="promote-venue"
            name="venueId"
            defaultValue={defaultVenueId}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            <option value="">Choose later</option>
            {tenantVenues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Promoting..." : "Promote to paper submission"}
        </Button>
      </div>
      <p className="text-xs text-slate-600">
        Creates a drafting submission in the same research group, copies active group members as co-authors, attaches{" "}
        <strong>{includedCount}</strong> included reference{includedCount === 1 ? "" : "s"}, and advances phase to{" "}
        <em>Manuscript</em>.
      </p>
    </form>
  );
}

export function AddTargetVenueForm({
  tenantSlug,
  reviewId,
  tenantVenues,
  venueTypes,
  target,
}: {
  tenantSlug: string;
  reviewId: string;
  tenantVenues: { id: string; name: string; type: string }[];
  venueTypes: string[];
  target?: typeof import("@/db/schema").reviewTargetVenues.$inferSelect;
}) {
  const prefix = target ? target.id + "-" : "";
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useDraftAction(`venue:${target?.id ?? "new"}`, async (prev: Parameters<typeof addTargetVenue>[0], fd: FormData) => {
    const res = await addTargetVenue(prev, fd);
    if (res?.message) toast.error(res.message);
    else if (res?.success) {
      toast.success(res.success);
      setFormKey((k) => k + 1);
    }
    return res;
  }, undefined);

  return (
    <form
      key={formKey}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="space-y-3 border-t border-slate-200 pt-4"
    >
      <DraftStatus name={`venue:${target?.id ?? "new"}`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="targetId" value={target?.id ?? ""} />
      <h3 className="text-sm font-semibold text-slate-900">
        {target ? "Edit venue" : "Add target journal / conference to shortlist"}
      </h3>
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor={prefix + "tv-venue-id"} className="block text-xs font-medium text-slate-700">
            Link workspace venue (optional)
          </label>
          <select
            id={prefix + "tv-venue-id"}
            name="venueId"
            defaultValue={target?.venueId ?? ""}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            <option value="">Custom venue (not in workspace)</option>
            {tenantVenues.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={prefix + "tv-name"} className="block text-xs font-medium text-slate-700">
            Venue name (inherits if linked)
          </label>
          <input
            id={prefix + "tv-name"}
            type="text"
            name="name"
            defaultValue={target?.name ?? ""}
            placeholder="e.g. IEEE Access, Drones, Robotics and Autonomous Systems"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor={prefix + "tv-type"} className="block text-xs font-medium text-slate-700">
            Type
          </label>
          <select
            id={prefix + "tv-type"}
            name="venueType"
            defaultValue={target?.venueType ?? venueTypes[0] ?? "journal"}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            {venueTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor={prefix + "tv-accepts"} className="block text-xs font-medium text-slate-700">
            Accepts systematic reviews?
          </label>
          <select
            id={prefix + "tv-accepts"}
            name="acceptsReviews"
            defaultValue={target?.acceptsReviews ?? "unknown"}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(VENUE_REVIEW_POLICY_LABELS).map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={prefix + "tv-status"} className="block text-xs font-medium text-slate-700">
            Shortlist status
          </label>
          <select
            id={prefix + "tv-status"}
            name="status"
            defaultValue={target?.status ?? "candidate"}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(TARGET_VENUE_STATUS_LABELS).map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={prefix + "tv-indexing"} className="block text-xs font-medium text-slate-700">
            Indexing status
          </label>
          <input
            id={prefix + "tv-indexing"}
            type="text"
            name="indexingStatus"
            defaultValue={target?.indexingStatus ?? ""}
            placeholder="e.g. SCIE, Scopus"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor={prefix + "tv-fee"} className="block text-xs font-medium text-slate-700">
            Fees / open-access options
          </label>
          <input
            id={prefix + "tv-fee"}
            type="text"
            name="feeNote"
            defaultValue={target?.feeNote ?? ""}
            placeholder="e.g. Hybrid / APC $2,000"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor={prefix + "tv-scope"} className="block text-xs font-medium text-slate-700">
            Scope &amp; audience fit
          </label>
          <input
            id={prefix + "tv-scope"}
            type="text"
            name="scopeFit"
            defaultValue={target?.scopeFit ?? ""}
            placeholder="How well does it match?"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor={prefix + "tv-method"} className="block text-xs font-medium text-slate-700">
            Methodological expectations
          </label>
          <input
            id={prefix + "tv-method"}
            type="text"
            name="methodExpectations"
            defaultValue={target?.methodExpectations ?? ""}
            placeholder="e.g. PRISMA 2020 required"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor={prefix + "tv-website"} className="block text-xs font-medium text-slate-700">
            Website
          </label>
          <input
            id={prefix + "tv-website"}
            type="url"
            name="website"
            defaultValue={target?.website ?? ""}
            placeholder="https://"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor={prefix + "tv-guidelines"} className="block text-xs font-medium text-slate-700">
            Author guidelines URL
          </label>
          <input
            id={prefix + "tv-guidelines"}
            type="url"
            name="authorGuidelinesUrl"
            defaultValue={target?.authorGuidelinesUrl ?? ""}
            placeholder="https://"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label htmlFor={prefix + "tv-notes"} className="block text-xs font-medium text-slate-700">
            Notes
          </label>
          <input
            id={prefix + "tv-notes"}
            type="text"
            name="notes"
            defaultValue={target?.notes ?? ""}
            placeholder="Additional verification notes"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : target ? "Save target venue" : "Add target venue"}
        </Button>
      </div>
    </form>
  );
}

export function ManuscriptDraftForm({
  tenantSlug,
  reviewId,
  draft,
  version,
  citations,
}: {
  tenantSlug: string;
  reviewId: string;
  version: number;
  citations: { paperCode: string; citationKey: string; title: string }[];
  draft: Record<string, string | undefined>;
}) {
  const [values, setValues] = useState(draft);
  const [baseVersion, setVersion] = useState(version);
  const [dirty, setDirty] = useState(false);
  const [active, setActive] = useState("abstract");
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const toast = useToast();
  const [state, formAction, pending] = useDraftAction(`manuscript`,
    async (prev: Parameters<typeof saveManuscriptDraft>[0], fd: FormData) => {
      const res = await saveManuscriptDraft(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) {
        toast.success(res.success);
        setVersion((v) => v + 1);
        setDirty(false);
      }
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-4">
      <DraftStatus name={`manuscript`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="version" value={baseVersion} />
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-surface p-2 text-xs">
        <span role="status">
          Version {baseVersion} · {dirty ? "Unsaved edits" : "Saved"}
        </span>
        <select
          disabled={pending}
          aria-label="Insert citation"
          value=""
          className="max-w-full rounded border bg-surface p-2 sm:max-w-xs"
          onChange={(event) => {
            const area = document.getElementById("ms-" + active) as HTMLTextAreaElement;
            const citation = event.target.value;
            if (!citation || !area) return;
            const next = area.value.slice(0, area.selectionStart) + citation + area.value.slice(area.selectionEnd);
            const caret = area.selectionStart + citation.length;
            setValues({ ...values, [active]: next });
            setDirty(true);
            requestAnimationFrame(() => {
              area.focus();
              area.setSelectionRange(caret, caret);
            });
          }}
        >
          <option value="">Insert citation in {MANUSCRIPT_SECTIONS.find((s) => s.key === active)?.heading}</option>
          {citations.map((c) => (
            <option key={c.paperCode} value={"\\cite{" + c.citationKey + "}"}>
              {c.paperCode} · {c.title}
            </option>
          ))}
        </select>
        <Button type="submit" disabled={pending}>
          Save changes
        </Button>
      </div>
      <FormMessage error={state?.message} />
      {MANUSCRIPT_SECTIONS.map((sec) => (
        <div key={sec.key}>
          <label htmlFor={`ms-${sec.key}`} className="block text-sm font-semibold text-slate-900">
            {sec.heading}
          </label>
          <p className="mt-0.5 text-xs text-slate-500">{sec.prompt}</p>
          <textarea
            id={`ms-${sec.key}`}
            name={sec.key}
            rows={sec.key === "abstract" ? 3 : 4}
            readOnly={pending}
            value={values[sec.key] ?? ""}
            onFocus={() => setActive(sec.key)}
            onChange={(event) => {
              setValues({ ...values, [sec.key]: event.target.value });
              setDirty(true);
            }}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900"
          />
          <p className="text-right text-xs text-slate-500">
            {values[sec.key]?.trim().split(/\s+/).filter(Boolean).length ?? 0} words · {values[sec.key]?.length ?? 0}/50,000
            characters
          </p>
        </div>
      ))}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save manuscript draft"}
        </Button>
      </div>
    </form>
  );
}
