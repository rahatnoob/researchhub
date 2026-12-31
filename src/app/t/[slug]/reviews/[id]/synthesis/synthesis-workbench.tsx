"use client";

import { useDraftAction, DraftStatus } from "../draft";

import { useActionState, useState } from "react";
import {
  STUDY_DESIGN_LABELS,
  isQualityCriterionApplicable,
  type StudyDesignType,
} from "@/lib/extraction-verification";
import {
  QUALITY_JUDGMENT_LABELS,
  SYNTHESIS_APPROACH_META,
  type QualityJudgment,
  type SynthesisApproach,
} from "@/lib/review-synthesis";
import { useToast } from "@/components/toast";
import { Button, FormMessage } from "@/components/ui";
import {
  addQualityCriterion,
  createTaxonomyNode,
  saveStudyQualityBatch,
  saveStudyTaxonomy,
  saveSynthesisApproach,
  updateStudyDesign,
} from "./actions";

export function StudyDesignSelectForm({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  studyDesign,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  studyDesign: StudyDesignType | null;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useActionState(
    async (prev: Parameters<typeof updateStudyDesign>[0], fd: FormData) => {
      const res = await updateStudyDesign(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2 text-xs">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <label htmlFor={`study-design-${studyId}`} className="font-medium text-slate-600">
        Design:
      </label>
      <select
        id={`study-design-${studyId}`}
        name="studyDesign"
        aria-label={`Study design for ${paperCode}`}
        defaultValue={studyDesign ?? ""}
        className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
      >
        <option value="">Unspecified (shared criteria only)</option>
        {Object.entries(STUDY_DESIGN_LABELS).map(([val, lbl]) => (
          <option key={val} value={val}>
            {lbl}
          </option>
        ))}
      </select>
      <Button type="submit" variant="secondary" disabled={pending} className="px-2 py-1 text-xs">
        {pending ? "Saving…" : "Save design"}
      </Button>
      {state?.message && <span className="text-rose-600">{state.message}</span>}
    </form>
  );
}

export function AddQualityCriterionForm({
  tenantSlug,
  reviewId,
  nextCode,
}: {
  tenantSlug: string;
  reviewId: string;
  nextCode: string;
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useDraftAction(`quality-criterion`,
    async (prev: Parameters<typeof addQualityCriterion>[0], fd: FormData) => {
      const res = await addQualityCriterion(prev, fd);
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
      <DraftStatus name={`quality-criterion`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Add custom quality criterion</h3>
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
          Auto-coded as
          <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">{nextCode}</span>
        </span>
      </div>
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-5">
        <div className="sm:col-span-3">
          <label htmlFor="qa-question" className="block text-xs font-medium text-slate-700">
            Question
          </label>
          <input
            id="qa-question"
            type="text"
            name="question"
            required
            placeholder="e.g. Is real-world flight testing performed?"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="qa-guidance" className="block text-xs font-medium text-slate-700">
            Guidance (optional)
          </label>
          <input
            id="qa-guidance"
            type="text"
            name="guidance"
            placeholder="Scoring guidance"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
          />
        </div>
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-xs font-medium text-slate-700">
          Applies to study designs (leave unchecked for shared criteria across all studies)
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-700">
          {Object.entries(STUDY_DESIGN_LABELS).map(([val, lbl]) => (
            <label key={val} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                name="applicableDesigns"
                value={val}
                className="size-3.5 accent-indigo-600"
              />
              {lbl}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <details open={Boolean(state?.errors?.code?.length)} className="text-xs text-slate-500">
          <summary className="cursor-pointer select-none hover:text-slate-700">Custom code (optional)</summary>
          <div className="mt-2 w-40">
            <label htmlFor="qa-code" className="block text-xs font-medium text-slate-700">
              Code
            </label>
            <input
              id="qa-code"
              type="text"
              name="code"
              placeholder={nextCode}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-900"
            />
            <p className="mt-1 text-[11px] text-slate-500">Leave blank for {nextCode}</p>
          </div>
        </details>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Adding..." : "Add criterion"}
        </Button>
      </div>
    </form>
  );
}

export function StudyQualityForm({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  studyDesign = null,
  criteria,
  existingMap,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  studyDesign?: StudyDesignType | null;
  criteria: {
    id: string;
    code: string;
    question: string;
    guidance: string | null;
    applicableDesigns?: string[];
  }[];
  existingMap: Record<string, { judgment: QualityJudgment; note: string | null; evidenceLocation?: string | null }>;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useDraftAction(`quality:${studyId}`,
    async (prev: Parameters<typeof saveStudyQualityBatch>[0], fd: FormData) => {
      const res = await saveStudyQualityBatch(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(`${res.success} for ${paperCode}`);
      return res;
    },
    undefined,
  );

  const sharedCriteria = criteria.filter((c) => !c.applicableDesigns || c.applicableDesigns.length === 0);
  const designApplicableCriteria = criteria.filter(
    (c) => c.applicableDesigns && c.applicableDesigns.length > 0 && isQualityCriterionApplicable(c.applicableDesigns, studyDesign),
  );
  const skippedCriteria = criteria.filter(
    (c) => c.applicableDesigns && c.applicableDesigns.length > 0 && !isQualityCriterionApplicable(c.applicableDesigns, studyDesign),
  );

  const renderRows = (rows: typeof criteria) => (
    <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
      {rows.map((c) => {
        const ex = existingMap[c.id];
        return (
          <div key={c.id} className="grid items-start gap-2 p-2.5 text-xs sm:grid-cols-12">
            <input type="hidden" name="criterionIds" value={c.id} />
            <div className="sm:col-span-5">
              <span className="font-semibold text-slate-900">{c.code}</span>{" "}
              <span className="text-slate-700">{c.question}</span>
              {c.guidance && <div className="mt-0.5 text-[11px] text-slate-500">{c.guidance}</div>}
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`qa-${studyId}-${c.id}`} className="sr-only">
                Judgment for {paperCode} {c.code}
              </label>
              <select
                id={`qa-${studyId}-${c.id}`}
                name={`judgment__${c.id}`}
                defaultValue={ex?.judgment ?? ""}
                className="block w-full rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
              >
                <option value="">Not assessed</option>
                {Object.entries(QUALITY_JUDGMENT_LABELS).map(([val, lbl]) => (
                  <option key={val} value={val}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`qa-ev-${studyId}-${c.id}`} className="sr-only">
                Supporting passage for {paperCode} {c.code}
              </label>
              <input
                id={`qa-ev-${studyId}-${c.id}`}
                type="text"
                name={`evidence__${c.id}`}
                defaultValue={ex?.evidenceLocation ?? ""}
                placeholder="Page / section / passage"
                className="block w-full rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor={`qa-note-${studyId}-${c.id}`} className="sr-only">
                Note for {paperCode} {c.code}
              </label>
              <input
                id={`qa-note-${studyId}-${c.id}`}
                type="text"
                name={`note__${c.id}`}
                defaultValue={ex?.note ?? ""}
                placeholder="Justification / rationale"
                className="block w-full rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs text-slate-900"
              />
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <form action={formAction} className="mt-3 space-y-3">
      <DraftStatus name={`quality:${studyId}`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <FormMessage error={state?.message} />
      {sharedCriteria.length > 0 && (
        <div className="space-y-1.5">
          {designApplicableCriteria.length > 0 || skippedCriteria.length > 0 ? (
            <h4 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Shared criteria (all study designs)
            </h4>
          ) : null}
          {renderRows(sharedCriteria)}
        </div>
      )}
      {designApplicableCriteria.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">
            Design-specific criteria{studyDesign ? ` · ${STUDY_DESIGN_LABELS[studyDesign]}` : ""}
          </h4>
          {renderRows(designApplicableCriteria)}
        </div>
      )}
      {skippedCriteria.length > 0 && (
        <p className="rounded bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-500">
          Not applicable for {studyDesign ? STUDY_DESIGN_LABELS[studyDesign] : "unspecified design"} (excluded from missing
          counts): {skippedCriteria.map((c) => `${c.code}`).join(", ")}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
          {pending ? "Saving..." : `Save quality for ${paperCode}`}
        </Button>
      </div>
    </form>
  );
}

export function AddTaxonomyNodeForm({
  tenantSlug,
  reviewId,
  nodes,
}: {
  tenantSlug: string;
  reviewId: string;
  nodes: { id: string; name: string }[];
}) {
  const toast = useToast();
  const [formKey, setFormKey] = useState(0);
  const [state, formAction, pending] = useDraftAction(`taxonomy`,
    async (prev: Parameters<typeof createTaxonomyNode>[0], fd: FormData) => {
      const res = await createTaxonomyNode(prev, fd);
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
    <form key={formKey} action={formAction} className="space-y-3">
      <DraftStatus name={`taxonomy`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="tax-name" className="block text-xs font-medium text-slate-700">
            Category name
          </label>
          <input
            id="tax-name"
            type="text"
            name="name"
            required
            placeholder="e.g. Optimization-based"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
        <div>
          <label htmlFor="tax-parent" className="block text-xs font-medium text-slate-700">
            Parent category (optional)
          </label>
          <select
            id="tax-parent"
            name="parentId"
            defaultValue=""
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            <option value="">Top-level category</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="tax-desc" className="block text-xs font-medium text-slate-700">
            Description (optional)
          </label>
          <input
            id="tax-desc"
            type="text"
            name="description"
            placeholder="Defining characteristics"
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Adding..." : "Add category"}
        </Button>
      </div>
    </form>
  );
}

export function StudyTaxonomyForm({
  tenantSlug,
  reviewId,
  studyId,
  paperCode,
  nodes,
  assignedNodeIds,
}: {
  tenantSlug: string;
  reviewId: string;
  studyId: string;
  paperCode: string;
  nodes: { id: string; name: string }[];
  assignedNodeIds: string[];
}) {
  const toast = useToast();
  const [state, formAction, pending] = useDraftAction(`taxonomy:${studyId}`,
    async (prev: Parameters<typeof saveStudyTaxonomy>[0], fd: FormData) => {
      const res = await saveStudyTaxonomy(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(`${paperCode} taxonomy saved`);
      return res;
    },
    undefined,
  );
  const assigned = new Set(assignedNodeIds);

  return (
    <form action={formAction} className="mt-2 flex flex-wrap items-center gap-3">
      <DraftStatus name={`taxonomy:${studyId}`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      {state?.message && <span className="w-full text-xs text-rose-600">{state.message}</span>}
      {nodes.map((n) => (
        <label key={n.id} className="flex items-center gap-1.5 text-xs text-slate-700">
          <input
            id={`tax-${studyId}-${n.id}`}
            type="checkbox"
            name="nodeIds"
            value={n.id}
            defaultChecked={assigned.has(n.id)}
            className="size-3.5 accent-indigo-600"
          />
          {n.name}
        </label>
      ))}
      <Button type="submit" variant="secondary" disabled={pending} className="ml-auto px-2.5 py-1 text-xs">
        {pending ? "Saving..." : "Save tags"}
      </Button>
    </form>
  );
}

export function SynthesisApproachForm({
  tenantSlug,
  reviewId,
  approach,
  rationale,
}: {
  tenantSlug: string;
  reviewId: string;
  approach: SynthesisApproach;
  rationale: string | null;
}) {
  const toast = useToast();
  const [state, formAction, pending] = useDraftAction(`approach`,
    async (prev: Parameters<typeof saveSynthesisApproach>[0], fd: FormData) => {
      const res = await saveSynthesisApproach(prev, fd);
      if (res?.message) toast.error(res.message);
      else if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  return (
    <form action={formAction} className="space-y-3">
      <DraftStatus name={`approach`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <FormMessage error={state?.message} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="syn-approach" className="block text-xs font-medium text-slate-700">
            Synthesis approach (§26 &amp; Principle #11)
          </label>
          <select
            id="syn-approach"
            name="synthesisApproach"
            defaultValue={approach}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          >
            {Object.entries(SYNTHESIS_APPROACH_META).map(([val, meta]) => (
              <option key={val} value={val}>
                {meta.label}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="syn-rationale" className="block text-xs font-medium text-slate-700">
            Justification (why narrative vs. quantitative / meta-analysis?)
          </label>
          <input
            id="syn-rationale"
            type="text"
            name="synthesisRationale"
            defaultValue={rationale ?? ""}
            placeholder="e.g. Heterogeneous hardware and metrics preclude statistical meta-analysis."
            className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
          />
        </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Saving..." : "Save synthesis approach"}
        </Button>
      </div>
    </form>
  );
}
