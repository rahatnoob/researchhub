import Link from "next/link";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { pushSubscriptions, sessions, users } from "@/db/schema";
import { KIND_LABELS, NOTIFY_KINDS, wantsEmail, wantsPush } from "@/lib/notify-prefs";
import { getTheme } from "@/lib/theme";
import { getPlatformSettingsCached } from "@/lib/tenant";
import { getUserTenants } from "@/lib/tenant-core";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { requireUser } from "@/lib/auth";
import { deviceLabel } from "@/lib/devices";
import { emailEnabled, pushMode, totpAvailable } from "@/lib/config";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, PageHeader, RoleBadge, formatDate } from "@/components/ui";
import { ChangeEmailForm, LogoutEverywhereForm, PasswordForm, ProfileForm } from "./account-forms";
import { leaveWorkspaceAction, logoutDevice, logoutOtherDevices, removePushDevice } from "./actions";
import { NotificationPrefsForm, PushControls } from "./preferences";

export const metadata = { title: "My account" };

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const user = await requireUser({ allowPasswordChange: true });
  const emailChanged = (await searchParams)["email-changed"] === "1";

  const [devices, [prefs], pushDevices, theme, memberships, settings] = await Promise.all([
    db
      .select({ id: sessions.id, label: sessions.deviceLabel, ip: sessions.ip, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt })
      .from(sessions)
      .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)))
      .orderBy(desc(sessions.lastSeenAt))
      .limit(20),
    db
      .select({ notifyPrefs: users.notifyPrefs, digest: users.digestFrequency, department: users.department })
      .from(users)
      .where(eq(users.id, user.id)),
    db
      .select({ id: pushSubscriptions.id, userAgent: pushSubscriptions.userAgent, createdAt: pushSubscriptions.createdAt })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id)),
    getTheme(),
    getUserTenants(user.id),
    getPlatformSettingsCached(),
  ]);
  const others = devices.filter((d) => d.id !== user.sessionId);
  const pushAvailable = pushMode() !== "off";

  return (
    <>
      <PageHeader
        title="My account"
        description={user.email}
        actions={
          user.isSuperAdmin && (
            <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200 ring-inset">
              Super-admin
            </span>
          )
        }
      />

      {memberships.length>0 && !user.gate && <Link className="mb-4 inline-block text-sm font-medium text-indigo-700 underline" href="/account/zotero">Zotero storage &amp; Google Drive</Link>}

      {!user.gate && memberships.length > 0 && (
        <ul className="mb-4 space-y-1 text-sm">
          {memberships.map(({ tenant }) => (
            <li key={tenant.id}><Link className="underline" href={`/t/${tenant.slug}/storage`}>{tenant.name} Drive storage</Link></li>
          ))}
        </ul>
      )}

      {user.mustChangePassword && (
        <div role="alert" className="mb-6 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">
          An admin reset your password. Please choose a new password below before you continue.
        </div>
      )}

      {emailChanged && (
        <div role="status" className="mb-6 rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200 ring-inset">
          Your email address was changed.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 font-semibold text-slate-900">Profile</h2>
          <ProfileForm name={user.name} designation={user.designation ?? ""} department={prefs?.department ?? ""} />
        </Card>
        <Card>
          <h2 className="mb-4 font-semibold text-slate-900">Change password</h2>
          <PasswordForm />
        </Card>
        <Card>
          <h2 className="font-semibold text-slate-900">Sessions</h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">
            Lost a phone, or logged in on a shared computer? This logs you out everywhere else. You stay logged in here.
          </p>
          <LogoutEverywhereForm />
        </Card>
        {emailEnabled() && !user.mustChangePassword && (
          <Card>
            <h2 className="font-semibold text-slate-900">Change email</h2>
            <p className="mt-1 mb-4 text-sm text-slate-600">
              We&apos;ll send a link to the new address. Your email changes only when you click it.
            </p>
            <ChangeEmailForm />
          </Card>
        )}
        {totpAvailable() && (
          <Card>
            <h2 className="font-semibold text-slate-900">Two-step login</h2>
            <p className="mt-1 mb-4 text-sm text-slate-600">
              {user.totpEnabled
                ? "On. Logging in needs a code from your authenticator app."
                : "Off. Add a code from your phone to every login, so a stolen password isn't enough."}
            </p>
            <Link
              href="/account/two-step"
              className="inline-flex items-center rounded-md border border-slate-300 bg-surface px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {user.totpEnabled ? "Manage two-step login" : "Set up two-step login"}
            </Link>
          </Card>
        )}
        <Card>
          <h2 className="font-semibold text-slate-900">Appearance</h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">Light, dark, or the same as your device.</p>
          <ThemeSwitcher current={theme} className="max-w-xs text-sm" />
        </Card>
        <Card className="lg:col-span-2">
          <h2 id="calendar" className="scroll-mt-4 font-semibold text-slate-900">
            {settings.multiTenantEnabled ? "Workspaces & calendar feeds" : "Calendar feed"}
          </h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">
            {settings.multiTenantEnabled ? (
              <>
                Each workspace has its own private <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">.ics</code> calendar link, so removing access in one lab never breaks another.
              </>
            ) : (
              <>
                Subscribe to your private <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">.ics</code> calendar link from Google Calendar, Apple Calendar, or Outlook.
              </>
            )}
          </p>
          {memberships.length === 0 ? (
            <EmptyState>
              {settings.multiTenantEnabled && settings.allowSelfServeWorkspaces ? (
                <>
                  You aren&apos;t in any workspace yet.{" "}
                  <Link href="/workspaces/new" className="font-medium text-indigo-600 hover:underline">
                    Create one
                  </Link>
                  .
                </>
              ) : (
                "You aren't in a workspace yet."
              )}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {memberships.map((m) => (
                <li id={`membership-${m.tenant.id}`} key={m.tenant.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div className="flex min-w-0 items-center gap-2">
                    <Link href={`/t/${m.tenant.slug}/dashboard`} className="truncate font-medium text-slate-900 hover:text-indigo-700">
                      {m.tenant.name}
                    </Link>
                    <RoleBadge role={m.role} />
                    <span className="text-xs text-slate-500">/t/{m.tenant.slug}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Link href={`/t/${m.tenant.slug}/calendar#feed`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
                      Manage calendar feed →
                    </Link>
                    {settings.multiTenantEnabled && !user.mustChangePassword && (
                      <ActionForm action={leaveWorkspaceAction}>
                        <input type="hidden" name="tenantId" value={m.tenant.id} />
                        <ConfirmButton
                          variant="ghost"
                          className="px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                          message={`Leave ${m.tenant.name}? You'll lose access to its groups and projects until re-invited.`}
                        >
                          Leave
                        </ConfirmButton>
                      </ActionForm>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {!user.mustChangePassword && (
          <Card className="lg:col-span-2">
            <h2 className="font-semibold text-slate-900">Notifications</h2>
            <p className="mt-1 mb-4 text-sm text-slate-600">Everything always appears under the bell. Choose what also reaches you outside the app.</p>
            <NotificationPrefsForm
              kinds={NOTIFY_KINDS.map((k) => ({ key: k, label: KIND_LABELS[k], email: wantsEmail(prefs?.notifyPrefs, k), push: wantsPush(prefs?.notifyPrefs, k) }))}
              otherPush={wantsPush(prefs?.notifyPrefs, undefined)}
              digest={prefs?.digest ?? "weekly"}
              pushAvailable={pushAvailable}
            />
          </Card>
        )}
        {!user.mustChangePassword && pushAvailable && (
          <Card className="lg:col-span-2">
            <h2 className="font-semibold text-slate-900">Notifications on this device</h2>
            <p className="mt-1 mb-4 text-sm text-slate-600">Get a pop-up on this phone or computer, even when the app is closed.</p>
            <PushControls publicKey={process.env.VAPID_PUBLIC_KEY ?? ""} />
            {pushDevices.length > 0 && (
              <ul aria-label="Devices with notifications" className="mt-4 divide-y divide-slate-100">
                {pushDevices.map((d) => (
                  <li key={d.id} aria-label={deviceLabel(d.userAgent)} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-sm text-slate-700">
                      {deviceLabel(d.userAgent)} <span className="text-xs text-slate-500">· since {formatDate(d.createdAt)}</span>
                    </span>
                    <ActionForm action={removePushDevice}>
                      <input type="hidden" name="subscriptionId" value={d.id} />
                      <SubmitButton variant="secondary" className="px-3 py-1.5" pendingText="Removing...">
                        Remove
                      </SubmitButton>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        <Card className="lg:col-span-2">
          <h2 className="font-semibold text-slate-900">Your devices</h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">Where you&apos;re logged in now. Don&apos;t recognise one? Log it out and change your password.</p>
          {devices.length === 0 ? (
            <EmptyState>No devices.</EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100" aria-label="Your devices">
              {devices.map((d) => (
                <li key={d.id} aria-label={d.label ?? "Device"} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">
                      {d.label ?? "Unknown device"}
                      {d.id === user.sessionId && (
                        <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">This device</span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500">
                      IP {d.ip ?? "unknown"} · signed in {formatDate(d.createdAt)} · last active {formatDate(d.lastSeenAt)}
                    </p>
                  </div>
                  {d.id !== user.sessionId && (
                    <ActionForm action={logoutDevice}>
                      <input type="hidden" name="sessionId" value={d.id} />
                      <SubmitButton variant="secondary" className="px-3 py-1.5" pendingText="Logging out...">
                        Log out
                      </SubmitButton>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
          {others.length > 0 && (
            <ActionForm action={logoutOtherDevices} className="mt-4">
              <ConfirmButton variant="secondary" message="Log out every device except this one?">
                Log out all other devices
              </ConfirmButton>
            </ActionForm>
          )}
        </Card>
      </div>
    </>
  );
}
