// Add or edit a venue. The quartile field only appears for journals.
"use client";

import { useActionState, useState } from "react";
import { useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage, SelectField } from "@/components/ui";
import { toDateInput } from "@/lib/dates";
import { VENUE_REVIEW_POLICY_LABELS, type VenueReviewPolicy } from "@/lib/review-synthesis";
import { createVenue, updateVenue } from "./actions";

type Props = {
  tenantSlug: string;
  types: { value: string; label: string }[];
  venue?: {
    id: string;
    name: string;
    type: string;
    publisher: string | null;
    quartile: string | null;
    url: string | null;
    deadline: Date | null;
    acceptsSystematicReviews?: VenueReviewPolicy | null;
    indexingNote?: string | null;
    openAccessFeeNote?: string | null;
    methodExpectations?: string | null;
  };
};

export function VenueForm({ tenantSlug, venue, types }: Props) {
  const [state, formAction, pending] = useActionState(venue ? updateVenue : createVenue, undefined);
  const v = state?.values;
  useResultToast(state, { inlineErrors: true }); // "Added" / errors as a toast
  useCloseOnSuccess(state); // inside the "Add venue" dialog: close it
  const [type, setType] = useState(v?.type ?? venue?.type ?? types[0]?.value ?? "");

  return (
    <form action={formAction} className="space-y-4" key={venue ? undefined : state?.success}>
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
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
      <details className="rounded-md border border-slate-200 bg-slate-50/50 p-3">
        <summary className="cursor-pointer text-xs font-semibold text-slate-700">
          Systematic review policy (optional, §28)
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <SelectField
            id="venue-accepts-reviews"
            label="Accepts systematic reviews"
            name="acceptsSystematicReviews"
            placeholder="Not specified"
            options={Object.entries(VENUE_REVIEW_POLICY_LABELS).map(([val, lbl]) => ({ value: val, label: lbl }))}
            defaultValue={v?.acceptsSystematicReviews ?? venue?.acceptsSystematicReviews ?? ""}
            errors={state?.errors?.acceptsSystematicReviews}
          />
          <Field
            id="venue-indexing"
            label="Indexing status"
            name="indexingNote"
            placeholder="e.g. SCIE, Scopus"
            defaultValue={v?.indexingNote ?? venue?.indexingNote ?? ""}
            errors={state?.errors?.indexingNote}
          />
          <Field
            id="venue-oa-fee"
            label="Open access / fees"
            name="openAccessFeeNote"
            placeholder="e.g. Hybrid; APC optional"
            defaultValue={v?.openAccessFeeNote ?? venue?.openAccessFeeNote ?? ""}
            errors={state?.errors?.openAccessFeeNote}
          />
          <Field
            id="venue-method-exp"
            label="Methodological expectations"
            name="methodExpectations"
            placeholder="e.g. PRISMA 2020 + quality appraisal"
            defaultValue={v?.methodExpectations ?? venue?.methodExpectations ?? ""}
            errors={state?.errors?.methodExpectations}
          />
        </div>
      </details>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving..." : venue ? "Save venue" : "Create venue"}
      </Button>
    </form>
  );
}
