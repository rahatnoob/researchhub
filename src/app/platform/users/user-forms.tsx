"use client";

import { useActionState, useState } from "react";
import { USER_ROLES } from "@/db/schema";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { CopyButton } from "@/components/copy-button";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";
import { Field, FormMessage, SelectField } from "@/components/ui";
import { addUserToWorkspace, createPlatformUser, deleteGlobalUser, updateGlobalUser, type CreateUserState } from "./actions";

type TenantOption = { id: string; slug: string; name: string };

export function CreateUserForm({ activeTenants }: { activeTenants: TenantOption[] }) {
  const [state, formAction] = useActionState<CreateUserState, FormData>(createPlatformUser, undefined);
  const [dismissed, setDismissed] = useState(false);
  useResultToast(state, { inlineErrors: true });

  return (
    <div className="space-y-4">
      <form action={formAction} onSubmit={() => setDismissed(false)} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="sm:col-span-2 lg:col-span-3">
          <FormMessage error={state?.message} />
        </div>
        <Field
          label="Full name"
          name="name"
          placeholder="Dr. Jane Doe"
          defaultValue={state?.values?.name}
          errors={state?.errors?.name}
          required
        />
        <Field
          label="Email"
          name="email"
          type="email"
          placeholder="jane@university.edu"
          defaultValue={state?.values?.email}
          errors={state?.errors?.email}
          required
        />
        <Field
          label="Designation (optional)"
          name="designation"
          placeholder="e.g. Assistant Professor"
          defaultValue={state?.values?.designation}
          errors={state?.errors?.designation}
        />
        <Field
          label="Department (optional)"
          name="department"
          placeholder="e.g. Computer Science"
          defaultValue={state?.values?.department}
          errors={state?.errors?.department}
        />
        <SelectField
          label="Initial workspace (optional)"
          name="tenantId"
          defaultValue={state?.values?.tenantId ?? ""}
          errors={state?.errors?.tenantId}
          options={[
            { value: "", label: "None (platform account only)" },
            ...activeTenants.map((t) => ({ value: t.id, label: `${t.name} (/t/${t.slug})` })),
          ]}
        />
        <SelectField
          label="Workspace role"
          name="role"
          defaultValue={state?.values?.role ?? "researcher"}
          options={USER_ROLES.map((r) => ({ value: r, label: r[0].toUpperCase() + r.slice(1) }))}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2 lg:col-span-3">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" name="isSuperAdmin" className="rounded border-slate-300" />
            Grant platform super-admin access
          </label>
          <SubmitButton pendingText="Creating...">Create user</SubmitButton>
        </div>
      </form>

      {state?.tempPassword && !dismissed && (
        <div role="status" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
          <div className="font-medium">
            Account created for {state.createdName} ({state.createdEmail})
          </div>
          <p className="mt-1 text-xs">Temporary password (shown once — they must change it on first login):</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code
              data-testid="created-temp-password"
              className="rounded bg-surface px-2 py-1 font-mono text-xs font-semibold select-all"
            >
              {state.tempPassword}
            </code>
            <CopyButton text={state.tempPassword} label="Copy password" />
            <button type="button" onClick={() => setDismissed(true)} className="text-xs underline">
              Hide
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function EditUserPanel({
  user,
  activeTenants,
  canDelete,
  memberships,
  blockers,
}: {
  user: { id: string; name: string; email: string; designation: string; department: string };
  activeTenants: TenantOption[];
  canDelete: boolean;
  memberships: { tenantId: string; disabled: boolean; role: string }[];
  blockers: string;
}) {
  const [selected, setSelected] = useState("");
  const current = memberships.find((m) => m.tenantId === selected);
  const [editState, editAction] = useActionState(updateGlobalUser, undefined);
  const [wsState, wsAction] = useActionState(addUserToWorkspace, undefined);
  useResultToast(editState, { inlineErrors: true });
  useResultToast(wsState, { inlineErrors: true });

  return (
    <details>
      <summary className="cursor-pointer rounded-md border border-slate-300 bg-surface px-2.5 py-1 text-xs font-medium text-slate-700 list-none hover:bg-slate-50">
        Edit
      </summary>
      <div className="mt-2 w-[320px] max-w-[85vw] space-y-4 rounded-md border border-slate-200 bg-surface p-3 shadow-sm">
        <form action={editAction} className="space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Edit profile</h3>
          <input type="hidden" name="userId" value={user.id} />
          <FormMessage error={editState?.message} />
          <Field
            id={`edit-user-name-${user.id}`}
            label="Name"
            name="name"
            defaultValue={editState?.values?.name ?? user.name}
            errors={editState?.errors?.name}
            required
          />
          <Field
            id={`edit-user-email-${user.id}`}
            label="Email"
            name="email"
            type="email"
            defaultValue={editState?.values?.email ?? user.email}
            errors={editState?.errors?.email}
            required
          />
          <Field
            id={`edit-user-desig-${user.id}`}
            label="Designation"
            name="designation"
            defaultValue={editState?.values?.designation ?? user.designation}
            errors={editState?.errors?.designation}
          />
          <Field
            id={`edit-user-dept-${user.id}`}
            label="Department"
            name="department"
            defaultValue={editState?.values?.department ?? user.department}
            errors={editState?.errors?.department}
          />
          <SubmitButton className="px-3 py-1.5 text-xs" pendingText="Saving...">
            Save user
          </SubmitButton>
        </form>

        {activeTenants.length > 0 && (
          <form action={wsAction} className="space-y-2 border-t border-slate-100 pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assign to workspace</h3>
            <input type="hidden" name="userId" value={user.id} />
            <FormMessage error={wsState?.message} />
            <SelectField
              id={`edit-user-ws-${user.id}`}
              label="Workspace"
              name="tenantId"
              value={selected}
              required
              placeholder="Select a workspace"
              onChange={(e) => setSelected(e.target.value)}
              options={activeTenants.map((t) => ({ value: t.id, label: `${t.name} (/t/${t.slug})` }))}
            />
            <SelectField
              key={selected + current?.role}
              id={`edit-user-role-${user.id}`}
              label="Role"
              name="role"
              defaultValue={current?.role ?? "researcher"}
              options={USER_ROLES.map((r) => ({ value: r, label: r[0].toUpperCase() + r.slice(1) }))}
            />
            {current && (
              <p className="text-xs">
                Current role · {current.role} · {current.disabled ? "disabled" : "active"}
              </p>
            )}
            {current?.disabled && (
              <label key={selected} className="block text-xs">
                <input type="checkbox" name="restore" required /> Restore membership and apply role
              </label>
            )}
            <SubmitButton variant="secondary" className="px-3 py-1.5 text-xs" pendingText="Assigning...">
              Add / update role
            </SubmitButton>
          </form>
        )}

        {canDelete && blockers && (
          <p className="border-t pt-2 text-xs text-amber-800">
            Deletion blocked · {blockers}. Use Disable to retain records after resolving any sole-admin responsibility.
          </p>
        )}
        {canDelete && !blockers && (
          <div className="border-t border-rose-100 pt-3">
            <ActionForm action={deleteGlobalUser}>
              <input type="hidden" name="userId" value={user.id} />
              <ConfirmButton
                variant="danger"
                className="px-3 py-1.5 text-xs"
                message={`Permanently delete ${user.name} (${user.email})? This cannot be undone. Use Disable instead to preserve the account.`}
              >
                Delete user
              </ConfirmButton>
            </ActionForm>
          </div>
        )}
      </div>
    </details>
  );
}
