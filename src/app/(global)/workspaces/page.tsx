import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getAllPendingInvitesForEmail } from "@/lib/groups";
import { getPlatformSettingsCached } from "@/lib/tenant";
import { getUserTenants } from "@/lib/tenant-core";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, PageHeader, RoleBadge, primaryLinkClass } from "@/components/ui";
import {
  acceptGroupInviteAction,
  acceptTenantInviteAction,
  declineGroupInviteAction,
  declineTenantInviteAction,
} from "./actions";

export const metadata = { title: "Workspaces" };

export default async function WorkspacesPage({ searchParams }: PageProps<"/workspaces">) {
  const user = await requireUser();
  const settings = await getPlatformSettingsCached();
  if (!settings.multiTenantEnabled) redirect("/");
  const verified = (await searchParams).verified === "1";
  const [memberships, pending] = await Promise.all([getUserTenants(user.id), getAllPendingInvitesForEmail(user.email)]);
  const labs = new Map([...pending.tenantInvites, ...pending.groupInvites].map((i) => [i.tenant.id, i.tenant]));
  const hasInvites = pending.tenantInvites.length > 0 || pending.groupInvites.length > 0;

  return (
    <>
      <PageHeader
        title="Your workspaces"
        description="Choose a lab or department workspace, answer invitations, or start a new one."
        actions={
          settings.allowSelfServeWorkspaces ? (
            <Link href="/workspaces/new" className={primaryLinkClass}>
              Create workspace
            </Link>
          ) : user.isSuperAdmin ? (
            <Link href="/platform/tenants" className={primaryLinkClass}>
              Manage workspaces
            </Link>
          ) : undefined
        }
      />

      {verified && (
        <div
          role="status"
          className="mb-6 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200 ring-inset"
        >
          Your email address is verified.
        </div>
      )}

      {hasInvites && (
        <Card className="mb-6">
          <h2 className="font-semibold text-slate-900">Pending invitations</h2>
          {[...labs.values()].map((lab) => {
            const offer = pending.tenantInvites.find((i) => i.tenant.id === lab.id);
            const joined = memberships.some((m) => m.tenant.id === lab.id);
            return (
              <section key={lab.id} className="mt-4">
                <h3 className="font-medium">{lab.name}</h3>
                <ul className="mt-2 divide-y divide-slate-100">
                  {pending.tenantInvites
                    .filter((i) => i.tenant.id === lab.id)
                    .map((inv) => (
                      <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                        <div>
                          <div className="font-medium text-slate-900">
                            {inv.tenant.name} <RoleBadge role={inv.role} />
                          </div>
                          <div className="text-xs text-slate-500">
                            Workspace invite from {inv.invitedBy.name} · /t/{inv.tenant.slug}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <ActionForm action={acceptTenantInviteAction}>
                            <input type="hidden" name="inviteId" value={inv.id} />
                            <SubmitButton pendingText="Joining...">
                              {joined ? `Accept ${inv.role} role` : "Accept"}
                            </SubmitButton>
                          </ActionForm>
                          <ActionForm action={declineTenantInviteAction}>
                            <input type="hidden" name="inviteId" value={inv.id} />
                            <SubmitButton variant="secondary" pendingText="Declining...">
                              Decline
                            </SubmitButton>
                          </ActionForm>
                        </div>
                      </li>
                    ))}
                  {pending.groupInvites
                    .filter((i) => i.tenant.id === lab.id)
                    .map((inv) => (
                      <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                        <div>
                          <div className="font-medium text-slate-900">
                            {inv.group.name} <span className="text-slate-500">in {inv.tenant.name}</span>
                          </div>
                          <div className="text-xs text-slate-500">
                            Group invite from {inv.invitedBy.name}{" "}
                            {!joined && `· group alone joins ${lab.name} as researcher`}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {offer && !joined && (
                            <ActionForm action={acceptGroupInviteAction}>
                              <input type="hidden" name="inviteId" value={inv.id} />
                              <input type="hidden" name="workspaceOffer" value={offer.id} />
                              <SubmitButton pendingText="Joining...">Accept both as {offer.role}</SubmitButton>
                            </ActionForm>
                          )}
                          <ActionForm action={acceptGroupInviteAction}>
                            <input type="hidden" name="inviteId" value={inv.id} />
                            <SubmitButton pendingText="Joining...">
                              {offer && !joined ? "Group only" : "Accept"}
                            </SubmitButton>
                          </ActionForm>
                          <ActionForm action={declineGroupInviteAction}>
                            <input type="hidden" name="inviteId" value={inv.id} />
                            <SubmitButton variant="secondary" pendingText="Declining...">
                              Decline
                            </SubmitButton>
                          </ActionForm>
                        </div>
                      </li>
                    ))}
                </ul>
              </section>
            );
          })}
        </Card>
      )}

      {memberships.length === 0 ? (
        <EmptyState>
          <strong className="block">No accessible workspaces.</strong>
          <span className="my-2 block">
            Check that you signed in with the invited email. Ask the lab admin to check your membership or contact the
            platform admin if the lab is suspended.
          </span>
          {settings.allowSelfServeWorkspaces ? (
            <>
              <Link href="/workspaces/new" className="font-medium text-indigo-600 hover:underline">
                Create a workspace
              </Link>{" "}
              or open an invitation link from your lab admin.
            </>
          ) : (
            "Ask a workspace admin or platform super-admin for an invitation link."
          )}
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {memberships.map((m) => (
            <Card key={m.tenant.id} className="flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="truncate font-semibold text-slate-900">{m.tenant.name}</h2>
                  <RoleBadge role={m.role} />
                </div>
                <p className="mt-1 text-xs text-slate-500">/t/{m.tenant.slug}</p>
                {m.tenant.description && <p className="mt-2 line-clamp-2 text-sm text-slate-600">{m.tenant.description}</p>}
              </div>
              <Link className="mt-2 text-sm text-indigo-700" href={`/account#membership-${m.tenant.id}`}>
                Manage or leave workspace
              </Link>
              <Link
                href={`/t/${m.tenant.slug}/dashboard`}
                className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
              >
                Open workspace →
              </Link>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
