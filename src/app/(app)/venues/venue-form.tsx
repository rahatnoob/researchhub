// Add or edit a venue. The quartile field only appears for journals.
"use client";

import { useActionState, useState } from "react";
import { useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField } from "@/components/ui";
import { toDateInput } from "@/lib/dates";
import { createVenue, updateVenue } from "./actions";

type Props = {
  types: { value: string; label: string }[]; // the admin's venue types (settings)
  venue?: {
    id: string;
    name: string;
    type: string;
    publisher: string | null;
    quartile: string | null;
    url: string | null;
    deadline: Date | null;
  };
};

export function VenueForm({ venue, types }: Props) {
  const [state, formAction, pending] = useActionState(venue ? updateVenue : createVenue, undefined);
  const v = state?.values;
  useResultToast(state, { inlineErrors: true }); // "Added" / errors as a toast
  useCloseOnSuccess(state); // inside the "Add venue" dialog: close it
  const [type, setType] = useState(v?.type ?? venue?.type ?? types[0]?.value ?? "");

  return (
    <form action={formAction} className="space-y-4" key={venue ? undefined : state?.success}>
      <FormMessage error={state?.message} />
      {venue && <input type="hidden" name="venueId" value={venue.id} />}
      <Field label="Venue name" name="name" required defaultValue={v?.name ?? venue?.name} errors={state?.errors?.name} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Type"
          name="type"
          // An old venue may use a type the admin later removed: keep it selectable
          options={venue && !types.some((t) => t.value === venue.type) ? [...types, { value: venue.type, label: venue.type }] : types}
          value={type}
          onChange={(e) => setType(e.target.value)}
          errors={state?.errors?.type}
        />
        {type === "journal" && (
          <SelectField
            label="Quartile"
            name="quartile"
            placeholder="Not ranked"
            options={["Q1", "Q2", "Q3", "Q4"].map((q) => ({ value: q, label: q }))}
            defaultValue={v?.quartile ?? venue?.quartile ?? ""}
            errors={state?.errors?.quartile}
          />
        )}
        <Field label="Publisher" name="publisher" defaultValue={v?.publisher ?? venue?.publisher ?? ""} errors={state?.errors?.publisher} />
        <Field
          label="Deadline"
          name="deadline"
          type="date"
          defaultValue={v?.deadline ?? toDateInput(venue?.deadline)}
          errors={state?.errors?.deadline}
        />
      </div>
      <Field label="Website" name="url" type="url" placeholder="https://" defaultValue={v?.url ?? venue?.url ?? ""} errors={state?.errors?.url} />
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : venue ? "Save venue" : "Create venue"}
      </Button>
    </form>
  );
}
