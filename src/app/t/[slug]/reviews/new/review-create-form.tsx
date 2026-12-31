"use client";

import { useActionState, useState } from "react";
import { REVIEW_FEATURE_KEYS, REVIEW_STARTING_POINTS, type ReviewFeatureKey } from "@/db/schema";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField, cn } from "@/components/ui";
import {
  FRAMEWORK_LABELS,
  LEAN_REVIEW_FEATURES,
  REVIEW_FEATURE_META,
  REVIEW_FEATURE_PRESETS,
  SCREENING_MODE_LABELS,
  STARTING_POINT_META,
  detectReviewFeaturePreset,
  type ResolvedReviewFeatures,
  type ReviewFeaturePresetKey,
  type ReviewStartingPoint,
} from "@/lib/review-templates";
import { createReview } from "../actions";

type Props = {
  tenantSlug: string;
  groups: { id: string; name: string }[];
  manageableGroupIds: string[];
  areas: string[];
  defaultGroupId?: string;
};

export function ReviewCreateForm({ tenantSlug, groups, manageableGroupIds, areas, defaultGroupId }: Props) {
  const [state, formAction, pending] = useActionState(createReview, undefined);
  const v = state?.values;
  useResultToast(state, { inlineErrors: true });

  const [selectedGroupId, setSelectedGroupId] = useState(v?.groupId ?? defaultGroupId ?? groups[0]?.id ?? "");
  const [startingPoint, setStartingPoint] = useState<ReviewStartingPoint>(
    (v?.startingPoint as ReviewStartingPoint) ?? "idea",
  );
  const [importMethod, setImportMethod] = useState<"upload" | "structured" | "manual">(
    (v?.importMethod as "upload" | "structured" | "manual") ?? "upload",
  );
  const [selectedFeatures, setSelectedFeatures] = useState<ResolvedReviewFeatures>({ ...LEAN_REVIEW_FEATURES });
  const canConfigure = manageableGroupIds.includes(selectedGroupId);
  const activePreset = detectReviewFeaturePreset(selectedFeatures);

  const toggleFeature = (key: ReviewFeatureKey) => {
    setSelectedFeatures((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="titleStyle" value="descriptive" />
      <input type="hidden" name="startingPoint" value={startingPoint} />
      <input type="hidden" name="importMethod" value={importMethod} />
      {canConfigure && <input type="hidden" name="featuresConfigured" value="1" />}
      <FormMessage error={state?.message} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-slate-900">Where are you in your research?</legend>
        <p className="text-xs text-slate-500">
          Every path opens the same workspace. Skipped exploration steps are never marked complete.
        </p>
        <div className="grid gap-2.5 sm:grid-cols-3">
          {REVIEW_STARTING_POINTS.map((key) => {
            const meta = STARTING_POINT_META[key];
            const selected = startingPoint === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={selected}
                onClick={() => setStartingPoint(key)}
                className={cn(
                  "rounded-lg border p-3 text-left transition-colors",
                  selected
                    ? "border-indigo-500 bg-indigo-50/80 ring-1 ring-indigo-300"
                    : "border-slate-200 bg-surface hover:border-slate-300",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-indigo-700">{meta.num}</span>
                  <span className="text-[11px] font-medium text-slate-500">{meta.nextActivity}</span>
                </div>
                <div className="mt-1 text-sm font-semibold text-slate-900">{meta.title}</div>
                <p className="mt-1 text-[11px] leading-snug text-slate-600">{meta.summary}</p>
              </button>
            );
          })}
        </div>
      </fieldset>

      {startingPoint === "existing_protocol" && (
        <div className="space-y-2 rounded-md border border-indigo-200 bg-indigo-50/50 p-3">
          <div className="text-xs font-semibold text-slate-900">How would you like to bring in your protocol?</div>
          <div className="grid gap-2 sm:grid-cols-3">
            {(
              [
                ["upload", "Upload protocol document", "Extract fields from PDF, Markdown, or TXT and verify side-by-side."],
                ["structured", "Structured guided entry", "Paste sections and verify each critical field before applying."],
                ["manual", "Manual entry", "Go straight to the 10-section protocol builder."],
              ] as const
            ).map(([val, label, hint]) => (
              <button
                key={val}
                type="button"
                aria-pressed={importMethod === val}
                onClick={() => setImportMethod(val)}
                className={cn(
                  "rounded-md border p-2 text-left text-xs transition-colors",
                  importMethod === val
                    ? "border-indigo-500 bg-surface ring-1 ring-indigo-300"
                    : "border-slate-200 bg-surface/80 hover:border-slate-300",
                )}
              >
                <div className="font-semibold text-slate-900">{label}</div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{hint}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      <SelectField
        label="Research group"
        name="groupId"
        required
        options={groups.map((g) => ({ value: g.id, label: g.name }))}
        value={selectedGroupId}
        onChange={(e) => setSelectedGroupId(e.target.value)}
        errors={state?.errors?.groupId}
      />

      <TextAreaField
        label="Core research problem / topic"
        name="topic"
        required
        rows={3}
        placeholder="e.g. Evaluating computationally efficient visual-inertial odometry for resource-constrained UAVs in GPS-denied settings."
        defaultValue={v?.topic}
        errors={state?.errors?.topic}
      />

      <Field
        label="Working title"
        name="title"
        required
        placeholder="e.g. Visual-Inertial Odometry for UAV Navigation: A Systematic Review"
        defaultValue={v?.title}
        hint="Treat this as a working title until you finalize scope."
        errors={state?.errors?.title}
      />

      {startingPoint === "questions" && (
        <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/60 p-3">
          <TextAreaField
            label="Initial research questions (one per line)"
            name="initialQuestions"
            rows={4}
            placeholder={"RQ1: Which architectures are most widely evaluated?\nRQ2: How consistently are latency and energy reported?"}
            defaultValue={v?.initialQuestions}
            hint="Auto-coded as RQ1, RQ2, … You can refine them and add evidence plans in the protocol builder."
            errors={state?.errors?.initialQuestions}
          />
          <TextAreaField
            label="Review objective (optional)"
            name="objective"
            rows={2}
            placeholder="To systematically characterize and compare..."
            defaultValue={v?.objective}
            errors={state?.errors?.objective}
          />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Question framework"
          name="frameworkType"
          options={Object.entries(FRAMEWORK_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.frameworkType ?? "picoc"}
          errors={state?.errors?.frameworkType}
        />
        <SelectField
          label="Screening mode"
          name="screeningMode"
          options={Object.entries(SCREENING_MODE_LABELS).map(([value, meta]) => ({
            value,
            label: meta.label,
          }))}
          defaultValue={v?.screeningMode ?? "single"}
          errors={state?.errors?.screeningMode}
        />
      </div>

      {areas.length > 0 && (
        <SelectField
          label="Research area (optional)"
          name="researchArea"
          placeholder="None"
          options={areas.map((a) => ({ value: a, label: a }))}
          defaultValue={v?.researchArea ?? ""}
          errors={state?.errors?.researchArea}
        />
      )}

      {canConfigure && (
        <div className="rounded-md border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
          <div>
            <div className="text-xs font-semibold text-slate-900">Workflow modules (Supervisor configuration)</div>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Choose which optional SLR modules are visible to researchers in this review. You can change this anytime.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.entries(REVIEW_FEATURE_PRESETS) as [
              ReviewFeaturePresetKey,
              (typeof REVIEW_FEATURE_PRESETS)[ReviewFeaturePresetKey],
            ][]).map(([key, preset]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedFeatures({ ...preset.features })}
                className={cn(
                  "rounded-md border p-2 text-left transition-colors",
                  activePreset === key
                    ? "border-indigo-400 bg-indigo-50/80 ring-1 ring-indigo-300"
                    : "border-slate-200 bg-surface hover:border-slate-300",
                )}
              >
                <div className="text-xs font-semibold text-slate-900">{preset.label}</div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{preset.description}</p>
              </button>
            ))}
          </div>

          <details className="text-xs">
            <summary className="cursor-pointer font-medium text-indigo-700">Customize individual modules</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {REVIEW_FEATURE_KEYS.map((key) => {
                const meta = REVIEW_FEATURE_META[key];
                return (
                  <label key={key} className="flex cursor-pointer items-start gap-2 rounded border border-slate-200 bg-surface p-2">
                    <input
                      type="checkbox"
                      name="features"
                      value={key}
                      checked={selectedFeatures[key]}
                      onChange={() => toggleFeature(key)}
                      className="mt-0.5 size-4 shrink-0 accent-indigo-600"
                    />
                    <span>
                      <span className="block font-medium text-slate-900">{meta.label}</span>
                      <span className="block text-[11px] leading-snug text-slate-500">{meta.summary}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </details>

          {/* Keep hidden inputs when <details> is closed? React renders checkboxes inside <details> in the DOM even when closed, so FormData always submits them! */}
        </div>
      )}

      <div className="pt-1">
        <Button type="submit" disabled={pending}>
          {pending ? "Creating review..." : "Create review"}
        </Button>
      </div>
    </form>
  );
}
