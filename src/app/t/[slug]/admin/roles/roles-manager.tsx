"use client";

import { useActionState, useState } from "react";
import {
  PERMISSION_CATEGORIES,
  PERMISSION_META,
  ROLE_COLOR_SWATCHES,
  canManageRolePosition,
  type PermissionKey,
} from "@/lib/permissions";
import type { FormState } from "@/lib/form-state";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { useResultToast } from "@/components/toast";
import { Button, Card, Field, FormMessage, RolePill, cn } from "@/components/ui";
import { createRole, deleteRole, moveRolePosition, toggleRoleMember, updateRole } from "./actions";

export type RoleItem = {
  id: string;
  name: string;
  description: string | null;
  color: string;
  position: number;
  isDefault: boolean;
  permissions: PermissionKey[];
  memberIds: string[];
};

export type WorkspaceMemberItem = {
  id: string;
  name: string;
  email: string;
  disabled: boolean;
  highestPosition: number;
  isAdmin: boolean;
};

type EditorTab = "display" | "permissions" | "members";

export function RolesManager({
  tenantSlug,
  roles,
  members,
  actorIsAdmin,
  actorHighestPosition,
  actorPermissions,
}: {
  tenantSlug: string;
  roles: RoleItem[];
  members: WorkspaceMemberItem[];
  actorIsAdmin: boolean;
  actorHighestPosition: number;
  actorPermissions: PermissionKey[];
}) {
  const [selectedId, setSelectedId] = useState<string>(roles[0]?.id ?? "");
  const [creating, setCreating] = useState(false);
  const [tab, setTab] = useState<EditorTab>("display");
  const [memberSearch, setMemberSearch] = useState("");

  const actorPermSet = new Set<PermissionKey>(actorPermissions);
  const selectedRole = roles.find((r) => r.id === selectedId) ?? roles[0];
  const nonDefaultRoles = roles.filter((r) => !r.isDefault);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left column: Discord-style role hierarchy list */}
      <div className="lg:col-span-4">
        <Card padding="p-3">
          <div className="mb-3 flex items-center justify-between gap-2 px-1">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Roles ({roles.length})</h2>
              <p className="text-xs text-slate-500">Higher roles take priority in hierarchy.</p>
            </div>
            <Button
              type="button"
              className="px-3 py-1.5 text-xs"
              onClick={() => setCreating(true)}
            >
              + New role
            </Button>
          </div>

          <ul className="space-y-1" aria-label="Workspace roles">
            {roles.map((role) => {
              const active = !creating && selectedRole?.id === role.id;
              const nonDefIdx = nonDefaultRoles.findIndex((r) => r.id === role.id);
              const canMoveUp =
                !role.isDefault &&
                nonDefIdx > 0 &&
                canManageRolePosition({
                  isAdmin: actorIsAdmin,
                  highestPosition: actorHighestPosition,
                  targetPosition: role.position,
                }) &&
                canManageRolePosition({
                  isAdmin: actorIsAdmin,
                  highestPosition: actorHighestPosition,
                  targetPosition: nonDefaultRoles[nonDefIdx - 1].position,
                });
              const canMoveDown =
                !role.isDefault &&
                nonDefIdx >= 0 &&
                nonDefIdx < nonDefaultRoles.length - 1 &&
                canManageRolePosition({
                  isAdmin: actorIsAdmin,
                  highestPosition: actorHighestPosition,
                  targetPosition: role.position,
                }) &&
                canManageRolePosition({
                  isAdmin: actorIsAdmin,
                  highestPosition: actorHighestPosition,
                  targetPosition: nonDefaultRoles[nonDefIdx + 1].position,
                });
              const count = role.isDefault ? members.length : role.memberIds.length;

              return (
                <li
                  key={role.id}
                  className={cn(
                    "group flex items-center justify-between gap-2 rounded-md px-2.5 py-2 transition-colors",
                    active ? "bg-indigo-50 ring-1 ring-indigo-200" : "hover:bg-slate-50",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setCreating(false);
                      setSelectedId(role.id);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span
                      aria-hidden
                      className="size-3 shrink-0 rounded-full"
                      style={{ backgroundColor: role.color }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-900">
                        {role.name}
                        {role.isDefault && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            @everyone
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-slate-500">
                        {count} {count === 1 ? "member" : "members"}
                        {role.permissions.includes("administrator") ? " · Admin" : ` · ${role.permissions.length} perms`}
                      </span>
                    </span>
                  </button>

                  {!role.isDefault && (canMoveUp || canMoveDown) && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <ActionForm action={moveRolePosition}>
                        <input type="hidden" name="tenantSlug" value={tenantSlug} />
                        <input type="hidden" name="roleId" value={role.id} />
                        <input type="hidden" name="direction" value="up" />
                        <button
                          type="submit"
                          disabled={!canMoveUp}
                          aria-label={`Move ${role.name} up`}
                          title="Move higher"
                          className="rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-30"
                        >
                          ↑
                        </button>
                      </ActionForm>
                      <ActionForm action={moveRolePosition}>
                        <input type="hidden" name="tenantSlug" value={tenantSlug} />
                        <input type="hidden" name="roleId" value={role.id} />
                        <input type="hidden" name="direction" value="down" />
                        <button
                          type="submit"
                          disabled={!canMoveDown}
                          aria-label={`Move ${role.name} down`}
                          title="Move lower"
                          className="rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-30"
                        >
                          ↓
                        </button>
                      </ActionForm>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      {/* Right column: Create form OR Selected Role editor */}
      <div className="lg:col-span-8">
        {creating ? (
          <CreateRolePanel
            tenantSlug={tenantSlug}
            actorPermSet={actorPermSet}
            onCancel={() => setCreating(false)}
            onCreated={(newRoleId) => {
              setCreating(false);
              if (newRoleId) setSelectedId(newRoleId);
            }}
          />
        ) : selectedRole ? (
          <RoleEditorPanel
            key={selectedRole.id + ":" + selectedRole.permissions.join(",") + ":" + selectedRole.color + ":" + selectedRole.name}
            tenantSlug={tenantSlug}
            role={selectedRole}
            members={members}
            tab={tab}
            setTab={setTab}
            memberSearch={memberSearch}
            setMemberSearch={setMemberSearch}
            actorIsAdmin={actorIsAdmin}
            actorHighestPosition={actorHighestPosition}
            actorPermSet={actorPermSet}
            onDeleted={() => setSelectedId(roles.find((r) => r.id !== selectedRole.id)?.id ?? "")}
          />
        ) : null}
      </div>
    </div>
  );
}

function CreateRolePanel({
  tenantSlug,
  actorPermSet,
  onCancel,
  onCreated,
}: {
  tenantSlug: string;
  actorPermSet: Set<PermissionKey>;
  onCancel: () => void;
  onCreated: (roleId?: string) => void;
}) {
  const [color, setColor] = useState<string>(ROLE_COLOR_SWATCHES[0]);
  const [namePreview, setNamePreview] = useState("New role");
  const [state, formAction, pending] = useActionState<FormState, FormData>(async (prev, fd) => {
    const res = await createRole(prev, fd);
    if (res?.success) {
      onCreated(res.values?.roleId);
    }
    return res;
  }, undefined);
  useResultToast(state, { inlineErrors: true });

  return (
    <Card>
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Create a new role</h2>
          <p className="text-xs text-slate-500">Pick a name, badge color, and the permissions members with this role receive.</p>
        </div>
        <Button type="button" variant="secondary" className="px-3 py-1.5 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      </div>

      <form action={formAction} className="space-y-5">
        <input type="hidden" name="tenantSlug" value={tenantSlug} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Role name"
            name="name"
            placeholder="e.g. SLR Reviewer, Venue Curator"
            defaultValue={state?.values?.name}
            errors={state?.errors?.name}
            onChange={(e) => setNamePreview(e.target.value || "New role")}
            required
          />
          <Field
            label="Description (optional)"
            name="description"
            placeholder="What people with this role handle"
            defaultValue={state?.values?.description}
            errors={state?.errors?.description}
          />
        </div>

        <ColorPicker color={color} setColor={setColor} previewName={namePreview} errors={state?.errors?.color} />

        <div className="border-t border-slate-200 pt-4">
          <h3 className="mb-3 text-sm font-semibold text-slate-900">Permissions</h3>
          <PermissionCheckboxes
            defaultSelected={new Set()}
            isDefaultRole={false}
            actorPermSet={actorPermSet}
            readOnly={false}
          />
        </div>

        {state?.message && <FormMessage error={state.message} />}

        <div className="flex items-center gap-3 border-t border-slate-200 pt-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Creating..." : "Create role"}
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function RoleEditorPanel({
  tenantSlug,
  role,
  members,
  tab,
  setTab,
  memberSearch,
  setMemberSearch,
  actorIsAdmin,
  actorHighestPosition,
  actorPermSet,
  onDeleted,
}: {
  tenantSlug: string;
  role: RoleItem;
  members: WorkspaceMemberItem[];
  tab: EditorTab;
  setTab: (t: EditorTab) => void;
  memberSearch: string;
  setMemberSearch: (q: string) => void;
  actorIsAdmin: boolean;
  actorHighestPosition: number;
  actorPermSet: Set<PermissionKey>;
  onDeleted: () => void;
}) {
  const canEdit = canManageRolePosition({
    isAdmin: actorIsAdmin,
    highestPosition: actorHighestPosition,
    targetPosition: role.position,
    isTargetDefault: role.isDefault,
  });

  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? "");
  const [color, setColor] = useState(role.color);
  const [selectedPerms, setSelectedPerms] = useState<Set<PermissionKey>>(() => new Set(role.permissions));

  const [state, formAction, pending] = useActionState(updateRole, undefined);
  useResultToast(state, { inlineErrors: true });

  const memberSet = new Set(role.memberIds);
  const filteredMembers = members.filter((m) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q);
  });

  function togglePerm(key: PermissionKey) {
    setSelectedPerms((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-2.5">
          <RolePill name={name || role.name} color={color} />
          {role.isDefault && (
            <span className="text-xs text-slate-500">Default @everyone role · inherited by all members</span>
          )}
        </div>
        <div className="flex gap-1 rounded-md bg-slate-100 p-1 text-xs font-medium" role="tablist" aria-label="Role editor sections">
          {(
            [
              ["display", "Display"],
              ["permissions", `Permissions (${selectedPerms.size})`],
              ["members", `Members (${role.isDefault ? members.length : role.memberIds.length})`],
            ] as [EditorTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={cn(
                "rounded px-3 py-1.5 transition-colors",
                tab === key ? "bg-surface text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!canEdit && (
        <div className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200 ring-inset">
          This role sits at or above your highest role in the hierarchy, so you can inspect it but cannot edit or assign it.
        </div>
      )}

      {/* Display + Permissions share one form so editing either tab saves everything cleanly */}
      {tab !== "members" && (
        <form action={formAction} className="space-y-5">
          <input type="hidden" name="tenantSlug" value={tenantSlug} />
          <input type="hidden" name="roleId" value={role.id} />
          {/* Always serialize current display + permission state regardless of active tab */}
          <input type="hidden" name="name" value={name} />
          <input type="hidden" name="description" value={description} />
          <input type="hidden" name="color" value={color} />
          {[...selectedPerms].map((p) => (
            <input key={p} type="hidden" name="permissions" value={p} />
          ))}

          {tab === "display" && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Role name"
                  id="edit-role-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  errors={state?.errors?.name}
                  disabled={!canEdit}
                  required
                />
                <Field
                  label="Description"
                  id="edit-role-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  errors={state?.errors?.description}
                  disabled={!canEdit}
                  placeholder="Optional summary of responsibilities"
                />
              </div>

              <ColorPicker
                color={color}
                setColor={setColor}
                previewName={name || role.name}
                errors={state?.errors?.color}
                disabled={!canEdit}
                standalone
              />
            </div>
          )}

          {tab === "permissions" && (
            <PermissionCheckboxes
              defaultSelected={selectedPerms}
              controlled
              onToggle={togglePerm}
              isDefaultRole={role.isDefault}
              actorPermSet={actorPermSet}
              readOnly={!canEdit}
            />
          )}

          {state?.message && <FormMessage error={state.message} />}

          {canEdit && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <Button type="submit" disabled={pending}>
                {pending ? "Saving..." : "Save changes"}
              </Button>
            </div>
          )}
        </form>
      )}

      {tab === "display" && canEdit && !role.isDefault && (
        <div className="mt-6 border-t border-rose-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-rose-700">Delete role</h3>
              <p className="text-xs text-slate-500">
                Removes &ldquo;{role.name}&rdquo; from {role.memberIds.length} member{role.memberIds.length === 1 ? "" : "s"} and clears its group overrides.
              </p>
            </div>
            <ActionForm
              action={async (fd) => {
                const res = await deleteRole(fd);
                if (res?.success) onDeleted();
                return res;
              }}
            >
              <input type="hidden" name="tenantSlug" value={tenantSlug} />
              <input type="hidden" name="roleId" value={role.id} />
              <ConfirmButton
                variant="danger"
                className="px-3 py-1.5 text-xs"
                message={`Delete the "${role.name}" role? Members will keep their other roles and @everyone permissions.`}
              >
                Delete role
              </ConfirmButton>
            </ActionForm>
          </div>
        </div>
      )}

      {tab === "members" && (
        <div className="space-y-4">
          {role.isDefault ? (
            <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
              Every active member in this workspace automatically inherits <strong>{role.name}</strong> (@everyone) as their baseline role.
            </p>
          ) : (
            <>
              <input
                type="search"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Filter members by name or email..."
                aria-label="Filter role members"
                className="block w-full max-w-sm rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:-outline-offset-1 focus:outline-indigo-600"
              />
              <ul className="divide-y divide-slate-100">
                {filteredMembers.map((m) => {
                  const hasRole = memberSet.has(m.id);
                  const canTouchMember =
                    canEdit &&
                    (actorIsAdmin
                      ? m.highestPosition <= actorHighestPosition
                      : !m.isAdmin && m.highestPosition < actorHighestPosition);
                  return (
                    <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-slate-900">{m.name}</span>
                          {hasRole && <RolePill name={role.name} color={role.color} />}
                          {m.disabled && (
                            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                              Disabled
                            </span>
                          )}
                        </div>
                        <div className="truncate text-xs text-slate-500">{m.email}</div>
                      </div>
                      {canTouchMember && (
                        <ActionForm action={toggleRoleMember}>
                          <input type="hidden" name="tenantSlug" value={tenantSlug} />
                          <input type="hidden" name="roleId" value={role.id} />
                          <input type="hidden" name="userId" value={m.id} />
                          <input type="hidden" name="assign" value={hasRole ? "false" : "true"} />
                          <SubmitButton
                            variant={hasRole ? "secondary" : "primary"}
                            className="px-3 py-1 text-xs"
                            pendingText="..."
                          >
                            {hasRole ? "Remove" : "Assign"}
                          </SubmitButton>
                        </ActionForm>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function ColorPicker({
  color,
  setColor,
  previewName,
  errors,
  disabled,
  standalone,
}: {
  color: string;
  setColor: (c: string) => void;
  previewName: string;
  errors?: string[];
  disabled?: boolean;
  standalone?: boolean;
}) {
  return (
    <div>
      <span className="block text-sm font-medium text-slate-700">Role colour</span>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {ROLE_COLOR_SWATCHES.map((swatch) => (
          <button
            key={swatch}
            type="button"
            disabled={disabled}
            onClick={() => setColor(swatch)}
            aria-label={`Color ${swatch}`}
            className={cn(
              "size-7 rounded-full border-2 transition-transform hover:scale-105 disabled:opacity-50",
              color.toLowerCase() === swatch ? "border-slate-900 ring-2 ring-indigo-500 ring-offset-1" : "border-transparent",
            )}
            style={{ backgroundColor: swatch }}
          />
        ))}
        <input
          type="text"
          name={standalone ? undefined : "color"}
          value={color}
          onChange={(e) => setColor(e.target.value)}
          disabled={disabled}
          aria-label="Custom role color hex"
          placeholder="#6366f1"
          className="w-24 rounded-md border border-slate-300 bg-surface px-2.5 py-1 font-mono text-xs text-slate-900"
        />
        <span className="ml-2 text-xs text-slate-500">Preview:</span>
        <RolePill name={previewName} color={color} />
      </div>
      {errors?.length ? <p className="mt-1 text-xs text-rose-600">{errors[0]}</p> : null}
    </div>
  );
}

function PermissionCheckboxes({
  defaultSelected,
  controlled,
  onToggle,
  isDefaultRole,
  actorPermSet,
  readOnly,
}: {
  defaultSelected: Set<PermissionKey>;
  controlled?: boolean;
  onToggle?: (key: PermissionKey) => void;
  isDefaultRole: boolean;
  actorPermSet: Set<PermissionKey>;
  readOnly: boolean;
}) {
  const actorIsAdmin = actorPermSet.has("administrator");

  return (
    <div className="space-y-5">
      {PERMISSION_CATEGORIES.map((cat) => {
        const items = Object.values(PERMISSION_META).filter((p) => p.category === cat.key);
        return (
          <div key={cat.key} className="space-y-2">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{cat.label}</h4>
              <p className="text-xs text-slate-500">{cat.description}</p>
            </div>
            <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
              {items.map((perm) => {
                const checked = defaultSelected.has(perm.key);
                const forbiddenForDefault = isDefaultRole && perm.key === "administrator";
                const actorLacks = !actorIsAdmin && (perm.key === "administrator" || !actorPermSet.has(perm.key));
                const disabled = readOnly || forbiddenForDefault || (!checked && actorLacks);
                return (
                  <label
                    key={perm.key}
                    className={cn(
                      "flex items-start justify-between gap-4 px-3.5 py-2.5 text-sm",
                      disabled ? "cursor-not-allowed opacity-65" : "cursor-pointer hover:bg-slate-50",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                        {perm.label}
                        {perm.dangerous && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-amber-200 ring-inset">
                            Privileged
                          </span>
                        )}
                        {perm.groupOverridable && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                            Group-overridable
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-500">{perm.description}</span>
                    </span>
                    <input
                      type="checkbox"
                      name={controlled ? undefined : "permissions"}
                      value={perm.key}
                      checked={controlled ? checked : undefined}
                      defaultChecked={controlled ? undefined : checked}
                      onChange={controlled ? () => onToggle?.(perm.key) : undefined}
                      disabled={disabled}
                      className="mt-1 size-4 shrink-0 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
