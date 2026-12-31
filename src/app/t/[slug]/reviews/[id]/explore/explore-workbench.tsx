"use client";

import Link from "next/link";
import { useState } from "react";
import type { ReviewDirection, ReviewDirectionExistingReview, ReviewExistingReview } from "@/db/schema";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Button, Card, EmptyState, cn } from "@/components/ui";
import {
  EXISTING_REVIEW_TYPE_LABELS,
  OVERLAP_DECISION_META,
} from "@/lib/extraction-templates";
import { DIRECTION_DIMENSION_META } from "@/lib/review-templates";
import { useWorkspace } from "../workspace";
import {
  createDirection,
  deleteDirection,
  linkStudyToDirection,
  saveDirectionExistingReviewAssessment,
  selectPrimaryDirection,
  setDirectionArchiveState,
  startReviewFromDirection,
  unlinkStudyFromDirection,
  updateDirection,
  updateDirectionMatrixConfig,
} from "./actions";

type DirectionStudyLink = {
  id: string;
  directionId: string;
  studyId: string;
  paperCode: string;
  title: string;
  pool: string;
  relevance: string | null;
  observation: string | null;
};

type StudyOption = { id: string; paperCode: string; title: string; pool: string };

export function DirectionsBoard({
  tenantSlug,
  reviewId,
  basePath,
  directions,
  directionLinks,
  studies,
  existingReviewCount,
  canContribute,
  isLocked,
}: {
  tenantSlug: string;
  reviewId: string;
  basePath: string;
  directions: ReviewDirection[];
  directionLinks: DirectionStudyLink[];
  studies: StudyOption[];
  existingReviewCount: number;
  canContribute: boolean;
  isLocked: boolean;
}) {
  const { prefs } = useWorkspace();
  const [view, setView] = useState<"cards" | "compare">("cards");
  const [showArchived, setShowArchived] = useState(false);

  const visibleDirections = showArchived ? directions : directions.filter((d) => d.status !== "archived");
  const archivedCount = directions.filter((d) => d.status === "archived").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setView("cards")}
            aria-pressed={view === "cards"}
            className={cn(
              "rounded-md border px-3 py-1.5 text-xs font-medium",
              view === "cards"
                ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                : "border-slate-200 bg-surface text-slate-700",
            )}
          >
            Cards
          </button>
          <button
            type="button"
            onClick={() => setView("compare")}
            aria-pressed={view === "compare"}
            className={cn(
              "rounded-md border px-3 py-1.5 text-xs font-medium",
              view === "compare"
                ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                : "border-slate-200 bg-surface text-slate-700",
            )}
          >
            Compare ({directions.filter((d) => d.status !== "archived").length})
          </button>
          {archivedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="rounded-md border border-slate-200 bg-surface px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
            >
              {showArchived ? "Hide archived" : `Show archived (${archivedCount})`}
            </button>
          )}
        </div>
        {prefs.mode === "Beginner" && (
          <p className="text-xs text-slate-500">
            Compare candidate directions qualitatively — no automated validity score is calculated.
          </p>
        )}
      </div>

      {canContribute && (
        <Card>
          <details>
            <summary className="cursor-pointer text-sm font-semibold text-indigo-700">+ New candidate direction</summary>
            <ActionForm action={createDirection} className="mt-3 grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <div>
                <label htmlFor="new-dir-title" className="block text-xs font-medium text-slate-700">
                  Direction title
                </label>
                <input
                  id="new-dir-title"
                  name="title"
                  required
                  placeholder="e.g. Event-camera VIO under low light"
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
                />
              </div>
              <div>
                <label htmlFor="new-dir-problem" className="block text-xs font-medium text-slate-700">
                  Problem statement
                </label>
                <input
                  id="new-dir-problem"
                  name="problemStatement"
                  placeholder="What question or trade-off does this direction investigate?"
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <SubmitButton className="px-3 py-1.5 text-xs">Add direction</SubmitButton>
              </div>
            </ActionForm>
          </details>
        </Card>
      )}

      {visibleDirections.length === 0 ? (
        <EmptyState>No candidate directions in this view. Add one above or show archived directions.</EmptyState>
      ) : view === "compare" ? (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[680px] divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Dimension</th>
                {visibleDirections.map((d) => (
                  <th key={d.id} className="min-w-44 px-3 py-2.5 font-semibold">
                    <div className="flex items-center gap-1.5">
                      <span>{d.title}</span>
                      {d.status === "primary" && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-800">Primary</span>
                      )}
                      {d.status === "archived" && (
                        <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600">Archived</span>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-surface">
              {DIRECTION_DIMENSION_META.map((dim) => (
                <tr key={dim.key}>
                  <td className="px-3 py-2.5 align-top font-medium text-slate-800">
                    {dim.label}
                    <div className="text-[11px] font-normal text-slate-500">{dim.prompt}</div>
                  </td>
                  {visibleDirections.map((d) => (
                    <td key={d.id} className="px-3 py-2.5 align-top text-slate-700">
                      {d.dimensions?.[dim.key] || <span className="italic text-slate-400">Not assessed</span>}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="px-3 py-2.5 font-medium text-slate-800">Linked papers</td>
                {visibleDirections.map((d) => (
                  <td key={d.id} className="px-3 py-2.5 text-slate-700">
                    {directionLinks.filter((l) => l.directionId === d.id).length} papers
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-3 py-2.5 font-medium text-slate-800">Shared existing reviews</td>
                {visibleDirections.map((d) => (
                  <td key={d.id} className="px-3 py-2.5 text-slate-700">
                    {existingReviewCount} in shared library
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </Card>
      ) : (
        <div className="space-y-4">
          {visibleDirections.map((dir) => {
            const links = directionLinks.filter((l) => l.directionId === dir.id);
            return (
              <Card
                key={dir.id}
                className={cn(
                  "space-y-4",
                  dir.status === "primary" && "border-emerald-200",
                  dir.status === "archived" && "opacity-85",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold text-slate-900">{dir.title}</h3>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                          dir.status === "primary" && "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 ring-inset",
                          dir.status === "exploring" && "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200 ring-inset",
                          dir.status === "archived" && "bg-slate-100 text-slate-600 ring-1 ring-slate-200 ring-inset",
                        )}
                      >
                        {dir.status === "primary" ? "Primary direction" : dir.status === "archived" ? "Archived" : "Exploring"}
                      </span>
                    </div>
                    {dir.problemStatement && <p className="mt-1 text-sm text-slate-600">{dir.problemStatement}</p>}
                    {dir.selectionRationale && (
                      <p className="mt-1 text-xs text-emerald-800">
                        <strong>Selection rationale:</strong> {dir.selectionRationale}
                      </p>
                    )}
                    <p className="mt-1 text-xs text-slate-500">
                      {links.length} linked paper{links.length === 1 ? "" : "s"} ·{" "}
                      <Link
                        href={`${basePath}/reviews/${reviewId}/studies?direction=${dir.id}`}
                        className="text-indigo-700 hover:underline"
                      >
                        Filter in inventory
                      </Link>
                    </p>
                  </div>

                  {canContribute && (
                    <div className="flex flex-wrap items-center gap-2">
                      {dir.status !== "primary" && (
                        <ActionForm action={setDirectionArchiveState}>
                          <input type="hidden" name="tenantSlug" value={tenantSlug} />
                          <input type="hidden" name="reviewId" value={reviewId} />
                          <input type="hidden" name="directionId" value={dir.id} />
                          <input type="hidden" name="action" value={dir.status === "archived" ? "reopen" : "archive"} />
                          <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                            {dir.status === "archived" ? "Reopen" : "Archive"}
                          </SubmitButton>
                        </ActionForm>
                      )}
                      {dir.status !== "primary" && (
                        <ActionForm action={deleteDirection}>
                          <input type="hidden" name="tenantSlug" value={tenantSlug} />
                          <input type="hidden" name="reviewId" value={reviewId} />
                          <input type="hidden" name="directionId" value={dir.id} />
                          <ConfirmButton
                            variant="ghost"
                            className="px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50"
                            aria-label={`Delete direction ${dir.title}`}
                            message={`Delete candidate direction "${dir.title}"? Linked studies remain in your inventory.`}
                          >
                            Delete
                          </ConfirmButton>
                        </ActionForm>
                      )}
                      {dir.status !== "primary" && (
                        <ActionForm action={startReviewFromDirection}>
                          <input type="hidden" name="tenantSlug" value={tenantSlug} />
                          <input type="hidden" name="reviewId" value={reviewId} />
                          <input type="hidden" name="directionId" value={dir.id} />
                          <ConfirmButton
                            variant="ghost"
                            className="px-2.5 py-1 text-xs text-indigo-700 hover:bg-indigo-50"
                            message={`Start a separate exploratory review from "${dir.title}"? Private reading notes and drafts are never copied.`}
                          >
                            Start separate review
                          </ConfirmButton>
                        </ActionForm>
                      )}
                    </div>
                  )}
                </div>

                {canContribute && (
                  <details className="rounded-md border border-slate-200 bg-slate-50/50 p-3 text-xs">
                    <summary className="cursor-pointer font-semibold text-slate-800">
                      Edit 6-dimension assessment
                    </summary>
                    <ActionForm action={updateDirection} className="mt-3 space-y-3">
                      <input type="hidden" name="tenantSlug" value={tenantSlug} />
                      <input type="hidden" name="reviewId" value={reviewId} />
                      <input type="hidden" name="directionId" value={dir.id} />
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor={`dir-title-${dir.id}`} className="block font-medium text-slate-700">
                            Title
                          </label>
                          <input
                            id={`dir-title-${dir.id}`}
                            name="title"
                            defaultValue={dir.title}
                            className="mt-1 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor={`dir-prob-${dir.id}`} className="block font-medium text-slate-700">
                            Problem statement
                          </label>
                          <input
                            id={`dir-prob-${dir.id}`}
                            name="problemStatement"
                            defaultValue={dir.problemStatement ?? ""}
                            className="mt-1 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        {DIRECTION_DIMENSION_META.map((dim) => (
                          <div key={dim.key}>
                            <label htmlFor={`dir-${dir.id}-${dim.key}`} className="block font-medium text-slate-700">
                              {dim.label} — <span className="font-normal text-slate-500">{dim.prompt}</span>
                            </label>
                            <textarea
                              id={`dir-${dir.id}-${dim.key}`}
                              name={dim.key}
                              rows={2}
                              defaultValue={dir.dimensions?.[dim.key] ?? ""}
                              placeholder={prefs.mode === "Beginner" ? dim.guidance : ""}
                              className="mt-1 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                      <SubmitButton variant="secondary" className="px-3 py-1 text-xs">
                        Save assessment
                      </SubmitButton>
                    </ActionForm>
                  </details>
                )}

                {/* Linked papers (unique study records, direction-specific observations) */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-700">Linked papers ({links.length})</h4>
                  {links.length > 0 && (
                    <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/40 text-xs">
                      {links.map((l) => (
                        <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0 flex-1">
                            <code className="mr-1.5 rounded bg-slate-200/70 px-1 py-0.5 font-semibold">{l.paperCode}</code>
                            <span className="font-medium text-slate-800">{l.title}</span>
                            <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{l.pool}</span>
                            {l.relevance && (
                              <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">
                                {l.relevance}
                              </span>
                            )}
                            {l.observation && <span className="ml-2 text-slate-500">— {l.observation}</span>}
                          </div>
                          {canContribute && (
                            <ActionForm action={unlinkStudyFromDirection}>
                              <input type="hidden" name="tenantSlug" value={tenantSlug} />
                              <input type="hidden" name="reviewId" value={reviewId} />
                              <input type="hidden" name="linkId" value={l.id} />
                              <Button type="submit" variant="ghost" className="px-2 py-0.5 text-xs text-rose-600">
                                Unlink
                              </Button>
                            </ActionForm>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {canContribute && studies.length > 0 && (
                    <ActionForm action={linkStudyToDirection} className="flex flex-wrap items-end gap-2 text-xs">
                      <input type="hidden" name="tenantSlug" value={tenantSlug} />
                      <input type="hidden" name="reviewId" value={reviewId} />
                      <input type="hidden" name="directionId" value={dir.id} />
                      <div className="min-w-44 flex-1">
                        <label htmlFor={`dir-study-${dir.id}`} className="block text-[11px] font-medium text-slate-600">
                          Link existing study (no duplicate created)
                        </label>
                        <select
                          id={`dir-study-${dir.id}`}
                          name="studyId"
                          required
                          defaultValue=""
                          className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                        >
                          <option value="" disabled>
                            Select paper…
                          </option>
                          {studies.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.paperCode} ({s.pool}) — {s.title.slice(0, 42)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <select
                        name="relevance"
                        aria-label="Direction relevance"
                        defaultValue=""
                        className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                      >
                        <option value="">Relevance…</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </select>
                      <input
                        name="observation"
                        placeholder="Direction observation"
                        className="min-w-40 flex-1 rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                      />
                      <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                        Link paper
                      </SubmitButton>
                    </ActionForm>
                  )}
                </div>

                {canContribute && dir.status !== "primary" && (
                  <details className="rounded-md border border-emerald-200 bg-emerald-50/40 p-3 text-xs">
                    <summary className="cursor-pointer font-semibold text-emerald-900">
                      Select as primary direction
                    </summary>
                    <ActionForm action={selectPrimaryDirection} className="mt-2 space-y-2">
                      <input type="hidden" name="tenantSlug" value={tenantSlug} />
                      <input type="hidden" name="reviewId" value={reviewId} />
                      <input type="hidden" name="directionId" value={dir.id} />
                      <label htmlFor={`sel-rat-${dir.id}`} className="block font-medium text-slate-700">
                        Rationale for selecting this direction (other exploring directions will be archived)
                      </label>
                      <textarea
                        id={`sel-rat-${dir.id}`}
                        name="selectionRationale"
                        required
                        rows={2}
                        placeholder="Explain why this direction is strongest based on evidence access, feasibility, and contribution."
                        className="block w-full rounded border border-slate-300 bg-surface p-2 text-xs"
                      />
                      {!isLocked && (
                        <label className="flex items-center gap-2 text-slate-700">
                          <input type="checkbox" name="syncTopic" value="1" className="size-3.5 accent-emerald-600" />
                          <span>Update review topic to this direction&apos;s problem statement (never auto-includes papers)</span>
                        </label>
                      )}
                      <SubmitButton className="px-3 py-1 text-xs">Confirm primary direction</SubmitButton>
                    </ActionForm>
                  </details>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DirectionReviewMatrix({
  tenantSlug,
  reviewId,
  basePath,
  direction,
  dimensions,
  sharedReviews,
  assessments,
  canContribute,
}: {
  tenantSlug: string;
  reviewId: string;
  basePath: string;
  direction: ReviewDirection;
  dimensions: string[];
  sharedReviews: ReviewExistingReview[];
  assessments: ReviewDirectionExistingReview[];
  canContribute: boolean;
}) {
  const byReviewId = new Map(assessments.map((a) => [a.existingReviewId, a]));

  return (
    <div className="space-y-4">
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[780px] divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="min-w-48 px-3 py-2.5 font-semibold">Shared Existing Review</th>
              {dimensions.map((d) => (
                <th key={d} className="min-w-28 px-3 py-2.5 font-semibold">
                  {d}
                </th>
              ))}
              <th className="min-w-36 px-3 py-2.5 font-semibold">Overlap ({direction.title})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-surface">
            {sharedReviews.length === 0 ? (
              <tr>
                <td colSpan={dimensions.length + 2} className="px-3 py-4 text-center text-slate-500">
                  No existing reviews in the shared library yet. Add them on the Landscape &amp; Gaps page.
                </td>
              </tr>
            ) : (
              sharedReviews.map((er) => {
                const dirRow = byReviewId.get(er.id);
                const overlapKey = dirRow?.overlapDecision ?? er.overlapDecision;
                const meta = OVERLAP_DECISION_META[overlapKey];
                return (
                  <tr key={er.id}>
                    <td className="px-3 py-2.5 align-top">
                      <div className="font-medium text-slate-900">{er.authorsYear}</div>
                      <div className="text-slate-600">{er.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                          {EXISTING_REVIEW_TYPE_LABELS[er.reviewType]}
                        </span>
                        {er.studyId && (
                          <Link
                            href={`${basePath}/reviews/${reviewId}/studies?study=${er.studyId}`}
                            className="text-[11px] font-medium text-indigo-700 hover:underline"
                          >
                            Open paper / PDF →
                          </Link>
                        )}
                      </div>
                    </td>
                    {dimensions.map((d) => (
                      <td key={d} className="px-3 py-2.5 align-top">
                        <span className="text-slate-700">{dirRow?.matrixCells?.[d] || "—"}</span>
                        {dirRow?.evidenceNotes?.[d] && (
                          <p className="mt-0.5 text-[10px] text-slate-500">{dirRow.evidenceNotes[d]}</p>
                        )}
                      </td>
                    ))}
                    <td className="px-3 py-2.5 align-top">
                      <div className="font-medium text-slate-800">{meta?.label ?? overlapKey}</div>
                      {dirRow?.contributionNote && (
                        <p className="mt-0.5 text-[10px] text-slate-500">{dirRow.contributionNote}</p>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
            <tr className="bg-indigo-50/70 font-medium text-indigo-950">
              <td className="px-3 py-2.5">Proposed: {direction.title}</td>
              {dimensions.map((d) => (
                <td key={d} className="px-3 py-2.5">
                  <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-900">
                    {direction.proposedDimensionCells?.[d] ?? "Undecided"}
                  </span>
                </td>
              ))}
              <td className="px-3 py-2.5 text-indigo-800">{direction.proposedCoverageNote || "To be defined"}</td>
            </tr>
          </tbody>
        </table>
      </Card>

      {canContribute && (
        <Card className="space-y-4">
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-slate-800">
              Configure comparison dimensions for “{direction.title}”
            </summary>
            <ActionForm action={updateDirectionMatrixConfig} className="mt-3 space-y-3 text-xs">
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="reviewId" value={reviewId} />
              <input type="hidden" name="directionId" value={direction.id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="dir-matrix-dims" className="block font-medium text-slate-700">
                    Dimensions (one per line)
                  </label>
                  <textarea
                    id="dir-matrix-dims"
                    name="dimensionsRaw"
                    rows={4}
                    defaultValue={dimensions.join("\n")}
                    className="mt-1 block w-full rounded border border-slate-300 bg-surface p-2 text-xs"
                  />
                </div>
                <div className="space-y-2">
                  <div>
                    <label htmlFor="dir-matrix-cov" className="block font-medium text-slate-700">
                      Proposed literature coverage
                    </label>
                    <input
                      id="dir-matrix-cov"
                      name="proposedCoverageNote"
                      defaultValue={direction.proposedCoverageNote ?? ""}
                      placeholder="e.g. 2019–2026"
                      className="mt-1 block w-full rounded border border-slate-300 bg-surface px-2.5 py-1 text-xs"
                    />
                  </div>
                  {dimensions.map((d) => (
                    <div key={d} className="flex items-center gap-2">
                      <span className="w-36 truncate text-[11px] text-slate-600">{d}</span>
                      <input
                        name={`proposed__${d}`}
                        defaultValue={direction.proposedDimensionCells?.[d] ?? "Undecided"}
                        className="flex-1 rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>
              <SubmitButton variant="secondary" className="px-3 py-1 text-xs">
                Save direction columns
              </SubmitButton>
            </ActionForm>
          </details>

          {sharedReviews.length > 0 && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <h4 className="text-xs font-semibold text-slate-800">Assess a shared review for this direction</h4>
              {sharedReviews.map((er) => {
                const dirRow = byReviewId.get(er.id);
                return (
                  <details key={er.id} className="rounded border border-slate-200 p-2.5 text-xs">
                    <summary className="cursor-pointer font-medium text-slate-800">
                      {er.authorsYear} — {er.title}
                    </summary>
                    <ActionForm action={saveDirectionExistingReviewAssessment} className="mt-2 space-y-2">
                      <input type="hidden" name="tenantSlug" value={tenantSlug} />
                      <input type="hidden" name="reviewId" value={reviewId} />
                      <input type="hidden" name="directionId" value={direction.id} />
                      <input type="hidden" name="existingReviewId" value={er.id} />
                      <div className="grid gap-2 sm:grid-cols-2">
                        {dimensions.map((d, idx) => (
                          <div key={d} className="space-y-1">
                            <label className="block text-[11px] font-medium text-slate-600">{d}</label>
                            <input
                              name={`cell__${idx}`}
                              defaultValue={dirRow?.matrixCells?.[d] ?? ""}
                              placeholder="Yes / Limited / No / Unverified"
                              className="block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                            />
                            <input
                              name={`note__${idx}`}
                              defaultValue={dirRow?.evidenceNotes?.[d] ?? ""}
                              placeholder="Supporting evidence / page note"
                              className="block w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px]"
                            />
                          </div>
                        ))}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">Overlap classification</label>
                          <select
                            name="overlapDecision"
                            defaultValue={dirRow?.overlapDecision ?? "not_assessed"}
                            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                          >
                            {Object.entries(OVERLAP_DECISION_META).map(([val, meta]) => (
                              <option key={val} value={val}>
                                {meta.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">Contribution beyond this review</label>
                          <input
                            name="contributionNote"
                            defaultValue={dirRow?.contributionNote ?? ""}
                            placeholder="How does this direction add value?"
                            className="mt-0.5 block w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                          />
                        </div>
                      </div>
                      <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs">
                        Save comparison
                      </SubmitButton>
                    </ActionForm>
                  </details>
                );
              })}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
