import { DraftForm } from "../draft";
import { eq, and } from "drizzle-orm";
import { db } from "@/db";
import {
  literatureReviews,
  QUALITY_JUDGMENTS,
  reviewQualityCriteria,
  reviewObservations,
  reviewOutcomes,
  reviewExtractionFields,
  reviewExtractionValues,
  reviewFindings,
  reviewFindingSources,
  reviewAnswers,
  reviewQuestions,
  reviewStudies,
} from "@/db/schema";
import { formatExtractionCell } from "@/lib/extraction-templates";
import {
  evaluateExtractionEvidenceEligibility,
  isDualObservationPairReconciled,
  isOrphanedMeasurementCitation,
  isOutcomeEligibleForFinalEvidence,
} from "@/lib/extraction-verification";
import { Card, Button } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { saveEvidence } from "./evidence-actions";
import { RqAnswerForm, type ConclusionStatus } from "./rq-answer-form";

const CONCLUSION_STATUS_LABELS: Record<ConclusionStatus, string> = {
  answered_with_evidence: "Answered with evidence",
  insufficient_evidence: "Insufficient evidence",
  no_eligible_studies: "No eligible studies",
};
import {
  AddFindingForm,
  FindingCard,
  ImpactReviewQueue,
  type ExtractionValueOption,
  type FindingDisplay,
  type FlaggedAnswerDisplay,
  type OutcomeOption,
} from "./findings-workbench";
import { rubrics, summarizeNumbers } from "./methods";
const input = "w-full rounded border border-slate-300 bg-surface px-2 py-1.5";
type Scope = { tenantSlug: string; reviewId: string; canContribute: boolean };
function ids(s: Scope, op: string, studyId = "") {
  return (
    <>
      <input type="hidden" name="tenantSlug" value={s.tenantSlug} />
      <input type="hidden" name="reviewId" value={s.reviewId} />
      <input type="hidden" name="studyId" value={studyId} />
      <input type="hidden" name="op" value={op} />
    </>
  );
}
export async function Measurements(
  s: Scope & {
    studyId: string;
    userId: string;
    showIndependentPanel?: boolean;
    supersededFieldLabels?: string[];
  },
) {
  const { studyId, reviewId } = s;
  const [rows, observations, criteria, fields] = await Promise.all([
    db
      .select()
      .from(reviewOutcomes)
      .where(and(eq(reviewOutcomes.reviewId, reviewId), eq(reviewOutcomes.studyId, studyId))),
    db
      .select()
      .from(reviewObservations)
      .where(and(eq(reviewObservations.reviewId, reviewId), eq(reviewObservations.studyId, studyId))),
    db.select().from(reviewQualityCriteria).where(eq(reviewQualityCriteria.reviewId, reviewId)),
    db.select().from(reviewExtractionFields).where(eq(reviewExtractionFields.reviewId, reviewId)),
  ]);
  const form = (row?: (typeof rows)[number]) => (
    <DraftForm name={`outcome:${studyId}:${row?.id ?? "new"}`} action={saveEvidence} className="grid gap-3 sm:grid-cols-2">
      {ids(s, "outcome", studyId)}
      <input type="hidden" name="id" value={row?.id ?? ""} />
      <input type="hidden" name="revision" value={row?.revision ?? 0} />
      {(
        [
          ["metric", "Outcome or metric"],
          ["value", "Measurement"],
          ["unit", "Measurement unit"],
          ["conditionNote", "Dataset / hardware / time point"],
          ["page", "Source page"],
          ["quote", "Verbatim excerpt"],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          {label}
          <input
            className={input}
            required={key === "metric" || key === "value"}
            name={key}
            defaultValue={
              row?.[key] ??
              (key === "metric" && rows.length === 0 && s.supersededFieldLabels?.length === 1
                ? s.supersededFieldLabels[0]
                : undefined)
            }
          />
        </label>
      ))}
      <Button type="submit">{row ? "Update measurement" : "Add measurement"}</Button>
    </DraftForm>
  );
  return (
    <div id="repeated-outcomes">
    <Card className="space-y-3 text-sm">
      <details>
        <summary className="cursor-pointer font-semibold">Repeated outcomes and excerpts ({rows.length})</summary>
        {rows.length === 0 && s.supersededFieldLabels && s.supersededFieldLabels.length > 0 && (
          <p className="my-2 rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
            No active replacement measurements remain. Prior single-cell value(s) for{" "}
            <strong>{s.supersededFieldLabels.join(", ")}</strong> are preserved as read-only superseded history — record
            replacement measurement(s) below to restore them for synthesis and exports.
          </p>
        )}
        {rows.map((row) => (
          <details className="my-3 border-b pb-2" key={row.id}>
            <summary>
              {row.metric} · {row.value} {row.unit} · {row.conditionNote}
            </summary>
            <p>
              {row.quote} {row.page && "p. " + row.page}
            </p>
            {s.canContribute && (
              <>
                {form(row)}
                <ActionForm action={saveEvidence}>
                  {ids(s, "remove", studyId)}
                  <input type="hidden" name="id" value={row.id} />
                  <input type="hidden" name="revision" value={row.revision} />
                  <ConfirmButton variant="danger" message="Remove this one measurement and its source excerpt?">
                    Remove measurement
                  </ConfirmButton>
                </ActionForm>
              </>
            )}
          </details>
        ))}
        {s.canContribute && form()}
      </details>
      {s.canContribute && (s.showIndependentPanel ?? true) && (
        <details>
          <summary className="cursor-pointer font-semibold">Independent extraction and appraisal</summary>
          <p className="py-2">
            Submit once per item. The pair is shown after both reviewers respond. Discuss differences, then record the agreed
            result in the shared extraction or quality form.
          </p>
          {(["quality", "extraction"] as const).map((op) => {
            const items =
              op === "quality" ? criteria.map((c) => ({ id: c.id, label: c.code + " · " + c.question })) : fields;
            const available = items.filter((i) => {
              const obs = observations.filter((o) => (o.fieldId ?? o.criterionId) === i.id);
              return obs.length < 2 && !obs.some((o) => o.reviewerId === s.userId);
            });
            return (
              <section className="my-3 space-y-2" key={op}>
                <h4 className="font-semibold">Independent {op}</h4>
                {!items.length && (
                  <p>Add {op === "quality" ? "quality criteria in Synthesis" : "fields on Sheet 2"} to start.</p>
                )}
                {available.length > 0 && (
                  <DraftForm name={`observation:${studyId}:${op}`} action={saveEvidence} className="grid gap-2 sm:grid-cols-2">
                    {ids(s, op, studyId)}
                    <select className={input} name="item" aria-label={"Independent " + op + " item"}>
                      {available.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.label}
                        </option>
                      ))}
                    </select>
                    {op === "quality" ? (
                      <select className={input} name="value" required aria-label="Independent judgment">
                        <option value="">Choose judgment</option>
                        {QUALITY_JUDGMENTS.map((q) => (
                          <option key={q}>{q}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        className={input}
                        name="value"
                        required
                        placeholder="Observation, NR or NA"
                        aria-label="Independent value"
                      />
                    )}
                    <input
                      className={input}
                      name="note"
                      placeholder="Source, unit or justification"
                      aria-label={op + " evidence"}
                    />
                    <ConfirmButton message="Submit this independent response? It cannot be edited after submission.">
                      Submit independent {op}
                    </ConfirmButton>
                  </DraftForm>
                )}
                {items.map((i) => {
                  const pair = observations.filter((o) => (o.fieldId ?? o.criterionId) === i.id);
                  if (!pair.length) return null;
                  const mine = pair.find((o) => o.reviewerId === s.userId);
                  if (pair.length < 2 || !mine)
                    return (
                      <p key={i.id}>
                        {i.label} ·{" "}
                        {mine
                          ? "Waiting for a second reviewer"
                          : pair.length === 2
                            ? "Pair complete"
                            : "Awaiting your response"}
                      </p>
                    );
                  return (
                    <div key={i.id} className="grid gap-2 rounded bg-slate-50 p-2 sm:grid-cols-2">
                      <strong className="sm:col-span-2">
                        {i.label} · {pair[0].value === pair[1].value ? "Agreement" : "Discrepancy"}
                      </strong>
                      {pair.map((o) => (
                        <p key={o.id}>
                          {o === mine ? "You" : "Peer"} · {o.value} {o.note}
                        </p>
                      ))}
                    </div>
                  );
                })}
              </section>
            );
          })}
          <a className="underline" href={`/t/${s.tenantSlug}/reviews/${s.reviewId}/synthesis?scope=all#quality-${studyId}`}>
            Open consensus appraisal
          </a>
        </details>
      )}
    </Card>
    </div>
  );
}
export function RubricPicker(s: Scope) {
  return s.canContribute ? (
    <ActionForm action={saveEvidence} className="flex flex-wrap items-center gap-2 text-sm">
      {ids(s, "rubric")}
      <label>
        Appraisal domains{" "}
        <select name="rubric" className={input}>
          {Object.keys(rubrics).map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      <Button type="submit">Add rubric domains</Button>
      <p className="text-xs">Adapted prompts for planning. Use the original instruments for formal scoring.</p>
    </ActionForm>
  ) : null;
}
export async function Answers(s: Scope) {
  const [[rev], questions, answers, studies, findings, findingSources, extFields, extValues, observations, outcomes] = await Promise.all([
    db
      .select({ extractionVerificationMode: literatureReviews.extractionVerificationMode })
      .from(literatureReviews)
      .where(eq(literatureReviews.id, s.reviewId)),
    db.select().from(reviewQuestions).where(eq(reviewQuestions.reviewId, s.reviewId)),
    db.select().from(reviewAnswers).where(eq(reviewAnswers.reviewId, s.reviewId)),
    db
      .select()
      .from(reviewStudies)
      .where(
        and(
          eq(reviewStudies.reviewId, s.reviewId),
          eq(reviewStudies.pool, "formal"),
          eq(reviewStudies.finalDecision, "included"),
        ),
      ),
    db.select().from(reviewFindings).where(eq(reviewFindings.reviewId, s.reviewId)),
    db.select().from(reviewFindingSources).where(eq(reviewFindingSources.reviewId, s.reviewId)),
    db.select().from(reviewExtractionFields).where(eq(reviewExtractionFields.reviewId, s.reviewId)),
    db.select().from(reviewExtractionValues).where(eq(reviewExtractionValues.reviewId, s.reviewId)),
    db.select().from(reviewObservations).where(eq(reviewObservations.reviewId, s.reviewId)),
    db.select().from(reviewOutcomes).where(eq(reviewOutcomes.reviewId, s.reviewId)),
  ]);

  const verificationMode = rev?.extractionVerificationMode ?? "single";
  const studyById = new Map(studies.map((st) => [st.id, st]));
  const codeByStudyId = new Map(studies.map((st) => [st.id, st.paperCode]));
  const fieldById = new Map(extFields.map((f) => [f.id, f]));
  const evById = new Map(extValues.map((ev) => [ev.id, ev]));
  const outcomeById = new Map(outcomes.map((o) => [o.id, o]));
  const obsById = new Map(observations.map((o) => [o.id, o]));
  const qCodeById = new Map(questions.map((q) => [q.id, q.code]));

  const obsByStudyField = new Map<string, (typeof observations)[number][]>();
  for (const o of observations) {
    if (!o.fieldId) continue;
    const key = `${o.studyId}:${o.fieldId}`;
    const list = obsByStudyField.get(key) ?? [];
    list.push(o);
    obsByStudyField.set(key, list);
  }
  const hasReconciledDualPair = (studyId: string, fieldId: string) =>
    isDualObservationPairReconciled(obsByStudyField.get(`${studyId}:${fieldId}`) ?? []);

  const extractionOptions: ExtractionValueOption[] = extValues
    .filter((ev) => {
      const st = studyById.get(ev.studyId);
      if (!st || !fieldById.has(ev.fieldId)) return false;
      return evaluateExtractionEvidenceEligibility(
        verificationMode,
        st,
        ev,
        { hasReconciledPair: hasReconciledDualPair(ev.studyId, ev.fieldId) },
      ).eligible;
    })
    .map((ev) => ({
      id: ev.id,
      studyId: ev.studyId,
      paperCode: codeByStudyId.get(ev.studyId)!,
      fieldLabel: fieldById.get(ev.fieldId)!.label,
      revision: ev.revision,
      summary:
        formatExtractionCell(ev) ||
        (ev.status === "nr" ? "NR (Not reported)" : ev.status === "na" ? "NA (Not applicable)" : "Empty"),
    }));

  const outcomeOptions: OutcomeOption[] = outcomes
    .filter((out) => {
      const st = studyById.get(out.studyId);
      if (!st) return false;
      const srcObs = out.sourceObservationId ? obsById.get(out.sourceObservationId) : null;
      return isOutcomeEligibleForFinalEvidence(st, out, srcObs).eligible;
    })
    .map((out) => ({
      id: out.id,
      studyId: out.studyId,
      paperCode: codeByStudyId.get(out.studyId)!,
      metric: out.metric,
      value: out.value,
      unit: out.unit,
      conditionNote: out.conditionNote,
      revision: out.revision,
    }));

  const findingDisplays: FindingDisplay[] = findings.map((f) => ({
    id: f.id,
    questionId: f.questionId,
    questionCode: qCodeById.get(f.questionId) ?? "RQ",
    title: f.title,
    statement: f.statement,
    conditionsNote: f.conditionsNote,
    qualityConcernsNote: f.qualityConcernsNote,
    confidenceLevel: f.confidenceLevel,
    confidenceRationale: f.confidenceRationale,
    impactStatus: f.impactStatus,
    impactReason: f.impactReason,
    impactReviewNote: f.impactReviewNote,
    revision: f.revision,
    sources: findingSources
      .filter((src) => src.findingId === f.id)
      .map((src) => {
        const st = studyById.get(src.studyId);
        const ev = src.extractionValueId ? evById.get(src.extractionValueId) : undefined;
        const out = src.outcomeId ? outcomeById.get(src.outcomeId) : undefined;
        const field = ev ? fieldById.get(ev.fieldId) : undefined;
        let obsoleteReason: string | null = null;
        if (isOrphanedMeasurementCitation(src)) {
          obsoleteReason = "Deleted measurement — unlink and replace citation";
        } else if (src.extractionValueId) {
          if (!ev) obsoleteReason = "Removed extraction value — unlink";
          else if (ev.supersededAt) obsoleteReason = "Superseded — unlink and cite replacement outcome(s)";
          else if (st) {
            const elig = evaluateExtractionEvidenceEligibility(verificationMode, st, ev, {
              hasReconciledPair: hasReconciledDualPair(ev.studyId, ev.fieldId),
            });
            if (!elig.eligible) obsoleteReason = elig.reason ?? "Ineligible extraction value";
          }
        } else if (src.outcomeId) {
          if (!out) obsoleteReason = "Removed measurement — unlink";
          else if (st) {
            const srcObs = out.sourceObservationId ? obsById.get(out.sourceObservationId) : null;
            const elig = isOutcomeEligibleForFinalEvidence(st, out, srcObs);
            if (!elig.eligible) obsoleteReason = elig.reason ?? "Ineligible measurement";
          }
        }
        return {
          id: src.id,
          studyId: src.studyId,
          paperCode: codeByStudyId.get(src.studyId) ?? "Removed study",
          extractionValueId: src.extractionValueId,
          outcomeId: src.outcomeId,
          fieldLabel: field?.label ?? out?.metric ?? null,
          citedRevision: src.citedRevision,
          citedValueSnapshot: src.citedValueSnapshot,
          currentRevision: ev?.revision ?? out?.revision ?? null,
          currentValueSnapshot: ev
            ? formatExtractionCell(ev) ||
              (ev.status === "nr" ? "NR (Not reported)" : ev.status === "na" ? "NA (Not applicable)" : "Empty")
            : out
              ? `${out.value}${out.unit ? ` ${out.unit}` : ""}${out.conditionNote ? ` [${out.conditionNote}]` : ""}`
              : null,
          obsoleteReason,
          stance: src.stance,
          sourceLocation: src.sourceLocation,
          note: src.note,
        };
      }),
  }));

  const flaggedFindings = findingDisplays.filter((f) => f.impactStatus === "needs_review");
  const flaggedAnswers: FlaggedAnswerDisplay[] = answers
    .filter((a) => a.impactStatus === "needs_review")
    .map((a) => ({
      questionId: a.questionId,
      questionCode: qCodeById.get(a.questionId) ?? "RQ",
      answer: a.answer,
      impactReason: a.impactReason,
    }));

  return (
    <div className="space-y-4">
      <ImpactReviewQueue
        tenantSlug={s.tenantSlug}
        reviewId={s.reviewId}
        flaggedFindings={flaggedFindings}
        flaggedAnswers={flaggedAnswers}
        canContribute={s.canContribute}
      />
      <Card className="space-y-4 text-sm">
        <h3 className="font-semibold">Answers and certainty of evidence</h3>
        {!questions.length && <p>Add research questions to your protocol first.</p>}
        {questions.map((q) => {
          const a = answers.find((a) => a.questionId === q.id);
          const eligible = studies.filter((st) => st.rqIds.includes(q.id));
          const rqFindings = findingDisplays.filter((f) => f.questionId === q.id);
          const studyOpts = (eligible.length > 0 ? eligible : studies).map((st) => ({
            id: st.id,
            paperCode: st.paperCode,
          }));
          return (
            <section key={q.id} className="space-y-3 border-t pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-semibold text-slate-900">
                  {q.code} · {q.question}
                </h4>
                <span className="text-xs text-slate-500">
                  {rqFindings.length} finding{rqFindings.length === 1 ? "" : "s"}
                </span>
              </div>
              {rqFindings.length > 0 && (
                <div className="space-y-2">
                  {rqFindings.map((f) => (
                    <FindingCard
                      key={f.id}
                      tenantSlug={s.tenantSlug}
                      reviewId={s.reviewId}
                      finding={f}
                      extractionOptions={extractionOptions}
                      outcomeOptions={outcomeOptions}
                      studies={studyOpts}
                      canContribute={s.canContribute}
                    />
                  ))}
                </div>
              )}
              {s.canContribute && (
                <AddFindingForm
                  tenantSlug={s.tenantSlug}
                  reviewId={s.reviewId}
                  questionId={q.id}
                  questionCode={q.code}
                  extractionOptions={extractionOptions}
                  outcomeOptions={outcomeOptions}
                  studies={studyOpts}
                />
              )}
              {a && (
                <div className="rounded bg-slate-50 p-2.5 text-sm">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={
                        a.conclusionStatus === "answered_with_evidence"
                          ? "rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800"
                          : "rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-900"
                      }
                    >
                      {CONCLUSION_STATUS_LABELS[a.conclusionStatus]}
                    </span>
                    {a.certainty && <span className="font-medium text-slate-700">{a.certainty}</span>}
                    {a.impactStatus === "needs_review" && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        Needs impact review
                      </span>
                    )}
                  </div>
                  <p>
                    {a.answer}
                    {a.studyIds.length > 0 && (
                      <>
                        {" "}
                        [
                        {a.studyIds
                          .map((id) => eligible.find((st) => st.id === id)?.paperCode ?? "Check removed evidence")
                          .join(", ")}
                        ]
                      </>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">{a.rationale}</p>
                  {a.impactStatus === "needs_review" && a.impactReason && (
                    <p className="mt-1 text-xs font-medium text-amber-900">Reason: {a.impactReason}</p>
                  )}
                </div>
              )}
              {s.canContribute && (
                <RqAnswerForm
                  key={`${q.id}-${a?.revision ?? 0}-${eligible.length}`}
                  tenantSlug={s.tenantSlug}
                  reviewId={s.reviewId}
                  questionId={q.id}
                  questionCode={q.code}
                  eligibleStudies={eligible.map((st) => ({ id: st.id, paperCode: st.paperCode }))}
                  initial={
                    a
                      ? {
                          revision: a.revision,
                          conclusionStatus: a.conclusionStatus,
                          answer: a.answer,
                          certainty: a.certainty,
                          rationale: a.rationale,
                          studyIds: a.studyIds,
                        }
                      : undefined
                  }
                />
              )}
            </section>
          );
        })}
      </Card>
    </div>
  );
}
export function Statistics({ rows }: { rows: { metric: string; value: string; unit: string; conditionNote: string }[] }) {
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    if (
      !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(row.value.trim()) ||
      !Number.isFinite(Number(row.value)) ||
      !row.unit.trim() ||
      !row.conditionNote.trim()
    )
      continue;
    const key = JSON.stringify([row.metric, row.unit, row.conditionNote]);
    const list = groups.get(key) ?? [];
    list.push(Number(row.value));
    groups.set(key, list);
  }
  return (
    <Card className="space-y-2 text-sm">
      <h3 className="font-semibold">Comparable measurements</h3>
      <p>
        Descriptive statistics by exact metric, unit and condition. Counts are observations, including repeats. Missing
        units, missing conditions and nonnumeric values are omitted.
      </p>
      {Array.from(groups, ([key, values]) => (
        <p key={key}>
          <strong>{JSON.parse(key).join(" · ")}</strong> {summarizeNumbers(values)}
        </p>
      ))}
    </Card>
  );
}
