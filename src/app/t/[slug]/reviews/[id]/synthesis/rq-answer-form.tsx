"use client";

import { useState } from "react";
import { DraftForm } from "../draft";
import { Button } from "@/components/ui";
import { saveEvidence } from "./evidence-actions";

const input = "w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-sm text-slate-900";

export type ConclusionStatus = "answered_with_evidence" | "insufficient_evidence" | "no_eligible_studies";

export const CONCLUSION_STATUS_LABELS: Record<ConclusionStatus, string> = {
  answered_with_evidence: "Answered with evidence",
  insufficient_evidence: "Insufficient evidence",
  no_eligible_studies: "No eligible studies",
};

export function RqAnswerForm({
  tenantSlug,
  reviewId,
  questionId,
  questionCode,
  eligibleStudies,
  initial,
}: {
  tenantSlug: string;
  reviewId: string;
  questionId: string;
  questionCode: string;
  eligibleStudies: { id: string; paperCode: string }[];
  initial?: {
    revision: number;
    conclusionStatus: ConclusionStatus;
    answer: string;
    certainty: string;
    rationale: string;
    studyIds: string[];
  };
}) {
  const defaultStatus: ConclusionStatus =
    initial?.conclusionStatus ?? (eligibleStudies.length > 0 ? "answered_with_evidence" : "no_eligible_studies");
  const [status, setStatus] = useState<ConclusionStatus>(defaultStatus);
  const needsEvidence = status === "answered_with_evidence";
  const allowStudies = status !== "no_eligible_studies" && eligibleStudies.length > 0;

  return (
    <DraftForm name={`answer:${questionId}`} action={saveEvidence} className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50/40 p-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="reviewId" value={reviewId} />
      <input type="hidden" name="studyId" value="" />
      <input type="hidden" name="op" value="answer" />
      <input type="hidden" name="questionId" value={questionId} />
      <input type="hidden" name="revision" value={initial?.revision ?? 0} />

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-xs font-medium text-slate-700">
          Conclusion status ({questionCode})
          <select
            name="conclusionStatus"
            aria-label={`Conclusion status ${questionCode}`}
            className={`${input} mt-1`}
            value={status}
            onChange={(e) => setStatus(e.target.value as ConclusionStatus)}
          >
            <option value="answered_with_evidence" disabled={eligibleStudies.length === 0}>
              Answered with evidence{eligibleStudies.length === 0 ? " (map included studies first)" : ""}
            </option>
            <option value="insufficient_evidence">Insufficient evidence</option>
            <option value="no_eligible_studies">No eligible studies</option>
          </select>
        </label>

        {needsEvidence ? (
          <label className="block text-xs font-medium text-slate-700">
            Certainty of evidence (GRADE / CERQual)
            <select
              aria-label="Certainty"
              name="certainty"
              className={`${input} mt-1`}
              required
              defaultValue={initial?.certainty ?? ""}
            >
              <option value="">Select certainty</option>
              {["GRADE", "CERQual"].flatMap((m) =>
                ["High", "Moderate", "Low", "Very low"].map((l) => (
                  <option key={m + l} value={`${m} · ${l}`}>
                    {m} · {l}
                  </option>
                )),
              )}
            </select>
          </label>
        ) : (
          <div className="flex items-end pb-1.5 text-xs text-slate-500">
            Certainty rating omitted — kept separate from evidence sufficiency.
          </div>
        )}
      </div>

      {allowStudies ? (
        <div className="flex flex-wrap gap-3 text-xs text-slate-700">
          {eligibleStudies.map((st) => (
            <label className="inline-flex items-center gap-1" key={st.id}>
              <input
                type="checkbox"
                value={st.id}
                name="studyIds"
                defaultChecked={initial?.studyIds.includes(st.id)}
                className="accent-indigo-600"
              />
              {st.paperCode}
            </label>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          {status === "no_eligible_studies"
            ? "Documenting zero eligible studies — if matching studies are later included, this RQ will automatically reopen for review."
            : "No included studies are mapped to this RQ yet. You can record insufficient evidence or no eligible studies with rationale."}
        </p>
      )}

      <label className="block text-xs font-medium text-slate-700">
        Synthesis / conclusion summary
        <textarea
          aria-label={`Answer ${questionCode}`}
          className={`${input} mt-1`}
          name="answer"
          rows={2}
          defaultValue={initial?.answer ?? ""}
          placeholder={
            status === "no_eligible_studies"
              ? "No formally included studies met the eligibility criteria to address this question."
              : status === "insufficient_evidence"
                ? "Available evidence is too limited or inconsistent to draw a reliable conclusion."
                : "Concise answer grounded in the selected included studies."
          }
          required
        />
      </label>

      <label className="block text-xs font-medium text-slate-700">
        {needsEvidence ? "Certainty rationale & limitations" : "Evidence-sufficiency rationale"}
        <textarea
          aria-label={`Rationale ${questionCode}`}
          className={`${input} mt-1`}
          name="rationale"
          rows={2}
          placeholder={
            needsEvidence
              ? "Reasons for certainty and limitations"
              : "Explain why evidence is insufficient or why no eligible studies were identified"
          }
          defaultValue={initial?.rationale ?? ""}
          required
        />
      </label>

      <Button type="submit" variant="secondary">
        Save answer
      </Button>
    </DraftForm>
  );
}
