// The submission details form, used for "New submission" and for
// "Edit details". Projects and co-authors change with the chosen group.
"use client";

import { useActionState, useState } from "react";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { useResultToast } from "@/components/toast";
import { createSubmission, updateSubmission } from "./actions";

type Option = { id: string; name: string };
export type GroupChoice = { id: string; name: string; members: Option[]; projects: Option[] };

type Props = {
  groups: GroupChoice[]; // "new": the user's groups; "edit": just the paper's group
  venues: Option[];
  areas: string[]; // research areas from the admin settings
  currentUserId: string; // never listed as a co-author choice (they're author #1)
  submission?: {
    id: string;
    title: string;
    abstract: string | null;
    projectId: string | null;
    venueId: string | null;
    researchArea: string | null;
    coAuthorIds: string[];
    status: string;
  };
};

export function SubmissionForm({ groups, venues, areas, currentUserId, submission }: Props) {
  const [state, formAction, pending] = useActionState(submission ? updateSubmission : createSubmission, undefined);
  useResultToast(state, { inlineErrors: true });
  const areaOptions = [...new Set([...areas, ...(submission?.researchArea ? [submission.researchArea] : [])])];
  const v = state?.values;
  // The server refuses it too (updateSubmission)
  const venueLocked = submission?.status === "revision";
  const [groupId, setGroupId] = useState(submission || groups.length === 1 ? groups[0]?.id ?? "" : "");
  const group = groups.find((g) => g.id === groupId);

  return (
    <form action={formAction} className="space-y-4">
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
          onChange={(e) => setGroupId(e.target.value)}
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
          disabled={venueLocked}
          hint={venueLocked ? "The venue can't be changed during a revision." : submission ? "Changing the venue clears the supervisor's approval." : undefined}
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
      <fieldset>
        <legend className="block text-sm font-medium text-slate-700">Co-authors</legend>
        <p className="mt-1 text-xs text-slate-500">
          {submission ? "The corresponding author stays first." : "You are author #1 and the corresponding author."}
        </p>
        {!group ? (
          <p className="mt-2 text-sm text-slate-500">Choose a group to see its members.</p>
        ) : (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {group.members
              .filter((m) => m.id !== currentUserId)
              .map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    name="coAuthorIds"
                    value={m.id}
                    defaultChecked={submission?.coAuthorIds.includes(m.id)}
                    className="size-4 rounded border-slate-300"
                  />
                  {m.name}
                </label>
              ))}
          </div>
        )}
        {state?.errors?.coAuthorIds && <p className="mt-1 text-sm text-rose-600">{state.errors.coAuthorIds[0]}</p>}
      </fieldset>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : submission ? "Save details" : "Create submission"}
      </Button>
    </form>
  );
}
