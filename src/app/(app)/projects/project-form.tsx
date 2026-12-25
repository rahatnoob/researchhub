// The project form, used by both "New project" and "Edit project".
// A client component so it can show server errors and update the
// member checkboxes when a different group is picked.
"use client";

import { useActionState, useState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField, TextAreaField } from "@/components/ui";
import { toDateInput } from "@/lib/dates";
import { createProject, updateProject } from "./actions";

type GroupOption = { id: string; name: string; supervisorId: string; members: { id: string; name: string }[] };

type Props =
  | { mode: "create"; groups: GroupOption[]; currentUserId: string; areas: string[] }
  | {
      mode: "edit";
      areas: string[];
      project: {
        researchArea: string | null;
        id: string;
        title: string;
        description: string | null;
        status: string;
        startDate: Date | null;
        endDate: Date | null;
      };
    };

const STATUS_OPTIONS = [
  { value: "planning", label: "Planning" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
  { value: "completed", label: "Completed" },
];

export function ProjectForm(props: Props) {
  const [state, formAction, pending] = useActionState(props.mode === "create" ? createProject : updateProject, undefined);
  useResultToast(state, { inlineErrors: true }); // success as a toast; errors stay inline
  const v = state?.values;
  const p = props.mode === "edit" ? props.project : undefined;

  // Which group is picked decides which member checkboxes we show
  const [groupId, setGroupId] = useState(props.mode === "create" && props.groups.length === 1 ? props.groups[0].id : "");
  const group = props.mode === "create" ? props.groups.find((g) => g.id === groupId) : undefined;
  // The supervisor and the creator are added automatically, so no checkbox for them
  const choosable =
    group && props.mode === "create"
      ? group.members.filter((m) => m.id !== group.supervisorId && m.id !== props.currentUserId)
      : [];

  return (
    <form action={formAction} className="space-y-4">
      <FormMessage error={state?.message} />
      {p && <input type="hidden" name="projectId" value={p.id} />}

      {props.mode === "create" && (
        <SelectField
          label="Group"
          name="groupId"
          required
          placeholder="Choose a group"
          options={props.groups.map((g) => ({ value: g.id, label: g.name }))}
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          errors={state?.errors?.groupId}
        />
      )}
      <Field label="Title" name="title" required defaultValue={v?.title ?? p?.title} errors={state?.errors?.title} />
      <TextAreaField
        label="Description"
        name="description"
        defaultValue={v?.description ?? p?.description ?? ""}
        errors={state?.errors?.description}
      />
      <SelectField
        label="Status"
        name="status"
        options={STATUS_OPTIONS}
        key={v?.status}
        defaultValue={v?.status ?? p?.status ?? "planning"}
        errors={state?.errors?.status}
      />
      {(props.areas.length > 0 || p?.researchArea) && (
        <SelectField
          label="Research area (optional)"
          name="researchArea"
          placeholder="None"
          options={[...new Set([...props.areas, ...(p?.researchArea ? [p.researchArea] : [])])].map((a) => ({ value: a, label: a }))}
          key={`area-${v?.researchArea}`}
          defaultValue={v?.researchArea ?? p?.researchArea ?? ""}
          errors={state?.errors?.researchArea}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Start date"
          name="startDate"
          type="date"
          defaultValue={v?.startDate ?? toDateInput(p?.startDate)}
          errors={state?.errors?.startDate}
        />
        <Field
          label="End date"
          name="endDate"
          type="date"
          defaultValue={v?.endDate ?? toDateInput(p?.endDate)}
          errors={state?.errors?.endDate}
        />
      </div>

      {props.mode === "create" && (
        <fieldset>
          <legend className="block text-sm font-medium text-slate-700">Members</legend>
          <p className="mt-1 text-xs text-slate-500">The group supervisor and you are always added.</p>
          {!group ? (
            <p className="mt-2 text-sm text-slate-500">Choose a group to see its members.</p>
          ) : choosable.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">This group has no other members yet.</p>
          ) : (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {choosable.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="memberIds" value={m.id} className="size-4 rounded border-slate-300" />
                  {m.name}
                </label>
              ))}
            </div>
          )}
          {state?.errors?.memberIds && <p className="mt-1 text-sm text-rose-600">{state.errors.memberIds[0]}</p>}
        </fieldset>
      )}

      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : props.mode === "create" ? "Create project" : "Save changes"}
      </Button>
    </form>
  );
}
