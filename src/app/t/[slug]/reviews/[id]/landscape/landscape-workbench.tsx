"use client";

import { useDraftAction, DraftStatus } from "../draft";

import { useState } from "react";
import {
  DEBATE_SIGNAL_OPTIONS,
  EXISTING_REVIEW_TYPE_LABELS,
  GAP_LINK_STANCE_LABELS,
  GAP_STATUS_LABELS,
  OVERLAP_DECISION_META,
} from "@/lib/extraction-templates";
import { useToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import {
  addGapStudyLink,
  createResearchGap,
  saveExistingReview,
  updateExistingReviewMatrixConfig,
} from "./actions";

type StudyOption = { id: string; paperCode: string; title: string };

export function MatrixConfigForm({
  tenantSlug,
  reviewId,
  dimensions,
  proposedCoverageNote,
  proposedDimensionCells,
}: {
  tenantSlug: string;
  reviewId: string;
  dimensions: string[];
  proposedCoverageNote: string | null;
  proposedDimensionCells: Record<string, string>;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useDraftAction(`matrix`,
    async (prev: Parameters<typeof updateExistingReviewMatrixConfig>[0], fd: FormData) => {
      const res = await updateExistingReviewMatrixConfig(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-3">
      <DraftStatus name={`matrix`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="matrix-dims" className="block text-xs font-medium text-slate-700">
            Comparison dimension columns (one per line or comma-separated)
          </label>
          <textarea
            id="matrix-dims"
            name="dimensionsRaw"
            rows={4}
            defaultValue={dimensions.join("\n")}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-xs text-slate-900"
          />
        </div>
        <div className="space-y-2.5">
          <div>
            <label htmlFor="matrix-proposed-cov" className="block text-xs font-medium text-slate-700">
              Proposed review literature coverage
            </label>
            <input
              id="matrix-proposed-cov"
              type="text"
              name="proposedCoverageNote"
              defaultValue={proposedCoverageNote ?? ""}
              placeholder="e.g. 2018–2026"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {dimensions.map((dim, idx) => (
              <div key={dim}>
                <label htmlFor={`matrix-prop-${idx}`} className="block text-[11px] font-medium text-slate-600">
                  Proposed: {dim}
                </label>
                <input
                  id={`matrix-prop-${idx}`}
                  type="text"
                  name={`proposed__${dim}`}
                  defaultValue={proposedDimensionCells[dim] ?? "Undecided"}
                  className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs text-slate-900"
                />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Saving..." : "Save columns"}
        </Button>
      </div>
    </form>
  );
}

export function AddExistingReviewForm({
  tenantSlug,
  reviewId,
  dimensions,
  studies,
}: {
  tenantSlug: string;
  reviewId: string;
  dimensions: string[];
  studies: StudyOption[];
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useDraftAction(`existing-review`,
    async (prev: Parameters<typeof saveExistingReview>[0], fd: FormData) => {
      const res = await saveExistingReview(prev, fd);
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
    <form key={formKey} action={formAction} className="space-y-3 border-t border-slate-200 pt-4">
      <DraftStatus name={`existing-review`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <h3 className="text-sm font-semibold text-slate-900">Add existing review / survey</h3>
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label htmlFor="exrev-title" className="block text-xs font-medium text-slate-700">
            Review title
          </label>
          <input
            id="exrev-title"
            type="text"
            name="title"
            required
            placeholder="e.g. A Survey on Autonomous UAV Navigation"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="exrev-authors" className="block text-xs font-medium text-slate-700">
            Authors &amp; year
          </label>
          <input
            id="exrev-authors"
            type="text"
            name="authorsYear"
            required
            placeholder="e.g. Smith et al. (2023)"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="exrev-type" className="block text-xs font-medium text-slate-700">
            Review type
          </label>
          <select
            id="exrev-type"
            name="reviewType"
            defaultValue="unverified"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(EXISTING_REVIEW_TYPE_LABELS).map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label htmlFor="exrev-pubyear" className="block text-xs font-medium text-slate-700">
            Pub. year
          </label>
          <input
            id="exrev-pubyear"
            type="number"
            name="publicationYear"
            min={1900}
            max={2100}
            placeholder="2023"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="exrev-covstart" className="block text-xs font-medium text-slate-700">
            Coverage start
          </label>
          <input
            id="exrev-covstart"
            type="number"
            name="coverageStartYear"
            min={1900}
            max={2100}
            placeholder="2012"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="exrev-covend" className="block text-xs font-medium text-slate-700">
            Coverage end
          </label>
          <input
            id="exrev-covend"
            type="number"
            name="coverageEndYear"
            min={1900}
            max={2100}
            placeholder="2020"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="exrev-decision" className="block text-xs font-medium text-slate-700">
            Overlap decision (§8 Step 6)
          </label>
          <select
            id="exrev-decision"
            name="overlapDecision"
            defaultValue="not_assessed"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(OVERLAP_DECISION_META).map(([val, meta]) => (
              <option key={val} value={val}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="exrev-study" className="block text-xs font-medium text-slate-700">
            Link study (optional)
          </label>
          <select
            id="exrev-study"
            name="studyId"
            defaultValue=""
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            <option value="">None</option>
            {studies.map((s) => (
              <option key={s.id} value={s.id}>
                {s.paperCode} — {s.title.slice(0, 35)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {dimensions.map((dim, idx) => (
          <div key={dim}>
            <label htmlFor={`exrev-dim-${idx}`} className="block text-xs font-medium text-slate-700">
              {dim}
            </label>
            <input
              id={`exrev-dim-${idx}`}
              type="text"
              name={`dim__${idx}`}
              list={`exrev-dim-opts-${idx}`}
              placeholder="Yes / Limited / No"
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
            />
            <datalist id={`exrev-dim-opts-${idx}`}>
              <option value="Yes" />
              <option value="Limited" />
              <option value="No" />
              <option value="NR" />
            </datalist>
          </div>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="exrev-dbs" className="block text-xs font-medium text-slate-700">
            Databases searched
          </label>
          <input
            id="exrev-dbs"
            type="text"
            name="databasesSearched"
            placeholder="e.g. IEEE Xplore, Scopus"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="exrev-criteria" className="block text-xs font-medium text-slate-700">
            Inclusion/criteria summary
          </label>
          <input
            id="exrev-criteria"
            type="text"
            name="criteriaSummary"
            placeholder="Scope & eligibility notes"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="exrev-limits" className="block text-xs font-medium text-slate-700">
            Limitations
          </label>
          <input
            id="exrev-limits"
            type="text"
            name="limitations"
            placeholder="What did this review omit?"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Adding..." : "Add existing review"}
        </Button>
      </div>
    </form>
  );
}

export function AddResearchGapForm({
  tenantSlug,
  reviewId,
  directionId,
}: {
  tenantSlug: string;
  reviewId: string;
  directionId?: string;
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useDraftAction(`gap`,
    async (prev: Parameters<typeof createResearchGap>[0], fd: FormData) => {
      const res = await createResearchGap(prev, fd);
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
    <form key={formKey} action={formAction} className="space-y-3 border-t border-slate-200 pt-4">
      <DraftStatus name={`gap`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      {directionId && <input type="hidden" name="directionId" value={directionId} />}
      <h3 className="text-sm font-semibold text-slate-900">Add candidate research gap</h3>
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label htmlFor="gap-title" className="block text-xs font-medium text-slate-700">
            Gap title
          </label>
          <input
            id="gap-title"
            type="text"
            name="title"
            required
            placeholder="e.g. Missing onboard energy reporting on comparable UAV hardware"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="gap-signal" className="block text-xs font-medium text-slate-700">
            Debate signal (§2)
          </label>
          <select
            id="gap-signal"
            name="debateSignal"
            defaultValue=""
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            <option value="">Select signal...</option>
            {DEBATE_SIGNAL_OPTIONS.map((sig) => (
              <option key={sig} value={sig}>
                {sig}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="gap-status" className="block text-xs font-medium text-slate-700">
            Status
          </label>
          <select
            id="gap-status"
            name="status"
            defaultValue="candidate"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(GAP_STATUS_LABELS).map(([val, lbl]) => (
              <option key={val} value={val}>
                {lbl}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="gap-formulation" className="block text-xs font-medium text-slate-700">
            Cautious formulation (§7)
          </label>
          <textarea
            id="gap-formulation"
            name="cautiousFormulation"
            rows={2}
            placeholder="Avoid absolute claims until verified across multiple studies and prior reviews."
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="gap-prev" className="block text-xs font-medium text-slate-700">
            Previous reviews checked
          </label>
          <textarea
            id="gap-prev"
            name="previousReviewsChecked"
            rows={2}
            placeholder="Has any prior review already synthesized this issue?"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="gap-importance" className="block text-xs font-medium text-slate-700">
            Why it matters (importance)
          </label>
          <input
            id="gap-importance"
            type="text"
            name="importanceNote"
            placeholder="Scientific or practical relevance"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="gap-scope" className="block text-xs font-medium text-slate-700">
            Scope fit
          </label>
          <input
            id="gap-scope"
            type="text"
            name="scopeNote"
            placeholder="Can this be answered with available evidence?"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs text-slate-900"
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Adding..." : "Add research gap"}
        </Button>
      </div>
    </form>
  );
}

export function LinkStudyToGapForm({
  tenantSlug,
  reviewId,
  gapId,
  studies,
}: {
  tenantSlug: string;
  reviewId: string;
  gapId: string;
  studies: StudyOption[];
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useDraftAction(`gap-link:${gapId}`,
    async (prev: Parameters<typeof addGapStudyLink>[0], fd: FormData) => {
      const res = await addGapStudyLink(prev, fd);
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
    <form key={formKey} action={formAction} className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
      <DraftStatus name={`gap-link:${gapId}`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="gapId" value={gapId} />
      {state?.message && <p className="w-full text-xs text-rose-600">{state.message}</p>}
      <div className="min-w-44 flex-1">
        <label htmlFor={`link-study-${gapId}`} className="block text-[11px] font-medium text-slate-600">
          Study
        </label>
        <select
          id={`link-study-${gapId}`}
          name="studyId"
          required
          defaultValue=""
          className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
        >
          <option value="" disabled>
            Select study...
          </option>
          {studies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.paperCode} — {s.title.slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`link-stance-${gapId}`} className="block text-[11px] font-medium text-slate-600">
          Stance
        </label>
        <select
          id={`link-stance-${gapId}`}
          name="stance"
          defaultValue="supports"
          className="mt-0.5 block rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
        >
          {Object.entries(GAP_LINK_STANCE_LABELS).map(([val, lbl]) => (
            <option key={val} value={val}>
              {lbl}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-40 flex-1">
        <label htmlFor={`link-note-${gapId}`} className="block text-[11px] font-medium text-slate-600">
          Evidence note
        </label>
        <input
          id={`link-note-${gapId}`}
          type="text"
          name="note"
          placeholder="How does this paper relate?"
          className="mt-0.5 block w-full rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
        />
      </div>
      <Button type="submit" variant="secondary" disabled={pending} className="px-3 py-1 text-xs">
        {pending ? "Linking..." : "Link study"}
      </Button>
    </form>
  );
}
