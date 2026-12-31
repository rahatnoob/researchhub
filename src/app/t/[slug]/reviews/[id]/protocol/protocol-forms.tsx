"use client";

import { useDraftAction, DraftStatus } from "../draft";


import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { EXTRACTION_VERIFICATION_LABELS, SCREENING_MODE_LABELS } from "@/lib/review-templates";
import type { LiteratureReview } from "@/db/schema";
import { addCriterion, saveProtocolDetails } from "../actions";

const SYNTHESIS_APPROACH_LABELS: Record<string, string> = {
  narrative: "Narrative synthesis",
  thematic: "Thematic synthesis",
  quantitative_summary: "Quantitative summary",
  meta_analysis: "Meta-analysis",
};

export function ProtocolDetailsForm({ tenantSlug, review }: { tenantSlug: string; review: LiteratureReview }) {
  const [state, formAction, pending] = useDraftAction(`protocol`, saveProtocolDetails, undefined);
  useResultToast(state, { inlineErrors: true });
  const v = state?.values;

  return (
    <form action={formAction} className="space-y-4">
      <DraftStatus name={`protocol`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={review.id} />
      <FormMessage error={state?.message} />

      <div id="section-04" className="scroll-mt-4">
        <TextAreaField
          label="04 · Search strategy notes (§20–21)"
          name="searchStrategyNotes"
          rows={3}
          placeholder="Concept blocks, Boolean strategy, synonyms, limits, and pilot checks..."
          defaultValue={v?.searchStrategyNotes ?? review.searchStrategyNotes ?? ""}
          errors={state?.errors?.searchStrategyNotes}
        />
      </div>

      <div id="section-05" className="scroll-mt-4">
        <TextAreaField
          label="05 · Planned databases and sources"
          name="plannedDatabases"
          rows={2}
          placeholder="e.g. Scopus, IEEE Xplore, Web of Science, ACM Digital Library, backward/forward citation chasing"
          defaultValue={v?.plannedDatabases ?? review.plannedDatabases ?? ""}
          errors={state?.errors?.plannedDatabases}
        />
      </div>

      <div id="section-06" className="scroll-mt-4 grid gap-4 md:grid-cols-2">
        <SelectField
          label="06 · Screening mode (§22)"
          name="screeningMode"
          options={Object.entries(SCREENING_MODE_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.screeningMode ?? review.screeningMode}
          hint={SCREENING_MODE_LABELS[review.screeningMode]?.hint}
          errors={state?.errors?.screeningMode}
        />
        <SelectField
          label="07 · Extraction verification mode"
          name="extractionVerificationMode"
          options={Object.entries(EXTRACTION_VERIFICATION_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.extractionVerificationMode ?? review.extractionVerificationMode}
          hint={EXTRACTION_VERIFICATION_LABELS[review.extractionVerificationMode]?.hint}
          errors={state?.errors?.extractionVerificationMode}
        />
      </div>

      <div id="section-07" className="scroll-mt-4">
        <TextAreaField
          label="07 · Data extraction plan (optional before lock; detailed fields can be refined via amendments)"
          name="extractionPlan"
          rows={2}
          placeholder="Describe planned data items, coding rules, pilot testing, and how discrepancies are resolved."
          defaultValue={v?.extractionPlan ?? review.extractionPlan ?? ""}
          errors={state?.errors?.extractionPlan}
        />
      </div>

      <div id="section-08" className="scroll-mt-4 grid gap-4 md:grid-cols-2">
        <TextAreaField
          label="08 · Quality appraisal plan (§25)"
          name="qualityPlan"
          rows={3}
          placeholder="Predefine your study-quality criteria (e.g. QA1–QA8) before seeing the results."
          defaultValue={v?.qualityPlan ?? review.qualityPlan ?? ""}
          errors={state?.errors?.qualityPlan}
        />
        <TextAreaField
          label="08 · Or justification for omitting quality appraisal"
          name="qualityJustification"
          rows={3}
          placeholder="If formal quality assessment is not applicable (e.g. scoping/mapping study), justify why."
          defaultValue={v?.qualityJustification ?? review.qualityJustification ?? ""}
          errors={state?.errors?.qualityJustification}
        />
      </div>

      <div id="section-09" className="scroll-mt-4 grid gap-4 md:grid-cols-2">
        <SelectField
          label="09 · Synthesis approach"
          name="synthesisApproach"
          options={Object.entries(SYNTHESIS_APPROACH_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
          defaultValue={v?.synthesisApproach ?? review.synthesisApproach}
          errors={state?.errors?.synthesisApproach}
        />
        <TextAreaField
          label="09 · Synthesis plan (§26)"
          name="synthesisPlan"
          rows={3}
          placeholder="Taxonomy, structured narrative synthesis, or meta-analysis eligibility criteria."
          defaultValue={v?.synthesisPlan ?? review.synthesisPlan ?? ""}
          errors={state?.errors?.synthesisPlan}
        />
      </div>

      <div id="section-10" className="scroll-mt-4 grid gap-4 md:grid-cols-3">
        <Field
          label="10 · Registry (optional)"
          name="registryName"
          placeholder="e.g. OSF Registries"
          defaultValue={v?.registryName ?? review.registryName ?? ""}
          hint="PROSPERO is primarily for health/social-care reviews."
          errors={state?.errors?.registryName}
        />
        <Field
          label="Registration ID"
          name="registryId"
          defaultValue={v?.registryId ?? review.registryId ?? ""}
          errors={state?.errors?.registryId}
        />
        <Field
          label="Registry URL (optional)"
          name="registryUrl"
          type="url"
          placeholder="https://osf.io/..."
          defaultValue={v?.registryUrl ?? review.registryUrl ?? ""}
          errors={state?.errors?.registryUrl}
        />
      </div>

      {review.protocolLockedAt && (
        <TextAreaField
          id="protocol-changeRationale"
          label="Amendment rationale (required — protocol is locked)"
          name="changeRationale"
          defaultValue={state?.values?.changeRationale ?? ""}
          required
          rows={2}
          placeholder="Explain why protocol details are being amended after lock."
          errors={state?.errors?.changeRationale}
        />
      )}

      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Save protocol details"}
      </Button>
    </form>
  );
}

export function AddCriterionForm({
  tenantSlug,
  reviewId,
  kind,
  nextCode,
  isLocked,
}: {
  tenantSlug: string;
  reviewId: string;
  kind: "inclusion" | "exclusion";
  nextCode: string;
  isLocked: boolean;
}) {
  const [state, formAction, pending] = useDraftAction(`criterion:${kind}`, addCriterion, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} key={state?.success} className="space-y-3 border-t border-slate-100 pt-4">
      <DraftStatus name={`criterion:${kind}`} />
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="kind" value={kind} />
      <FormMessage error={state?.message} />
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`${kind}-description`} className="block text-sm font-medium text-slate-700">
            {kind === "inclusion" ? "Inclusion criterion" : "Exclusion criterion"}
          </label>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            Auto-coded as
            <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">{nextCode}</span>
          </span>
        </div>
        <input
          id={`${kind}-description`}
          name="description"
          required
          aria-invalid={!!state?.errors?.description?.length}
          aria-describedby={state?.errors?.description?.length ? `${kind}-description-error` : undefined}
          placeholder={
            kind === "inclusion"
              ? "e.g. Evaluates visual-inertial state estimation for UAVs or aerial robots"
              : "e.g. Editorials, blogs, or studies outside the predefined period"
          }
          defaultValue={state?.values?.description ?? ""}
          className="block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
        />
        {state?.errors?.description?.[0] && (
          <p id={`${kind}-description-error`} className="text-sm text-rose-600">
            {state.errors.description[0]}
          </p>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          id={`${kind}-domain`}
          name="domain"
          label="Eligibility domain"
          placeholder="Population, language, study design…"
          defaultValue={state?.values?.domain ?? ""}
          errors={state?.errors?.domain}
        />
        <SelectField
          id={`${kind}-stage`}
          name="applicability"
          label="Applies at"
          options={["Both stages", "Title and abstract", "Full text"].map((value) => ({ value, label: value }))}
          defaultValue={state?.values?.applicability ?? "Both stages"}
        />
      </div>
      {isLocked && (
        <Field
          id={`${kind}-changeRationale`}
          label="Amendment rationale (required — protocol is locked)"
          name="changeRationale"
          defaultValue={state?.values?.changeRationale ?? ""}
          required
          placeholder="Explain why this criterion is being added after lock."
          errors={state?.errors?.changeRationale}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Adding..." : `Add ${kind === "inclusion" ? "IC" : "EC"}`}
        </Button>
        <details open={Boolean(state?.errors?.code?.length || state?.values?.code)} className="text-xs text-slate-500">
          <summary className="cursor-pointer select-none hover:text-slate-700">Custom code (optional)</summary>
          <div className="mt-2 w-44">
            <Field
              id={`${kind}-code`}
              label="Code"
              name="code"
              placeholder={nextCode}
              defaultValue={state?.values?.code ?? ""}
              errors={state?.errors?.code}
              hint={`Leave blank for ${nextCode}`}
            />
          </div>
        </details>
      </div>
    </form>
  );
}
