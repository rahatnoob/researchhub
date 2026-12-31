import { ManagedDriveSettings } from "@/components/drive/settings";
import { appUrl } from "@/lib/config";
import { tenantLogoUrl } from "@/lib/settings";
import { getPlatformSettingsCached, requireTenantPermission } from "@/lib/tenant";
import { timezoneOptions } from "@/lib/timezones";
import { CopyButton } from "@/components/copy-button";
import { Card, PageHeader } from "@/components/ui";
import { SettingsForm } from "./settings-form";

export const metadata = { title: "Settings" };

export default async function SettingsPage({ params, searchParams }: PageProps<"/t/[slug]/admin/settings">) {
  const { slug } = await params;
  const [ctx, platform] = await Promise.all([requireTenantPermission(slug, "manage_workspace"), getPlatformSettingsCached()]);
  const s = ctx.tenant;
  const { drive } = await searchParams;
  const joinPath = `/join/${s.slug}`;
  const fullJoinUrl = appUrl() ? `${appUrl()}${joinPath}` : joinPath;

  return (
    <>
      <PageHeader title="Settings" description={`Customize ${s.name}.`} />

      <Card className="mb-6 max-w-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-slate-600">
            <span className="font-medium text-slate-800">Join link:</span>
            <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-800 select-all">
              {fullJoinUrl}
            </code>
          </div>
          <CopyButton text={fullJoinUrl} label="Copy join link" />
        </div>
        {!platform.multiTenantEnabled && (
          <p className="mt-2 text-xs text-amber-800">
            Single-tenant mode is active: the registration policy below directly governs new sign-ups at <code>/register</code>.
          </p>
        )}
      </Card>

      <ManagedDriveSettings slug={s.slug} tenantId={s.id} userId={ctx.user.id} status={typeof drive === "string" ? drive : undefined} />

      <Card className="max-w-2xl">
        <SettingsForm
          tenantSlug={s.slug}
          timezones={timezoneOptions(s.timezone)}
          settings={{
            labName: s.name,
            labDescription: s.description ?? "",
            accentColor: s.accentColor,
            registrationMode: s.registrationMode,
            allowedDomains: s.allowedDomains.join("\n"),
            venueTypes: s.venueTypes.join("\n"),
            researchAreas: s.researchAreas.join("\n"),
            deadlineWarningDays: String(s.deadlineWarningDays),
            weekStartsOn: String(s.weekStartsOn),
            timezone: s.timezone,
            logoUrl: tenantLogoUrl(s),
          }}
        />
      </Card>
      <p className="mt-6 max-w-2xl rounded-md bg-slate-100 px-4 py-3 text-sm text-slate-600">
        <strong className="font-medium text-slate-800">Fixed on purpose:</strong> task statuses (To do, In progress, In review, Done) and
        priorities (Low, Medium, High) can&apos;t be changed here, because the review workflow, the kanban board and the permission
        rules depend on them.
      </p>
    </>
  );
}
