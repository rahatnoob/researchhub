import { DirectoryControls, directoryPage, pageSize } from "@/components/directory";
import { userImpact, describeImpact } from "@/lib/admin-counts";
import { sql, inArray, isNull, isNotNull, and, asc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { USER_ROLES, tenantMemberships, tenants, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import { contains } from "@/lib/search";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SearchBox } from "@/components/search-box";
import { Card, EmptyState, PageHeader, formatDate } from "@/components/ui";
import { markGlobalEmailVerified, resetGlobalUserTwoStep, setGlobalUserDisabled, setSuperAdmin } from "./actions";
import { ResetPasswordButton } from "./reset-password";
import { CreateUserForm, EditUserPanel } from "./user-forms";

export const metadata = { title: "Global users" };

export default async function PlatformUsersPage(props: PageProps<"/platform/users">) {
  const admin = await requireSuperAdmin();
  const params = await props.searchParams;
  const { offset } = directoryPage(params);
  const q = textParam(params.q);
  const status = textParam(params.status);

  const role = USER_ROLES.find((r) => r === params.role);
  const workspace = textParam(params.workspace);
  const [all, tenantList] = await Promise.all([
    db
      .select({
        impact: userImpact,
        sole: sql<
          string | null
        >`(select group_concat(t.name, ', ') from tenants t join tenant_memberships m on t.id=m.tenant_id
          where t.status='active' and m.user_id=users.id and m.role='admin' and m.disabled=0
          and (select count(*) from tenant_memberships a join users b on b.id=a.user_id
            where a.tenant_id=t.id and a.role='admin' and a.disabled=0 and b.disabled=0)<=1)`,
        id: users.id,
        name: users.name,
        email: users.email,
        designation: users.designation,
        department: users.department,
        isSuperAdmin: users.isSuperAdmin,
        disabled: users.disabled,
        mustChangePassword: users.mustChangePassword,
        emailVerifiedAt: users.emailVerifiedAt,
        totpEnabledAt: users.totpEnabledAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(
        and(
          q ? or(contains(users.name, q), contains(users.email, q)) : undefined,
          status === "active" || status === "disabled" ? eq(users.disabled, status === "disabled") : undefined,
          params.verification === "verified"
            ? isNotNull(users.emailVerifiedAt)
            : params.verification === "unverified"
              ? isNull(users.emailVerifiedAt)
              : undefined,
          params.role === "super-admin" ? eq(users.isSuperAdmin, true) : undefined,
          role || workspace
            ? inArray(
                users.id,
                db
                  .select({ id: tenantMemberships.userId })
                  .from(tenantMemberships)
                  .where(
                    and(
                      role ? eq(tenantMemberships.role, role) : undefined,
                      workspace ? eq(tenantMemberships.tenantId, workspace) : undefined,
                    ),
                  ),
              )
            : undefined,
        ),
      )
      .orderBy(asc(users.name), asc(users.id))
      .limit(pageSize + 1)
      .offset(offset),
    db
      .select({ id: tenants.id, slug: tenants.slug, name: tenants.name, status: tenants.status })
      .from(tenants)
      .orderBy(asc(tenants.name)),
  ]);
  const activeTenants = tenantList.filter((t) => t.status === "active");
  const memberships = await db
    .select({
      userId: tenantMemberships.userId,
      tenantId: tenants.id,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      status: tenants.status,
      role: tenantMemberships.role,
      disabled: tenantMemberships.disabled,
    })
    .from(tenantMemberships)
    .innerJoin(tenants, eq(tenantMemberships.tenantId, tenants.id))
    .where(
      inArray(
        tenantMemberships.userId,
        all.map((u) => u.id),
      ),
    );
  const wsByUser = new Map<string, typeof memberships>();
  for (const m of memberships) {
    const list = wsByUser.get(m.userId) ?? [];
    list.push(m);
    wsByUser.set(m.userId, list);
  }

  return (
    <>
      <PageHeader
        title="Global users"
        description="Provision, edit, suspend, or delete platform-wide accounts, password resets, 2FA resets, and super-admin access."
      />

      <Card className="mb-6">
        <h2 className="mb-4 font-semibold text-slate-900">Create a user</h2>
        <CreateUserForm activeTenants={activeTenants} />
      </Card>

      <div className="mb-4 max-w-sm">
        <SearchBox label="Search users" placeholder="Search by name or email" />
      </div>
      <DirectoryControls
        path="/platform/users"
        params={params}
        more={all.length > pageSize}
        filters={[
          ["status", "All statuses", ["active", "disabled"]],
          ["role", "All roles", ["super-admin", ...USER_ROLES]],
          ["verification", "Email verification", ["verified", "unverified"]],
          ["workspace", "All workspaces", tenantList.map((t) => [t.id, t.name] as [string, string])],
        ]}
      />
      {all.length === 0 ? (
        <EmptyState>{q ? `No users match "${q}".` : status || params.role || workspace || params.verification ? "No users match these filters." : "No users yet."}</EmptyState>
      ) : (
        <Card className="relative overflow-x-auto" padding="p-0">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Workspaces</th>
                <th className="px-4 py-3 font-medium">Joined</th>
                <th className="px-4 py-3 font-medium">Platform role</th>
                <th className="px-4 py-3 font-medium">Account controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {all.slice(0, pageSize).map((u) => {
                const userWorkspaces = wsByUser.get(u.id) ?? [];
                return (
                  <tr key={u.id} className={u.disabled ? "bg-slate-50 align-top" : "align-top"}>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-900">{u.name}</span>
                        {u.isSuperAdmin && (
                          <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
                            Super-admin
                          </span>
                        )}
                        {u.disabled && (
                          <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 ring-inset">
                            Disabled
                          </span>
                        )}
                        {u.mustChangePassword && (
                          <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 ring-inset">
                            Must change password
                          </span>
                        )}
                        {!u.emailVerifiedAt && (
                          <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200 ring-inset">
                            Email unverified
                          </span>
                        )}
                        {u.totpEnabledAt && (
                          <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
                            2FA on
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">{u.email}</div>
                      {(u.designation || u.department) && (
                        <div className="text-xs text-slate-400">
                          {[u.designation, u.department].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {userWorkspaces.length === 0 ? (
                        <span className="text-slate-400">None</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {userWorkspaces.map((m) => (
                            <span
                              key={m.tenantSlug}
                              className="inline-flex rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700"
                            >
                              {m.tenantName} ({m.role}
                              {m.status === "suspended" && ", suspended"}
                              {m.disabled ? ", disabled" : ""})
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{formatDate(u.createdAt)}</td>
                    <td className="px-4 py-3">
                      {u.id === admin.id ? (
                        <span className="text-xs text-slate-500">You</span>
                      ) : (
                        <ActionForm action={setSuperAdmin}>
                          <input type="hidden" name="userId" value={u.id} />
                          <input type="hidden" name="isSuperAdmin" value={u.isSuperAdmin ? "false" : "true"} />
                          <ConfirmButton
                            variant="secondary"
                            className="px-2.5 py-1 text-xs"
                            message={
                              u.isSuperAdmin
                                ? `Remove super-admin privileges from ${u.name}?`
                                : `Grant platform super-admin privileges to ${u.name}?`
                            }
                          >
                            {u.isSuperAdmin ? "Remove super-admin" : "Make super-admin"}
                          </ConfirmButton>
                        </ActionForm>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-start gap-2">
                        <EditUserPanel
                          user={{
                            id: u.id,
                            name: u.name,
                            email: u.email,
                            designation: u.designation ?? "",
                            department: u.department ?? "",
                          }}
                          activeTenants={u.disabled ? [] : activeTenants}
                          memberships={userWorkspaces}
                          blockers={[
                            u.sole && `Sole admin of ${u.sole}. Assign another admin first.`,
                            describeImpact(u.impact),
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          canDelete={u.id !== admin.id}
                        />
                        {u.id !== admin.id && (
                          <>
                            <ActionForm action={setGlobalUserDisabled}>
                              <input type="hidden" name="userId" value={u.id} />
                              <input type="hidden" name="disabled" value={u.disabled ? "false" : "true"} />
                              <ConfirmButton
                                variant="secondary"
                                className={`px-2.5 py-1 text-xs ${u.disabled ? "text-emerald-700" : "text-rose-700"}`}
                                message={
                                  u.disabled
                                    ? `Re-enable ${u.name}'s global account?`
                                    : `Disable ${u.name} globally across all workspaces?`
                                }
                              >
                                {u.disabled ? "Enable" : "Disable"}
                              </ConfirmButton>
                            </ActionForm>
                            <ResetPasswordButton userId={u.id} name={u.name} />
                            {!u.emailVerifiedAt && (
                              <ActionForm action={markGlobalEmailVerified}>
                                <input type="hidden" name="userId" value={u.id} />
                                <ConfirmButton
                                  variant="secondary"
                                  className="px-2.5 py-1 text-xs"
                                  message={`Mark ${u.email} as verified?`}
                                >
                                  Mark verified
                                </ConfirmButton>
                              </ActionForm>
                            )}
                            {u.totpEnabledAt && (
                              <ActionForm action={resetGlobalUserTwoStep}>
                                <input type="hidden" name="userId" value={u.id} />
                                <ConfirmButton
                                  variant="secondary"
                                  className="px-2.5 py-1 text-xs text-amber-800"
                                  message={`Reset two-step login for ${u.name}?`}
                                >
                                  Reset 2FA
                                </ConfirmButton>
                              </ActionForm>
                            )}
                          </>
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
    </>
  );
}
