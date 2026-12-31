"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage, SelectField } from "@/components/ui";
import { moveProjectGroup } from "../../actions";

export function MoveProjectForm({
  tenantSlug,
  projectId,
  groups,
}: {
  tenantSlug: string;
  projectId: string;
  groups: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState(moveProjectGroup, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} className="mt-3 space-y-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="projectId" value={projectId} />
      <SelectField
        id={`move-project-group-${projectId}`}
        label="Target group"
        name="targetGroupId"
        required
        placeholder="Choose a group"
        options={groups.map((g) => ({ value: g.id, label: g.name }))}
        errors={state?.errors?.targetGroupId}
      />
      <FormMessage error={state?.message} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? "Moving..." : "Move project"}
      </Button>
    </form>
  );
}
