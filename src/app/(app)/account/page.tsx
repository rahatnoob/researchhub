// =============================================================
// MY ACCOUNT — /account (opened from the user box in the sidebar)
// Edit your name and designation, change your password, and log
// out of every other device. After an admin password reset, every
// page sends you here until you choose a new password.
// =============================================================

import Link from "next/link";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { pushSubscriptions, sessions, users } from "@/db/schema";
import { KIND_LABELS, NOTIFY_KINDS, wantsEmail, wantsPush } from "@/lib/notify-prefs";
import { getTheme } from "@/lib/theme";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { CalendarFeedControls, NotificationPrefsForm, PushControls } from "./preferences";
import { requireUser } from "@/lib/auth";
import { deviceLabel } from "@/lib/devices";
import { emailEnabled, pushMode, totpAvailable } from "@/lib/config";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { SubmitButton } from "@/components/submit-button";
import { Card, EmptyState, PageHeader, RoleBadge, formatDate } from "@/components/ui";
import { ChangeEmailForm, LogoutEverywhereForm, PasswordForm, ProfileForm } from "./account-forms";
import { logoutDevice, logoutOtherDevices, removePushDevice } from "./actions";

export const metadata = { title: "My account" };

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const user = await requireUser({ allowPasswordChange: true });
  const emailChanged = (await searchParams)["email-changed"] === "1";
  // This user's active devices, newest activity first
  const devices = await db
    .select({ id: sessions.id, label: sessions.deviceLabel, ip: sessions.ip, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)))
    .orderBy(desc(sessions.lastSeenAt))
    .limit(20);
  const others = devices.filter((d) => d.id !== user.sessionId);
  // Preferences, push devices and the theme (run together)
  const [[prefs], pushDevices, theme] = await Promise.all([
    db
      .select({ notifyPrefs: users.notifyPrefs, digest: users.digestFrequency, calendarTokenHash: users.calendarTokenHash })
      .from(users)
      .where(eq(users.id, user.id)),
    db
      .select({ id: pushSubscriptions.id, userAgent: pushSubscriptions.userAgent, createdAt: pushSubscriptions.createdAt })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, user.id)),
    getTheme(),
  ]);
  const pushAvailable = pushMode() !== "off";

  return (
    <>
      <PageHeader title="My account" description={user.email} actions={<RoleBadge role={user.role} />} />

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
          <ProfileForm name={user.name} designation={user.designation ?? ""} />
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
              We&apos;ll send a link to the new address. Your email changes only when you open it and confirm, logged in to this account.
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
        <Card>
          <h2 id="calendar" className="scroll-mt-4 font-semibold text-slate-900">Calendar feed</h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">
            A private link that shows your deadlines in Google Calendar, Outlook or your phone. Anyone with the link can see them, so keep
            it secret. {prefs?.calendarTokenHash ? "A link is active." : "No link yet."}
          </p>
          <CalendarFeedControls active={!!prefs?.calendarTokenHash} />
          <details className="mt-4 text-sm text-slate-600">
            <summary className="cursor-pointer font-medium text-slate-700">Add to Google Calendar</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Make your link above and copy it.</li>
              <li>On a computer, open Google Calendar. Next to &quot;Other calendars&quot;, click <strong>+</strong> → <strong>From URL</strong>.</li>
              <li>Paste the link and click <strong>Add calendar</strong>. It shows on your phone too.</li>
              <li>Google refreshes it every few hours, so new deadlines appear by themselves.</li>
            </ol>
          </details>
        </Card>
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
        {pushAvailable && (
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
