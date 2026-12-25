// "Edit group" form. Admins also get a supervisor dropdown;
// supervisors can only change the name and description.
"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, SelectField, TextAreaField } from "@/components/ui";
import { updateGroup } from "./actions";

type Props = {
  group: { id: string; name: string; description: string | null; supervisorId: string };
  supervisors?: { id: string; name: string }[]; // only passed in for admins
};

export function EditGroupForm({ group, supervisors }: Props) {
  const [state, formAction, pending] = useActionState(updateGroup, undefined);
  useResultToast(state, { inlineErrors: true }); // success as a toast; errors stay inline
  // After a failed save, refill with what was typed; otherwise show the saved values
  const v = state?.values;

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="groupId" value={group.id} />
      <Field label="Name" name="name" required defaultValue={v?.name ?? group.name} errors={state?.errors?.name} />
      <TextAreaField
        label="Description"
        name="description"
        defaultValue={v?.description ?? group.description ?? ""}
        errors={state?.errors?.description}
      />
      {supervisors && (
        <SelectField
          label="Supervisor"
          name="supervisorId"
          options={supervisors.map((s) => ({ value: s.id, label: s.name }))}
          defaultValue={v?.supervisorId ?? group.supervisorId}
          errors={state?.errors?.supervisorId}
          hint="The new supervisor becomes the group's lead; the old one stays as a member."
        />
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : "Save changes"}
      </Button>
    </form>
  );
}
