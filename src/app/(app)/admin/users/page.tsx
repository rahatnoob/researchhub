// =============================================================
// ADMIN → USERS  (admins only)
// Lists everyone and lets the admin change roles, disable or enable
// accounts, and reset passwords.
// =============================================================

import { asc, or } from "drizzle-orm";
import { db } from "@/db";
import { users, USER_ROLES } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { contains } from "@/lib/search";
import { textParam } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SearchBox } from "@/components/search-box";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, PageHeader, RoleBadge, formatDate } from "@/components/ui";
import { markEmailVerified, resetUserTwoStep, setUserDisabled, updateUserRole } from "./actions";
import { ResetPasswordButton } from "./reset-password";

export const metadata = { title: "Users" };

export default async function UsersPage(props: PageProps<"/admin/users">) {
  const admin = await requireRole("admin"); // anyone else is sent to /forbidden
  const q = textParam((await props.searchParams).q); // search by name or email, as you type

  const all = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      designation: users.designation,
      disabled: users.disabled,
      mustChangePassword: users.mustChangePassword,
      emailVerifiedAt: users.emailVerifiedAt,
      totpEnabledAt: users.totpEnabledAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(q ? or(contains(users.name, q), contains(users.email, q)) : undefined)
    .orderBy(asc(users.name));

  return (
    <>
      <PageHeader
        title="Users"
        description="Everyone with an account. New sign-ups join as researchers; promote supervisors here."
      />
      <div className="mb-4">
        <SearchBox label="Search users" placeholder="Search by name or email" />
      </div>
      {all.length === 0 && <EmptyState>No users match &quot;{q}&quot;.</EmptyState>}
      {all.length > 0 && (
        <Card className="relative overflow-x-auto" padding="p-0">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Designation</th>
                <th className="px-4 py-3 font-medium">Joined</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Account</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {all.map((u) => (
                <tr key={u.id} aria-label={u.name} className={u.disabled ? "bg-slate-50" : undefined}>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">{u.name}</span>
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
                          Email not verified
                        </span>
                      )}
                      {u.totpEnabledAt && (
                        <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
                          Two-step on
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{u.designation ?? "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(u.createdAt)}</td>
                  <td className="px-4 py-3">
                    {u.id === admin.id ? (
                      <span className="flex items-center gap-2">
                        <RoleBadge role={u.role} />
                        <span className="text-xs text-slate-500">(you)</span>
                      </span>
                    ) : (
                      <ActionForm
                        action={updateUserRole}
                        success={`Role saved for ${u.name}`}
                        className="flex items-center gap-2"
                      >
                        <input type="hidden" name="userId" value={u.id} />
                        <select
                          name="role"
                          defaultValue={u.role}
                          aria-label={`Role for ${u.name}`}
                          className="rounded-md border border-slate-300 bg-surface px-2 py-1.5 text-sm capitalize"
                        >
                          {USER_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <SubmitButton variant="secondary" className="px-3 py-1.5" pendingText="Saving...">
                          Save
                        </SubmitButton>
                      </ActionForm>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {u.id === admin.id ? (
                      <span className="text-xs text-slate-500">—</span>
                    ) : (
                      <div className="flex flex-wrap items-start gap-2">
                        <ActionForm
                          action={setUserDisabled}
                          success={u.disabled ? `${u.name} enabled` : `${u.name} disabled`}
                        >
                          <input type="hidden" name="userId" value={u.id} />
                          <input type="hidden" name="disabled" value={u.disabled ? "false" : "true"} />
                          {u.disabled ? (
                            <ConfirmButton
                              variant="secondary"
                              className="px-3 py-1.5"
                              message={`Enable ${u.name}'s account? They will be able to log in again.`}
                            >
                              Enable
                            </ConfirmButton>
                          ) : (
                            <ConfirmButton
                              variant="secondary"
                              className="px-3 py-1.5 text-rose-700"
                              message={`Disable ${u.name}'s account? They will be logged out everywhere and can't log in until you enable it.`}
                            >
                              Disable
                            </ConfirmButton>
                          )}
                        </ActionForm>
                        <ResetPasswordButton userId={u.id} name={u.name} />
                        {/* The form stays mounted when its button goes away, so its toast still shows */}
                        <ActionForm action={markEmailVerified}>
                          <input type="hidden" name="userId" value={u.id} />
                          {!u.emailVerifiedAt && (
                            <ConfirmButton
                              variant="secondary"
                              className="px-3 py-1.5"
                              message={`Mark ${u.email} as verified? Only do this if you know this address belongs to ${u.name}.`}
                            >
                              Mark verified
                            </ConfirmButton>
                          )}
                        </ActionForm>
                        <ActionForm action={resetUserTwoStep}>
                          <input type="hidden" name="userId" value={u.id} />
                          {u.totpEnabledAt && (
                            <ConfirmButton
                              variant="secondary"
                              className="px-3 py-1.5 text-rose-700"
                              message={`Turn off two-step login for ${u.name}? Only do this after confirming who is asking (e.g. in person). They'll be told by email.`}
                            >
                              Reset two-step
                            </ConfirmButton>
                          )}
                        </ActionForm>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
