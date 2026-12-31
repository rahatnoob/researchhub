"use client";

import { useActionState, useState } from "react";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog, useCloseOnSuccess } from "@/components/dialog";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";
import { Card, FormMessage, RolePill } from "@/components/ui";
import type { FormState } from "@/lib/form-state";
import {
  GROUP_OVERRIDABLE_PERMISSIONS,
  PERMISSION_META,
  type GroupPermissionKey,
} from "@/lib/permissions";
import { deleteGroupOverride, saveGroupOverride } from "./actions";

export type GroupOverrideItem = {
  id: string;
  targetType: "role" | "member";
  targetId: string;
  targetName: string;
  targetEmail?: string;
  targetColor: string | null;
  isDefault: boolean;
  allow: GroupPermissionKey[];
  deny: GroupPermissionKey[];
};

export type GroupOverrideRoleOption = {
  id: string;
  name: string;
  color: string;
  isDefault: boolean;
};

export type GroupOverrideMemberOption = {
  id: string;
  name: string;
  email: string;
};

type TriState = "deny" | "inherit" | "allow";

function initialStates(allow: GroupPermissionKey[] = [], deny: GroupPermissionKey[] = []): Record<GroupPermissionKey, TriState> {
  const allowSet = new Set(allow);
  const denySet = new Set(deny);
  const map = {} as Record<GroupPermissionKey, TriState>;
  for (const key of GROUP_OVERRIDABLE_PERMISSIONS) {
    map[key] = allowSet.has(key) ? "allow" : denySet.has(key) ? "deny" : "inherit";
  }
  return map;
}

