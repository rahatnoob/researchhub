import Link from "next/link";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { tenantInvites, tenantMemberRoles, tenantMemberships, users, USER_ROLES } from "@/db/schema";
import { appUrl, emailMode } from "@/lib/config";
import {
  canGrantPermissions,
  canManageRolePosition,
  canManageTargetMember,
  sanitizePermissions,
} from "@/lib/permissions";
import { getMembersRbacMap, listTenantRoles } from "@/lib/rbac";
import { contains } from "@/lib/search";
import { hasTenantPermission, requireTenantPermission } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { DirectoryControls, directoryPage, pageSize } from "@/components/directory";
import { SearchBox } from "@/components/search-box";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, PageHeader, RoleBadge, RolePill, formatDate, secondaryLinkClass } from "@/components/ui";
import {
  cancelTenantInvite,
  removeTenantMember,
  replaceInvitation,
  resendTenantInvite,
  setMemberDisabled,
  updateMemberRole,
} from "./actions";
import { BulkInvites } from "./bulk-invites";
import { EditMemberForm } from "./edit-member-form";
import { InviteMemberForm, type InviteRoleOption } from "./invite-member-form";
import { JoinLink } from "./join-link";
import { MemberRolesDialog, type AssignableRoleOption } from "./member-roles-dialog";

export const metadata = { title: "Members" };

