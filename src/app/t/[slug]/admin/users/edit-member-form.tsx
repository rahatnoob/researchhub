"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";
import { Field, FormMessage } from "@/components/ui";
import { updateMemberDetails } from "./actions";

export function EditMemberForm({
  tenantSlug,
  userId,
  name,
  designation,
  department,
}: {
  tenantSlug: string;
  userId: string;
  name: string;
  designation: string;
  department: string;
}) {
  const [state, formAction] = useActionState(updateMemberDetails, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <details>
      <summary
        aria-label={`Edit details for ${name}`}
        className="cursor-pointer rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs font-medium text-slate-700 list-none hover:bg-slate-50"
      >
        Edit
      </summary>
      <form
        action={formAction}
        className="mt-2 w-[260px] max-w-[80vw] space-y-2.5 rounded-md border border-slate-200 bg-surface p-3 shadow-sm"
      >
        <input type="hidden" name="tenantSlug" value={tenantSlug} />
        <input type="hidden" name="userId" value={userId} />
        <FormMessage error={state?.message} />
        <Field
          id={`member-desig-${userId}`}
          label="Designation"
          name="designation"
          placeholder="e.g. Research Associate"
          defaultValue={state?.values?.designation ?? designation}
          errors={state?.errors?.designation}
          maxLength={80}
        />
        <Field
          id={`member-dept-${userId}`}
          label="Department"
          name="department"
          placeholder="e.g. Computer Science"
          defaultValue={state?.values?.department ?? department}
          errors={state?.errors?.department}
          maxLength={80}
        />
        <SubmitButton className="px-2.5 py-1 text-xs" pendingText="Saving...">
          Save details
        </SubmitButton>
      </form>
    </details>
  );
}
