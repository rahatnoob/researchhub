"use client";

import { useActionState, useState } from "react";
import { REVIEW_FEATURE_KEYS, type ReviewFeatureKey } from "@/db/schema";
import {
  REVIEW_FEATURE_META,
  REVIEW_FEATURE_PRESETS,
  countEnabledReviewFeatures,
  detectReviewFeaturePreset,
  type ResolvedReviewFeatures,
  type ReviewFeaturePresetKey,
} from "@/lib/review-templates";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage, cn } from "@/components/ui";
import { saveReviewFeatures } from "./actions";

const FEATURE_GROUPS: readonly ("Coaching" | "Rigor" | "Publishing")[] = ["Coaching", "Rigor", "Publishing"];

export function ReviewFeaturesConfig({
  tenantSlug,
  reviewId,
  initialFeatures,
}: {
  tenantSlug: string;
  reviewId: string;
  initialFeatures: ResolvedReviewFeatures;
}) {
  const [selected, setSelected] = useState<ResolvedReviewFeatures>(initialFeatures);
  const [state, formAction, pending] = useActionState(saveReviewFeatures, undefined);
  useResultToast(state, { inlineErrors: true });

  const enabledCount = countEnabledReviewFeatures(selected);
  const activePreset = detectReviewFeaturePreset(selected);

  const applyPreset = (presetKey: ReviewFeaturePresetKey) => {
    setSelected({ ...REVIEW_FEATURE_PRESETS[presetKey].features });
  };

  const toggleKey = (key: ReviewFeatureKey) => {
    setSelected((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <details className="mt-4 rounded-md border border-slate-200 bg-slate-50/70 p-3">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-800">
        <span>Configure optional SLR modules for researchers</span>
        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
          {activePreset === "lean"
            ? "Lean SLR (core only)"
            : activePreset === "beginner"
              ? `Guided Beginner (${enabledCount}/${REVIEW_FEATURE_KEYS.length})`
              : activePreset === "full"
                ? `Full Formal (${enabledCount}/${REVIEW_FEATURE_KEYS.length})`
                : `Custom (${enabledCount}/${REVIEW_FEATURE_KEYS.length} enabled)`}
        </span>
      </summary>

      <form action={formAction} className="mt-3 space-y-4 border-t border-slate-200 pt-3">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="reviewId" value={reviewId} />
        <FormMessage error={state?.message} />

        <p className="text-xs text-slate-600">
          Only supervisors and review managers can change active modules. Turning a module off hides it from the workspace
          without deleting any saved data.
        </p>

        {/* Quick presets */}
        <div>
          <div className="text-[11px] font-semibold tracking-wide text-slate-500 uppercase">Quick presets</div>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
            {(Object.entries(REVIEW_FEATURE_PRESETS) as [
              ReviewFeaturePresetKey,
              (typeof REVIEW_FEATURE_PRESETS)[ReviewFeaturePresetKey],
            ][]).map(([key, preset]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyPreset(key)}
                className={cn(
                  "rounded-md border p-2.5 text-left transition-colors",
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
        </div>

        {/* Individual toggles grouped by category */}
        <div className="grid gap-3 md:grid-cols-3">
          {FEATURE_GROUPS.map((grp) => {
            const keys = REVIEW_FEATURE_KEYS.filter((k) => REVIEW_FEATURE_META[k].group === grp);
            return (
              <fieldset key={grp} className="rounded-md border border-slate-200 bg-surface p-3">
                <legend className="px-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{grp}</legend>
                <div className="mt-1 space-y-2.5">
                  {keys.map((key) => {
                    const meta = REVIEW_FEATURE_META[key];
                    return (
                      <label key={key} className="flex cursor-pointer items-start gap-2 text-xs">
                        <input
                          type="checkbox"
                          name="features"
                          value={key}
                          checked={selected[key]}
                          onChange={() => toggleKey(key)}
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
              </fieldset>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            Core SLR workflow (Overview, Protocol IC/EC, Searches, Screening + PRISMA diagram, Extraction, Synthesis &amp;
            Exports) is always enabled.
          </span>
          <Button type="submit" disabled={pending} className="px-3 py-1.5 text-xs">
            {pending ? "Saving modules..." : "Save workflow modules"}
          </Button>
        </div>
      </form>
    </details>
  );
}
