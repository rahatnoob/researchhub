"use client";

import { useActionState, useState } from "react";
import type { PlatformSettings } from "@/lib/platform-settings";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";
import { FormMessage } from "@/components/ui";
import { savePlatformSettings } from "./actions";

type TenantOption = { admins: number; id: string; slug: string; name: string };

export function TenantModeForm({ settings, activeTenants }: { settings: PlatformSettings; activeTenants: TenantOption[] }) {
  const [state, formAction] = useActionState(savePlatformSettings, undefined);
  useResultToast(state, { inlineErrors: true });

  const [multiTenant, setMultiTenant] = useState(settings.multiTenantEnabled);
  const [primaryId, setPrimaryId] = useState(settings.primaryTenantId ?? activeTenants[0]?.id ?? "");
  const [allowSelfServe, setAllowSelfServe] = useState(settings.allowSelfServeWorkspaces);

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (
          settings.multiTenantEnabled &&
          !multiTenant &&
          activeTenants.length > 1 &&
          !window.confirm(
            "Switch to single-tenant mode? Secondary workspaces will be temporarily paused (no data deleted) until you re-enable multi-tenant mode.",
          )
        ) {
          e.preventDefault();
        }
      }}
      className="space-y-5"
    >
      <FormMessage error={state?.message} />

      <input type="hidden" name="multiTenantEnabled" value={multiTenant ? "true" : "false"} />
      <input type="hidden" name="allowSelfServeWorkspaces" value={allowSelfServe ? "true" : "false"} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-900">Tenant system mode</legend>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-slate-200 p-3 text-sm has-checked:border-indigo-600 has-checked:bg-indigo-50/40">
          <input
            type="radio"
            name="modeChoice"
            checked={multiTenant}
            onChange={() => setMultiTenant(true)}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium text-slate-900">Multi-tenant mode</span>
            <span className="block text-xs text-slate-600">
              Users can belong to multiple workspaces under{" "}
              <code className="rounded bg-slate-100 px-1">/t/&lt;slug&gt;</code>, switch labs, and accept workspace invites.
            </span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-slate-200 p-3 text-sm has-checked:border-indigo-600 has-checked:bg-indigo-50/40">
          <input
            type="radio"
            name="modeChoice"
            checked={!multiTenant}
            onChange={() => setMultiTenant(false)}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium text-slate-900">Single-tenant mode</span>
            <span className="block text-xs text-slate-600">
              Locks the app to one primary workspace, hides the workspace switcher, enforces the primary workspace&apos;s
              join policy at <code className="rounded bg-slate-100 px-1">/register</code>, and temporarily pauses secondary
              workspaces (reversible, no data deleted).
            </span>
          </span>
        </label>
      </fieldset>

      <div className="max-w-sm">
        <label htmlFor="primaryTenantId" className="block text-sm font-medium text-slate-700">
          Primary workspace
        </label>
        <select
          id="primaryTenantId"
          name="primaryTenantId"
          value={primaryId}
          onChange={(e) => setPrimaryId(e.target.value)}
          required={!multiTenant}
          className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900"
        >
          {activeTenants.length === 0 && <option value="">No active workspaces</option>}
          {activeTenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} (/t/{t.slug}){!t.admins && " — No active admin"}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">
          {multiTenant
            ? "Used as the default target if you switch to single-tenant mode."
            : "Every user, API call, and registration is scoped to this workspace while single-tenant mode is on."}
        </p>
      </div>

      <label
        className={`flex items-start gap-2.5 text-sm ${multiTenant ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`}
      >
        <input
          type="checkbox"
          checked={allowSelfServe}
          disabled={!multiTenant}
          onChange={(e) => setAllowSelfServe(e.target.checked)}
          className="mt-0.5 rounded border-slate-300"
        />
        <span>
          <span className="font-medium text-slate-900">Allow self-serve workspace creation</span>
          <span className="block text-xs text-slate-500">
            Lets verified users create new workspaces at <code className="rounded bg-slate-100 px-1">/workspaces/new</code>.
            Platform super-admins can always create workspaces in{" "}
            <code className="rounded bg-slate-100 px-1">/platform/tenants</code> while multi-tenant mode is enabled.
          </span>
        </span>
      </label>

      <SubmitButton pendingText="Saving...">Save tenancy settings</SubmitButton>
    </form>
  );
}
