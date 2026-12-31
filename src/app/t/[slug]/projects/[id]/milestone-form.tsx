// Add a milestone, or edit one (when `milestone` is passed). Managers only.
"use client";

import { useActionState } from "react";
import { useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, Field } from "@/components/ui";
import { toDateInput } from "@/lib/dates";
import { saveMilestone } from "./actions";

type Props = {
  tenantSlug: string;
  projectId: string;
  milestone?: { id: string; title: string; dueDate: Date | null };
};

export function MilestoneForm({ tenantSlug, projectId, milestone }: Props) {
  const [state, formAction, pending] = useActionState(saveMilestone, undefined);
  const v = state?.values;
  useResultToast(state);
  useCloseOnSuccess(state);
  const prefix = milestone ? `m-${milestone.id}-` : "new-milestone-";

  return (
    <form action={formAction} className="space-y-3" key={milestone ? undefined : state?.success}>
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="projectId" value={projectId} />
      {milestone && <input type="hidden" name="milestoneId" value={milestone.id} />}
      <Field
        label="Milestone title"
        id={`${prefix}title`}
        name="title"
        required
        defaultValue={v?.title ?? milestone?.title}
        errors={state?.errors?.title}
      />
      <Field
        label="Due date"
        id={`${prefix}due`}
        name="dueDate"
        type="date"
        defaultValue={v?.dueDate ?? toDateInput(milestone?.dueDate)}
        errors={state?.errors?.dueDate}
      />
      <Button type="submit" variant={milestone ? "secondary" : "primary"} disabled={pending} className="px-3 py-1.5">
        {pending ? "Saving..." : milestone ? "Save milestone" : "Create milestone"}
      </Button>
    </form>
  );
}