function OverrideEditorForm({
  tenantSlug,
  groupId,
  roles,
  members,
  existing,
}: {
  tenantSlug: string;
  groupId: string;
  roles: GroupOverrideRoleOption[];
  members: GroupOverrideMemberOption[];
  existing?: GroupOverrideItem;
}) {
  const [targetType, setTargetType] = useState<"role" | "member">(existing?.targetType ?? "role");
  const [targetId, setTargetId] = useState<string>(
    existing?.targetId ?? (targetType === "role" ? (roles[0]?.id ?? "") : (members[0]?.id ?? "")),
  );
  const [triStates, setTriStates] = useState<Record<GroupPermissionKey, TriState>>(() =>
    initialStates(existing?.allow, existing?.deny),
  );

  async function handleSave(prev: FormState, formData: FormData): Promise<FormState> {
    const res = await saveGroupOverride(prev, formData);
    if (res?.success && !existing) {
      setTargetType("role");
      setTargetId(roles[0]?.id ?? "");
      setTriStates(initialStates());
    }
    return res;
  }

  const [state, formAction] = useActionState(handleSave, undefined);
  useResultToast(state);
  useCloseOnSuccess(state);

  function switchTargetType(next: "role" | "member") {
    setTargetType(next);
    setTargetId(next === "role" ? (roles[0]?.id ?? "") : (members[0]?.id ?? ""));
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="tenantSlug" value={tenantSlug} />
      <input type="hidden" name="groupId" value={groupId} />
      <FormMessage error={state?.message} />

      {existing ? (
        <>
          <input type="hidden" name="targetType" value={existing.targetType} />
          <input type="hidden" name="targetId" value={existing.targetId} />
          <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">{existing.targetType}</span>
            {existing.targetType === "role" ? (
              <RolePill name={existing.targetName} color={existing.targetColor ?? "#6366f1"} />
            ) : (
              <span className="font-medium text-slate-900">{existing.targetName}</span>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => switchTargetType("role")}
              aria-pressed={targetType === "role"}
              className={`flex-1 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                targetType === "role"
                  ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                  : "border-slate-300 bg-surface text-slate-600 hover:bg-slate-50"
              }`}
            >
              Role override
            </button>
            <button
              type="button"
              onClick={() => switchTargetType("member")}
              aria-pressed={targetType === "member"}
              className={`flex-1 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                targetType === "member"
                  ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                  : "border-slate-300 bg-surface text-slate-600 hover:bg-slate-50"
              }`}
            >
              Member override
            </button>
          </div>

          <input type="hidden" name="targetType" value={targetType} />
          <label className="block text-sm">
            <span className="block font-medium text-slate-700">
              {targetType === "role" ? "Role" : "Workspace member"}
            </span>
            <select
              name="targetId"
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              aria-label={targetType === "role" ? "Override role" : "Override member"}
              className="mt-1 block w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-900"
              required
            >
              {targetType === "role"
                ? roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.isDefault ? `${r.name} (@everyone)` : r.name}
                    </option>
                  ))
                : members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.email})
                    </option>
                  ))}
            </select>
          </label>
        </div>
      )}

      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {GROUP_OVERRIDABLE_PERMISSIONS.map((key) => {
          const meta = PERMISSION_META[key];
          const val = triStates[key];
          return (
            <div
              key={key}
              className="flex items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2"
            >
              <input type="hidden" name={`perm:${key}`} value={val} />
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900">{meta.label}</div>
                <div className="text-xs text-slate-500">{meta.description}</div>
              </div>
              <div
                className="inline-flex shrink-0 overflow-hidden rounded-md border border-slate-300 text-xs font-medium"
                role="group"
                aria-label={meta.label}
              >
                <button
                  type="button"
                  aria-label={`${meta.label}: Deny`}
                  aria-pressed={val === "deny"}
                  onClick={() => setTriStates((prev) => ({ ...prev, [key]: "deny" }))}
                  className={`px-2.5 py-1 transition-colors ${
                    val === "deny"
                      ? "bg-rose-600 text-white dark:bg-[#e11d48] dark:text-white"
                      : "bg-surface text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                  }`}
                >
                  ✕
                </button>
                <button
                  type="button"
                  aria-label={`${meta.label}: Inherit`}
                  aria-pressed={val === "inherit"}
                  onClick={() => setTriStates((prev) => ({ ...prev, [key]: "inherit" }))}
                  className={`border-x border-slate-300 px-2.5 py-1 transition-colors ${
                    val === "inherit"
                      ? "bg-slate-200 text-slate-900"
                      : "bg-surface text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  /
                </button>
                <button
                  type="button"
                  aria-label={`${meta.label}: Allow`}
                  aria-pressed={val === "allow"}
                  onClick={() => setTriStates((prev) => ({ ...prev, [key]: "allow" }))}
                  className={`px-2.5 py-1 transition-colors ${
                    val === "allow"
                      ? "bg-emerald-600 text-white dark:bg-[#059669] dark:text-white"
                      : "bg-surface text-slate-600 hover:bg-emerald-50 hover:text-emerald-700"
                  }`}
                >
                  ✓
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs text-slate-500">
        Setting every permission back to <span className="font-medium">/ (Inherit)</span> clears the override.
      </p>

      <div className="flex justify-end border-t border-slate-100 pt-3">
        <SubmitButton pendingText="Saving...">Save override</SubmitButton>
      </div>
    </form>
  );
}

export function GroupPermissionsCard({
  tenantSlug,
  groupId,
  overrides,
  roles,
  members,
}: {
  tenantSlug: string;
  groupId: string;
  overrides: GroupOverrideItem[];
  roles: GroupOverrideRoleOption[];
  members: GroupOverrideMemberOption[];
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">Group permissions ({overrides.length})</h2>
        <Dialog
          trigger="Add override"
          title="Add group permission override"
          variant="secondary"
          triggerClassName="px-3 py-1.5 text-xs"
        >
          <OverrideEditorForm
            tenantSlug={tenantSlug}
            groupId={groupId}
            roles={roles}
            members={members}
          />
        </Dialog>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Override role or member permissions just for this group (Allow / Inherit / Deny). Member overrides take
        priority over role overrides; Administrators keep full access.
      </p>

      {overrides.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No group-specific overrides yet. Workspace role defaults apply.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {overrides.map((ov) => (
            <li key={ov.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {ov.targetType === "role" ? (
                    <RolePill name={ov.targetName} color={ov.targetColor ?? "#6366f1"} />
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900">
                      <span>{ov.targetName}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        Member
                      </span>
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                  {ov.allow.length > 0 && (
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200 ring-inset">
                      +{ov.allow.length} allow
                    </span>
                  )}
                  {ov.deny.length > 0 && (
                    <span className="rounded bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700 ring-1 ring-rose-200 ring-inset">
                      -{ov.deny.length} deny
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Dialog
                  trigger="Edit"
                  title={`Edit override: ${ov.targetName}`}
                  variant="secondary"
                  triggerClassName="px-2.5 py-1 text-xs"
                >
                  <OverrideEditorForm
                    tenantSlug={tenantSlug}
                    groupId={groupId}
                    roles={roles}
                    members={members}
                    existing={ov}
                  />
                </Dialog>
                <ActionForm action={deleteGroupOverride}>
                  <input type="hidden" name="tenantSlug" value={tenantSlug} />
                  <input type="hidden" name="groupId" value={groupId} />
                  <input type="hidden" name="overrideId" value={ov.id} />
                  <ConfirmButton
                    variant="ghost"
                    className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                    message={`Remove the permission override for ${ov.targetName}?`}
                  >
                    Remove
                  </ConfirmButton>
                </ActionForm>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
