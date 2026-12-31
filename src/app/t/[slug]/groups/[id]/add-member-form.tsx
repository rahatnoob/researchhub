"use client";

import { useActionState } from "react";
import { useCloseOnSuccess } from "@/components/dialog";
import { useResultToast } from "@/components/toast";
import { Button, FormMessage, SelectField } from "@/components/ui";
import { addGroupMember } from "./actions";

export function AddMemberForm({
  tenantSlug,
  groupId,
  candidates,
}: {
  tenantSlug: string;
  groupId: string;
  candidates: { id: string; name: string; email: string }[];
}) {
  const [state, formAction, pending] = useActionState(addGroupMember, undefined);
  useResultToast(state, { inlineErrors: true });
  useCloseOnSuccess(state);

  if (candidates.length === 0) {
    return <p className="text-sm text-slate-600">All active workspace members are already in this group.</p>;
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="groupId" value={groupId} />
      <SelectField
        id={`add-member-${groupId}`}
        label="Workspace member"
        name="userId"
        required
        placeholder="Choose a member"
        options={candidates.map((c) => ({ value: c.id, label: `${c.name} (${c.email})` }))}
        errors={state?.errors?.userId}
      />
      <FormMessage error={state?.message} />
      <Button type="submit" disabled={pending}>
        {pending ? "Adding..." : "Add to group"}
      </Button>
    </form>
  );
}
