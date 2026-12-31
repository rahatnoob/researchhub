"use client";

import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast, useToast } from "@/components/toast";
import { Field, FormMessage, SelectField } from "@/components/ui";
import { assignTenantAdmin, deletePlatformTenant, updatePlatformTenant } from "./actions";

export function TenantRowControls({
  tenant,
  timezones,
  canDelete,
}: {
  tenant: { active: boolean; impact: string; id: string; slug: string; name: string; description: string; timezone: string };
  timezones: string[];
  canDelete: boolean;
}) {
  const [slug, setSlug] = useState(tenant.slug);
  const toast = useToast();
  const [editState, editAction] = useActionState(updatePlatformTenant, undefined);
  const [adminState, adminAction] = useActionState(assignTenantAdmin, undefined);
  const [deleteState, deleteAction] = useActionState(
    async (prev: Awaited<ReturnType<typeof deletePlatformTenant>>, fd: FormData) => {
      const res = await deletePlatformTenant(prev, fd);
      if (res?.success) toast.success(res.success);
      return res;
    },
    undefined,
  );

  useResultToast(editState, { inlineErrors: true });
  useResultToast(adminState, { inlineErrors: true });

  return (
    <details className="group">
      <summary className="cursor-pointer rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-xs font-medium text-slate-700 list-none hover:bg-slate-50">
        Edit
      </summary>
      <div className="mt-2 w-[340px] max-w-[85vw] space-y-4 rounded-md border border-slate-200 bg-surface p-4 shadow-sm">
        <form action={editAction} className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Workspace details</h3>
          <input type="hidden" name="tenantId" value={tenant.id} />
          <FormMessage error={editState?.message} />
          <Field
            id={`tenant-name-${tenant.id}`}
            label="Name"
            name="name"
            defaultValue={editState?.values?.name ?? tenant.name}
            errors={editState?.errors?.name}
            required
          />
          <Field
            id={`tenant-slug-${tenant.id}`}
            label="URL slug"
            name="slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            errors={editState?.errors?.slug}
            required
          />
          <Field
            id={`tenant-desc-${tenant.id}`}
            label="Description"
            name="description"
            defaultValue={editState?.values?.description ?? tenant.description}
            errors={editState?.errors?.description}
          />
          <SelectField
            id={`tenant-tz-${tenant.id}`}
            label="Timezone"
            name="timezone"
            defaultValue={editState?.values?.timezone ?? tenant.timezone}
            errors={editState?.errors?.timezone}
            options={timezones.map((tz) => ({ value: tz, label: tz }))}
          />
          {slug !== tenant.slug && (
            <p className="text-xs text-amber-800">
              /t/{tenant.slug} → /t/{slug}. Old workspace and join links will redirect.
            </p>
          )}
          <SubmitButton className="px-3 py-1.5 text-xs" pendingText="Saving...">
            Save changes
          </SubmitButton>
        </form>

        <form action={adminAction} className="space-y-2 border-t border-slate-100 pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assign workspace admin</h3>
          <input type="hidden" name="tenantId" value={tenant.id} />
          <FormMessage error={adminState?.message} />
          <Field
            id={`tenant-admin-email-${tenant.id}`}
            label="User email"
            name="email"
            type="email"
            placeholder="user@university.edu"
            errors={adminState?.errors?.email}
            required
          />
          <label className="block text-xs">
            <input type="checkbox" name="restore" /> Restore access if membership is disabled
          </label>
          <SubmitButton variant="secondary" className="px-3 py-1.5 text-xs" pendingText="Assigning...">
            Assign as admin
          </SubmitButton>
        </form>

        {canDelete && (
          <form action={deleteAction} className="space-y-2 border-t border-rose-100 pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-rose-700">Danger zone</h3>
            <p className="text-xs text-slate-600">
              Affected records include {tenant.impact}. {tenant.active && "Use Suspend instead for a reversible pause."} No
              undo. Permanently deletes this workspace and all its groups, projects, reviews, and uploaded files.
            </p>
            <input type="hidden" name="tenantId" value={tenant.id} />
            <FormMessage error={deleteState?.message} />
            <Field
              id={`tenant-confirm-slug-${tenant.id}`}
              label={`Type "${tenant.slug}" to delete`}
              name="confirmSlug"
              placeholder={tenant.slug}
              errors={deleteState?.errors?.confirmSlug}
              required
            />
            <SubmitButton variant="danger" className="px-3 py-1.5 text-xs" pendingText="Deleting...">
              Delete workspace
            </SubmitButton>
          </form>
        )}
      </div>
    </details>
  );
}
