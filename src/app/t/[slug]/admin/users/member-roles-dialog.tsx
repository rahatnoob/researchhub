"use client";

import { useActionState } from "react";
import { Dialog, useCloseOnSuccess } from "@/components/dialog";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";
import { FormMessage, RolePill } from "@/components/ui";
import { updateMemberRoles } from "./actions";

export type AssignableRoleOption = {
  id: string;
  name: string;
  color: string;
  description: string | null;
  manageable: boolean;
};

function MemberRolesForm({
  tenantSlug,
  userId,
  assignedRoleIds,
  roles,
  defaultRole,
}: {
  tenantSlug: string;
  userId: string;
  assignedRoleIds: string[];
  roles: AssignableRoleOption[];
  defaultRole: { name: string; color: string } | null;
}) {
  const [state, formAction] = useActionState(updateMemberRoles, undefined);
  useResultToast(state);
  useCloseOnSuccess(state);

  const assignedSet = new Set(assignedRoleIds);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="userId" value={userId} />
      <FormMessage error={state?.message} />

      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {roles.map((r) => {
          const checked = assignedSet.has(r.id);
          return (
            <label
              key={r.id}
              className={`flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm ${
                r.manageable
                  ? "cursor-pointer border-slate-200 hover:bg-slate-50"
                  : "cursor-not-allowed border-slate-100 bg-slate-50/70 opacity-70"
              }`}
            >
              {!r.manageable && checked && <input type="hidden" name="roleIds" value={r.id} />}
              <input
                type="checkbox"
                name={r.manageable ? "roleIds" : undefined}
                value={r.id}
                defaultChecked={checked}
                disabled={!r.manageable}
                className="mt-1 size-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <RolePill name={r.name} color={r.color} />
                  {!r.manageable && <span className="text-xs text-slate-400">Locked by role hierarchy</span>}
                </span>
                {r.description && <span className="mt-0.5 block text-xs text-slate-500">{r.description}</span>}
              </span>
            </label>
          );
        })}

        {defaultRole && (
          <div className="flex items-start gap-2.5 rounded-md border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2 text-sm">
            <input type="checkbox" checked disabled readOnly className="mt-1 size-4 rounded border-slate-300" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <RolePill name={defaultRole.name} color={defaultRole.color} />
                <span className="text-xs text-slate-500">@everyone · always included</span>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
        <SubmitButton pendingText="Saving...">Save roles</SubmitButton>
      </div>
    </form>
  );
}

export function MemberRolesDialog({
  tenantSlug,
  userId,
  name,
  assignedRoleIds,
  roles,
  defaultRole,
}: {
  tenantSlug: string;
  userId: string;
  name: string;
  assignedRoleIds: string[];
  roles: AssignableRoleOption[];
  defaultRole: { name: string; color: string } | null;
}) {
  return (
    <Dialog
      trigger="Roles"
      title={`Manage roles for ${name}`}
      variant="secondary"
      triggerClassName="px-2.5 py-1 text-xs"
    >
      <MemberRolesForm
        tenantSlug={tenantSlug}
        userId={userId}
        assignedRoleIds={assignedRoleIds}
        roles={roles}
        defaultRole={defaultRole}
      />
    </Dialog>
  );
}