export default async function TenantUsersPage(props: PageProps<"/t/[slug]/admin/users">) {
  const { slug } = await props.params;
  const ctx = await requireTenantPermission(slug, "manage_members");
  const params = await props.searchParams;
  const { offset } = directoryPage(params);
  const q = textParam(params.q);
  const status = textParam(params.status);
  const rawRoleParam = textParam(params.role);
  const legacyRoleFilter = USER_ROLES.find((r) => r === rawRoleParam);
  const customRoleFilterId = rawRoleParam.startsWith("role:") ? rawRoleParam.slice(5) : null;

  const joinPath = `/join/${ctx.tenant.slug}`;
  const fullJoinUrl = appUrl() ? `${appUrl()}${joinPath}` : joinPath;
  const mailOff = emailMode() === "off";
  const now = new Date();
  const actorPerms = ctx.membership.permissions ?? new Set();
  const actorIsAdmin = actorPerms.has("administrator");
  const actorHighest = ctx.membership.highestPosition ?? 0;
  const canManageRoles = hasTenantPermission(ctx, "manage_roles");

  const allRoles = await listTenantRoles(ctx.tenant.id);
  const defaultRoleRow = allRoles.find((r) => r.isDefault) ?? null;
  const nonDefaultRoles = allRoles.filter((r) => !r.isDefault);
  const roleById = new Map(allRoles.map((r) => [r.id, r]));

  // If filtering by a custom role, collect matching user IDs
  let customRoleUserIds: string[] | null = null;
  if (customRoleFilterId && roleById.has(customRoleFilterId)) {
    const matched = await db
      .select({ userId: tenantMemberRoles.userId })
      .from(tenantMemberRoles)
      .where(and(eq(tenantMemberRoles.tenantId, ctx.tenant.id), eq(tenantMemberRoles.roleId, customRoleFilterId)));
    customRoleUserIds = matched.map((m) => m.userId);
  }

  const [members, invites] = await Promise.all([
    customRoleUserIds !== null && customRoleUserIds.length === 0
      ? Promise.resolve([])
      : db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            role: tenantMemberships.role,
            designation: tenantMemberships.designation,
            department: tenantMemberships.department,
            userDesignation: users.designation,
            userDepartment: users.department,
            disabled: tenantMemberships.disabled,
            accountDisabled: users.disabled,
            joinedAt: tenantMemberships.joinedAt,
          })
          .from(tenantMemberships)
          .innerJoin(users, eq(tenantMemberships.userId, users.id))
          .where(
            and(
              eq(tenantMemberships.tenantId, ctx.tenant.id),
              legacyRoleFilter ? eq(tenantMemberships.role, legacyRoleFilter) : undefined,
              customRoleUserIds ? inArray(tenantMemberships.userId, customRoleUserIds) : undefined,
              status === "active"
                ? and(eq(users.disabled, false), eq(tenantMemberships.disabled, false))
                : status === "disabled"
                  ? eq(tenantMemberships.disabled, true)
                  : status === "unavailable"
                    ? eq(users.disabled, true)
                    : undefined,
              q ? or(contains(users.name, q), contains(users.email, q)) : undefined,
            ),
          )
          .orderBy(asc(users.name), asc(users.id))
          .limit(pageSize + 1)
          .offset(offset),
    db
      .select({
        id: tenantInvites.id,
        email: tenantInvites.email,
        role: tenantInvites.role,
        roleId: tenantInvites.roleId,
        createdAt: tenantInvites.createdAt,
        expiresAt: tenantInvites.expiresAt,
        invitedBy: users.name,
      })
      .from(tenantInvites)
      .innerJoin(users, eq(tenantInvites.invitedById, users.id))
      .where(and(eq(tenantInvites.tenantId, ctx.tenant.id), eq(tenantInvites.status, "pending")))
      .orderBy(desc(tenantInvites.createdAt)),
  ]);

  const pageMembers = members.slice(0, pageSize);
  const rbacMap = await getMembersRbacMap(
    ctx.tenant.id,
    pageMembers.map((m) => m.id),
  );

  // Build assignable role options for multi-role dialog & invites (respecting hierarchy)
  const assignableRoles: AssignableRoleOption[] = nonDefaultRoles.map((r) => {
    const perms = sanitizePermissions(r.permissions);
    const manageable =
      canManageRolePosition({
        isAdmin: actorIsAdmin,
        highestPosition: actorHighest,
        targetPosition: r.position,
      }) && canGrantPermissions(actorPerms, perms);
    return {
      id: r.id,
      name: r.name,
      color: r.color,
      description: r.description,
      manageable,
    };
  });

  // Invite options preserve exact starter keys ("researcher", "supervisor", "admin")
  // and append any custom roles as "role:<id>".
  const inviteRoleOptions: InviteRoleOption[] = [
    { value: "researcher", label: defaultRoleRow?.name ?? "Researcher" },
  ];
  const supervisorStarter = nonDefaultRoles.find((r) => r.systemKey === "supervisor");
  if (
    supervisorStarter &&
    assignableRoles.find((a) => a.id === supervisorStarter.id)?.manageable
  ) {
    inviteRoleOptions.push({ value: "supervisor", label: supervisorStarter.name });
  }
  const adminStarter = nonDefaultRoles.find((r) => r.systemKey === "admin");
  if (adminStarter && assignableRoles.find((a) => a.id === adminStarter.id)?.manageable) {
    inviteRoleOptions.push({ value: "admin", label: adminStarter.name });
  }
  for (const r of nonDefaultRoles) {
    if (r.systemKey === "supervisor" || r.systemKey === "admin") continue;
    if (assignableRoles.find((a) => a.id === r.id)?.manageable) {
      inviteRoleOptions.push({ value: `role:${r.id}`, label: r.name });
    }
  }

  // Allowed legacy presets for the quick-assign select dropdown
  const assignableLegacyRoles = USER_ROLES.filter((tier) => {
    if (tier === "researcher") return true;
    const starter = nonDefaultRoles.find((r) => r.systemKey === tier);
    if (!starter) return actorIsAdmin;
    return assignableRoles.find((a) => a.id === starter.id)?.manageable ?? false;
  });

  // Filter options for DirectoryControls (keep standard slugs + custom roles)
  const roleFilterOptions: (string | [string, string])[] = [
    ...USER_ROLES,
    ...nonDefaultRoles
      .filter((r) => !r.systemKey)
      .map((r): [string, string] => [`role:${r.id}`, r.name]),
  ];

  return (
    <>
      <PageHeader
        title="Members"
        description={`People in ${ctx.tenant.name}. Share the join link, invite by email, or assign custom roles.`}
        actions={
          canManageRoles ? (
            <Link href={`${ctx.basePath}/admin/roles`} className={secondaryLinkClass}>
              Manage roles
            </Link>
          ) : undefined
        }
      />

      <Card className="mb-6 space-y-4">
        <InviteMemberForm tenantSlug={ctx.tenant.slug} roleOptions={inviteRoleOptions} />
        <BulkInvites slug={slug} roleOptions={inviteRoleOptions} />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600">
            <span>Workspace join link:</span>
          </div>
          <JoinLink url={fullJoinUrl} />
        </div>
        {mailOff && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200 ring-inset">
            Email sending isn&apos;t configured on this site yet. Invitations are saved so invitees can join, but no email is
            sent — copy and share the join link above.
          </p>
        )}
      </Card>

      {invites.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-2 font-semibold text-slate-900">Pending invitations ({invites.length})</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {invites.map((inv) => {
              const expired = !!inv.expiresAt && inv.expiresAt < now;
              const invitedRole = inv.roleId ? roleById.get(inv.roleId) : null;
              const defaultReplaceRole =
                invitedRole && !invitedRole.systemKey && !invitedRole.isDefault
                  ? `role:${invitedRole.id}`
                  : inv.role;
              return (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{inv.email}</span>
                      {invitedRole ? (
                        <RolePill name={invitedRole.name} color={invitedRole.color} />
                      ) : (
                        <RoleBadge role={inv.role} />
                      )}
                      {expired && (
                        <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 ring-inset">
                          Expired
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      invited by {inv.invitedBy} · {formatDate(inv.createdAt)}
                      {inv.expiresAt ? ` · ${expired ? "expired" : "expires"} ${formatDate(inv.expiresAt)}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <details>
                      <summary className="cursor-pointer text-xs text-indigo-700">Edit invitation</summary>
                      <ActionForm action={replaceInvitation} className="mt-2 grid gap-2 text-xs">
                        <input type="hidden" name="tenantSlug" value={slug} />
                        <input type="hidden" name="replaceId" value={inv.id} />
                        <input
                          name="email"
                          type="email"
                          required
                          aria-label="Replacement email"
                          defaultValue={inv.email}
                          className="rounded border p-2"
                        />
                        <select
                          name="role"
                          aria-label="Replacement role"
                          defaultValue={defaultReplaceRole}
                          className="rounded border p-2"
                        >
                          {inviteRoleOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <p>The old invitation will be cancelled.</p>
                        <SubmitButton pendingText="Replacing...">Replace invitation</SubmitButton>
                      </ActionForm>
                    </details>
                    <ActionForm action={resendTenantInvite}>
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="inviteId" value={inv.id} />
                      <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs" pendingText="Refreshing...">
                        {expired ? "Refresh" : "Resend"}
                      </SubmitButton>
                    </ActionForm>
                    <ActionForm action={cancelTenantInvite}>
                      <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                      <input type="hidden" name="inviteId" value={inv.id} />
                      <ConfirmButton
                        variant="ghost"
                        className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                        message={`Cancel the invitation for ${inv.email}?`}
                      >
                        Cancel
                      </ConfirmButton>
                    </ActionForm>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <div className="mb-4 max-w-sm">
        <SearchBox label="Search members" placeholder="Search by name or email" />
      </div>

      <DirectoryControls
        path={`/t/${slug}/admin/users`}
        params={params}
        more={members.length > pageSize}
        filters={[
          ["status", "All statuses", ["active", "disabled", "unavailable"]],
          ["role", "All roles", roleFilterOptions],
        ]}
      />
      {members.length === 0 ? (
        <EmptyState>{q ? `No members match "${q}".` : status || rawRoleParam ? "No members match these filters." : "No members yet."}</EmptyState>
      ) : (
        <Card className="relative overflow-x-auto" padding="p-0">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Designation / Dept</th>
                <th className="px-4 py-3 font-medium">Joined</th>
                <th className="px-4 py-3 font-medium">Roles</th>
                <th className="px-4 py-3 font-medium">Workspace access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageMembers.map((u) => {
                const effDesignation = u.designation ?? u.userDesignation ?? "";
                const effDepartment = u.department ?? u.userDepartment ?? "";
                const memberRbac = rbacMap.get(u.id);
                const displayRoles = memberRbac?.displayRoles ?? [];
                const isSelf = u.id === ctx.user.id;
                const canManageTarget =
                  !isSelf &&
                  canManageTargetMember({
                    isAdmin: actorIsAdmin,
                    highestPosition: actorHighest,
                    targetHighestPosition: memberRbac?.highestPosition ?? 0,
                    targetIsAdmin: memberRbac?.permissions.has("administrator") ?? u.role === "admin",
                  });

                return (
                  <tr key={u.id} aria-label={u.name} className={u.disabled ? "bg-slate-50 align-top" : "align-top"}>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900">{u.name}</span>
                        {isSelf && <span className="text-xs text-slate-500">(you)</span>}
                        {u.accountDisabled && (
                          <span className="text-xs text-rose-700">Account unavailable · contact platform admin</span>
                        )}
                        {u.disabled && (
                          <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 ring-inset">
                            Disabled
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      <div>{effDesignation || "—"}</div>
                      {effDepartment && <div className="text-xs text-slate-400">{effDepartment}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{formatDate(u.joinedAt)}</td>
                    <td className="px-4 py-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {displayRoles.length > 0 ? (
                            displayRoles.map((r) => <RolePill key={r.id} name={r.name} color={r.color} />)
                          ) : (
                            <RoleBadge role={u.role} />
                          )}
                          {!u.accountDisabled && canManageRoles && (isSelf || canManageTarget) && (
                            <MemberRolesDialog
                              tenantSlug={ctx.tenant.slug}
                              userId={u.id}
                              name={u.name}
                              assignedRoleIds={memberRbac?.assignedRoleIds ?? []}
                              roles={assignableRoles}
                              defaultRole={
                                defaultRoleRow
                                  ? { name: defaultRoleRow.name, color: defaultRoleRow.color }
                                  : null
                              }
                            />
                          )}
                        </div>
                        {!u.accountDisabled && !isSelf && canManageRoles && canManageTarget && (
                          <ActionForm action={updateMemberRole} className="flex items-center gap-2">
                            <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                            <input type="hidden" name="userId" value={u.id} />
                            <select
                              name="role"
                              defaultValue={u.role}
                              aria-label={`Role for ${u.name}`}
                              className="rounded-md border border-slate-300 bg-surface px-2 py-1 text-xs"
                            >
                              {assignableLegacyRoles.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                            <SubmitButton variant="secondary" className="px-2.5 py-1 text-xs" pendingText="Saving...">
                              Save
                            </SubmitButton>
                          </ActionForm>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-start gap-2">
                        {(isSelf || canManageTarget) && (
                          <EditMemberForm
                            tenantSlug={ctx.tenant.slug}
                            userId={u.id}
                            name={u.name}
                            designation={effDesignation}
                            department={effDepartment}
                          />
                        )}
                        {canManageTarget && (
                          <>
                            {!(u.accountDisabled && u.disabled) && (
                              <ActionForm action={setMemberDisabled}>
                                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                                <input type="hidden" name="userId" value={u.id} />
                                <input type="hidden" name="disabled" value={u.disabled ? "false" : "true"} />
                                <ConfirmButton
                                  variant="secondary"
                                  className={`px-2.5 py-1 text-xs ${u.disabled ? "text-emerald-700" : "text-amber-800"}`}
                                  message={
                                    u.disabled
                                      ? `Re-enable ${u.name} in ${ctx.tenant.name}?`
                                      : `Disable ${u.name} in ${ctx.tenant.name}? Their access and calendar feed for this workspace stop immediately.`
                                  }
                                >
                                  {u.disabled ? "Enable" : "Disable"}
                                </ConfirmButton>
                              </ActionForm>
                            )}
                            <ActionForm action={removeTenantMember}>
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="userId" value={u.id} />
                              <ConfirmButton
                                variant="secondary"
                                className="px-2.5 py-1 text-xs text-rose-700"
                                message={`Remove ${u.name} from ${ctx.tenant.name}? They'll leave all groups and projects here.`}
                              >
                                Remove
                              </ConfirmButton>
                            </ActionForm>
                          </>
                        )}
                        {!isSelf && !canManageTarget && (
                          <span className="text-xs text-slate-400">Protected by role hierarchy</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <p className="mt-4 text-xs text-slate-500">
        Global account actions (password resets, 2FA resets, and platform bans) are managed by platform super-admins so
        shared accounts stay protected across workspaces.
      </p>
    </>
  );
}
