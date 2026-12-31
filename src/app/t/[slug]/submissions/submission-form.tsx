// The submission details form, used for "New submission" and for "Edit details".
"use client";

import { useActionState, useState } from "react";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { useResultToast } from "@/components/toast";
import { toDateInput } from "@/lib/dates";
import { createSubmission, updateSubmission } from "./actions";

type Option = { id: string; name: string };
export type GroupChoice = { id: string; name: string; members: Option[]; projects: Option[] };

type Props = {
  tenantSlug: string;
  groups: GroupChoice[];
  venues: Option[];
  areas: string[];
  currentUserId: string;
  submission?: {
    id: string;
    title: string;
    abstract: string | null;
    projectId: string | null;
    venueId: string | null;
    researchArea: string | null;
    status: string;
    doi: string | null;
    submittedAt: Date | null;
    coAuthorIds: string[];
  };
};

export function SubmissionForm({ tenantSlug, groups, venues, areas, currentUserId, submission }: Props) {
  const [state, formAction, pending] = useActionState(submission ? updateSubmission : createSubmission, undefined);
  useResultToast(state, { inlineErrors: true });
  const areaOptions = [...new Set([...areas, ...(submission?.researchArea ? [submission.researchArea] : [])])];
  const v = state?.values;
  const [groupId, setGroupId] = useState(submission || groups.length === 1 ? groups[0]?.id ?? "" : "");
  const group = groups.find((g) => g.id === groupId);
  const initialCoAuthors = (submission?.coAuthorIds ?? []).filter((id) => id !== currentUserId);
  const [selectedOrder, setSelectedOrder] = useState<string[]>(initialCoAuthors);
  const availableMembers = (group?.members ?? []).filter((m) => m.id !== currentUserId);
  const validSelected = selectedOrder.filter((id) => availableMembers.some((m) => m.id === id));
  const toggleCoAuthor = (id: string, checked: boolean) => {
    setSelectedOrder((prev) => (checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));
  };
  const moveCoAuthor = (id: string, direction: -1 | 1) => {
    setSelectedOrder((prev) => {
      const idx = prev.indexOf(id);
      const nextIdx = idx + direction;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
      return copy;
    });
  };
  const canEditSubmittedAt =
    !!submission &&
    (submission.submittedAt !== null ||
      submission.status === "submitted" ||
      submission.status === "under_review" ||
      submission.status === "revision" ||
      submission.status === "accepted" ||
      submission.status === "published");

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <FormMessage error={state?.message} />
      {submission ? (
        <input type="hidden" name="submissionId" value={submission.id} />
      ) : (
        <SelectField
          label="Group"
          name="groupId"
          required
          placeholder="Choose a group"
          options={groups.map((g) => ({ value: g.id, label: g.name }))}
          value={groupId}
          onChange={(e) => {
            setGroupId(e.target.value);
            setSelectedOrder([]);
          }}
          errors={state?.errors?.groupId}
        />
      )}
      <Field label="Title" name="title" required defaultValue={v?.title ?? submission?.title} errors={state?.errors?.title} />
      <TextAreaField
        label="Abstract"
        name="abstract"
        rows={4}
        defaultValue={v?.abstract ?? submission?.abstract ?? ""}
        errors={state?.errors?.abstract}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Project"
          name="projectId"
          placeholder="No project"
          options={(group?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))}
          key={`project-${groupId}`}
          defaultValue={v?.projectId ?? submission?.projectId ?? ""}
          errors={state?.errors?.projectId}
        />
        <SelectField
          label="Venue"
          name="venueId"
          placeholder="Not chosen yet"
          options={venues.map((x) => ({ value: x.id, label: x.name }))}
          defaultValue={v?.venueId ?? submission?.venueId ?? ""}
          errors={state?.errors?.venueId}
          hint={submission ? "Changing the venue clears the supervisor's approval." : undefined}
        />
      </div>
      {areaOptions.length > 0 && (
        <SelectField
          label="Research area (optional)"
          name="researchArea"
          placeholder="None"
          options={areaOptions.map((a) => ({ value: a, label: a }))}
          defaultValue={v?.researchArea ?? submission?.researchArea ?? ""}
          errors={state?.errors?.researchArea}
        />
      )}
      {submission?.status === "published" && (
        <Field
          label="Published DOI"
          name="doi"
          placeholder="10.1109/ACCESS.2027.123456"
          defaultValue={v?.doi ?? submission.doi ?? ""}
          errors={state?.errors?.doi}
        />
      )}
      {canEditSubmittedAt && (
        <Field
          label="Submitted date"
          name="submittedAt"
          type="date"
          defaultValue={v?.submittedAt ?? toDateInput(submission?.submittedAt ?? null)}
          errors={state?.errors?.submittedAt}
        />
      )}
      <fieldset>
        <legend className="block text-sm font-medium text-slate-700">Co-authors</legend>
        <p className="mt-1 text-xs text-slate-500">
          {submission ? "The corresponding author stays first." : "You are author #1 and the corresponding author."}
        </p>
        {!group ? (
          <p className="mt-2 text-sm text-slate-500">Choose a group to see its members.</p>
        ) : (
          <>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {availableMembers.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={validSelected.includes(m.id)}
                    onChange={(e) => toggleCoAuthor(m.id, e.target.checked)}
                    className="size-4 rounded border-slate-300"
                  />
                  {m.name}
                </label>
              ))}
            </div>
            {validSelected.map((id) => (
              <input key={id} type="hidden" name="coAuthorIds" value={id} />
            ))}
            {validSelected.length > 1 && (
              <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-2">
                <p className="mb-1.5 text-xs font-medium text-slate-600">Co-author order</p>
                <ol className="space-y-1">
                  {validSelected.map((id, i) => {
                    const member = availableMembers.find((m) => m.id === id);
                    if (!member) return null;
                    return (
                      <li key={id} className="flex items-center justify-between gap-2 text-xs text-slate-700">
                        <span>
                          #{i + 2} {member.name}
                        </span>
                        <span className="flex gap-1">
                          <button
                            type="button"
                            aria-label={`Move ${member.name} earlier`}
                            disabled={i === 0}
                            onClick={() => moveCoAuthor(id, -1)}
                            className="rounded border border-slate-300 bg-surface px-1.5 py-0.5 text-[11px] hover:bg-slate-100 disabled:opacity-40"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={`Move ${member.name} later`}
                            disabled={i === validSelected.length - 1}
                            onClick={() => moveCoAuthor(id, 1)}
                            className="rounded border border-slate-300 bg-surface px-1.5 py-0.5 text-[11px] hover:bg-slate-100 disabled:opacity-40"
                          >
                            ↓
                          </button>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </>
        )}
        {state?.errors?.coAuthorIds && <p className="mt-1 text-sm text-rose-600">{state.errors.coAuthorIds[0]}</p>}
      </fieldset>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : submission ? "Save details" : "Create submission"}
      </Button>
    </form>
  );
}
