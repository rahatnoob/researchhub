// The "New group" form. A client component so it can show
// validation errors from the server without a full page reload.
"use client";

import { useActionState } from "react";
import { Button, Field, SelectField, TextAreaField } from "@/components/ui";
import { createGroup } from "./actions";

export function NewGroupForm({
  tenantSlug,
  supervisors,
}: {
  tenantSlug: string;
  supervisors: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(createGroup, undefined);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      {state?.message && (
        <div role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {state.message}
        </div>
      )}
      <Field label="Name" name="name" required defaultValue={state?.values?.name} errors={state?.errors?.name} />
      <TextAreaField
        label="Description"
        name="description"
        hint="Optional. What does this group research?"
        defaultValue={state?.values?.description}
        errors={state?.errors?.description}
      />
      <SelectField
        label="Supervisor"
        name="supervisorId"
        required
        placeholder="Choose a supervisor"
        options={supervisors.map((s) => ({ value: s.id, label: s.name }))}
        key={state?.values?.supervisorId}
        defaultValue={state?.values?.supervisorId ?? ""}
        errors={state?.errors?.supervisorId}
        hint={supervisors.length === 0 ? "No supervisors yet. Promote a member on the Users page first." : undefined}
      />
      <Button type="submit" disabled={pending}>
        {pending ? "Creating..." : "Create group"}
      </Button>
    </form>
  );
}
