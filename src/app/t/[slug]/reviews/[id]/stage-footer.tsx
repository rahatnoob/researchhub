"use client";

import Link from "next/link";
import {
  PIPELINE_STATUS_META,
  getStageFooterModel,
  type CoreStepKey,
} from "@/lib/review-progress";
import { useWorkspace } from "./workspace";

export function StageFooter({ step }: { step: CoreStepKey }) {
  const { progress, root } = useWorkspace();
  if (!progress) return null;

  const model = getStageFooterModel(progress, step);
  const meta = PIPELINE_STATUS_META[model.step.status];

  return (
    <footer
      aria-label={`${model.step.label} stage status`}
      className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-surface px-5 py-4 shadow-xs print:hidden"
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${meta.pillClass}`}
          >
            <span aria-hidden="true">{meta.symbol}</span>
            <span>{meta.label}</span>
          </span>
          <span className="font-semibold text-slate-900">{model.step.label}</span>
          <span className="text-xs text-slate-500">({model.step.badge})</span>
        </div>
        <p className="text-xs text-slate-600">{model.step.detail}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 text-sm font-medium">
        {model.prev ? (
          <Link
            href={root + model.prev.href}
            className="rounded-lg border border-slate-300 bg-surface px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ← Previous
          </Link>
        ) : (
          <Link
            href={root}
            className="rounded-lg border border-slate-300 bg-surface px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ← Overview
          </Link>
        )}
        <Link
          href={root + model.primaryHref}
          className={
            model.step.status === "complete"
              ? "rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 dark:bg-[#059669] dark:text-white dark:hover:bg-[#047857]"
              : "rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          }
        >
          {model.primaryLabel}
        </Link>
      </div>
    </footer>
  );
}
