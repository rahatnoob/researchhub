"use client";

import { useActionState } from "react";
import { useResultToast } from "@/components/toast";
import { Button, Field, FormMessage } from "@/components/ui";
import { inviteTenantMember } from "./actions";

export type InviteRoleOption = { value: string; label: string };

const DEFAULT_OPTIONS: InviteRoleOption[] = [
  { value: "researcher", label: "Researcher" },
  { value: "supervisor", label: "Supervisor" },
  { value: "admin", label: "Admin" },
];

export function InviteMemberForm({
  tenantSlug,
  roleOptions = DEFAULT_OPTIONS,
}: {
  tenantSlug: string;
  roleOptions?: InviteRoleOption[];
}) {
  const [state, formAction, pending] = useActionState(inviteTenantMember, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <div className="min-w-[240px] flex-1">
        <Field
          label="Invite by email"
          name="email"
          type="email"
          placeholder="colleague@university.edu"
          defaultValue={state?.values?.email}
          errors={state?.errors?.email}
          required
        />
      </div>
      <label className="text-sm">
        <span className="block font-medium text-slate-700">Role</span>
        <select
          name="role"
          defaultValue={state?.values?.role ?? roleOptions[0]?.value ?? "researcher"}
          className="mt-1 block rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900"
        >
          {roleOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {state?.errors?.role?.[0] && <span className="mt-1 block text-xs text-rose-600">{state.errors.role[0]}</span>}
      </label>
      <Button type="submit" disabled={pending}>
        {pending ? "Inviting..." : "Send invite"}
      </Button>
      {state?.message && (
        <div className="w-full">
          <FormMessage error={state.message} />
        </div>
      )}
    </form>
  );
}
