import { adminCount } from "@/lib/admin-counts";
import { asc, count, eq } from "drizzle-orm";
import { db } from "@/db";
import { literatureReviews, projects, researchGroups, submissions, tenants, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import { emailMode } from "@/lib/config";
import { getPlatformSettingsCached } from "@/lib/tenant";
import { ActionForm } from "@/components/action-form";
import { SetupChecklist } from "@/components/setup-checklist";
import { SubmitButton } from "@/components/submit-button";
import { Card, PageHeader } from "@/components/ui";
import { sendPlatformTestEmail } from "./actions";
import { TenantModeForm } from "./tenant-mode-form";

export const metadata = { title: "Platform overview" };

export default async function PlatformOverviewPage() {
  await requireSuperAdmin();

  const [
    [totalTenants],
    [activeTenants],
    [suspendedTenants],
    [totalUsers],
    [disabledUsers],
    [totalGroups],
    [totalProjects],
    [totalSubmissions],
    [totalReviews],
    settings,
    activeTenantList,
  ] = await Promise.all([
    db.select({ n: count() }).from(tenants),
    db.select({ n: count() }).from(tenants).where(eq(tenants.status, "active")),
    db.select({ n: count() }).from(tenants).where(eq(tenants.status, "suspended")),
    db.select({ n: count() }).from(users),
    db.select({ n: count() }).from(users).where(eq(users.disabled, true)),
    db.select({ n: count() }).from(researchGroups),
    db.select({ n: count() }).from(projects),
    db.select({ n: count() }).from(submissions),
    db.select({ n: count() }).from(literatureReviews),
    getPlatformSettingsCached(),
    db
      .select({ admins: adminCount, id: tenants.id, slug: tenants.slug, name: tenants.name })
      .from(tenants)
      .where(eq(tenants.status, "active"))
      .orderBy(asc(tenants.name)),
  ]);

  const stats: [string, number, string?][] = [
    ["Workspaces", totalTenants.n, `${activeTenants.n} active · ${suspendedTenants.n} suspended`],
    ["Global users", totalUsers.n, `${disabledUsers.n} disabled`],
    ["Research groups", totalGroups.n],
    ["Projects", totalProjects.n],
    ["Submissions", totalSubmissions.n],
    ["Reviews (SLR)", totalReviews.n],
  ];

  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Aggregate health and infrastructure status. Private workspace manuscripts and tasks are never exposed here."
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        {stats.map(([label, value, sub]) => (
          <Card key={label}>
            <div className="text-3xl font-semibold text-slate-900 tabular-nums">{value}</div>
            <div className="mt-1 text-sm text-slate-500">{label}</div>
            {sub && <div className="mt-0.5 text-xs text-slate-400">{sub}</div>}
          </Card>
        ))}
      </div>

      <div className="mt-6 max-w-2xl space-y-6">
        <Card>
          <h2 className="mb-1 font-semibold text-slate-900">Tenancy &amp; workspace mode</h2>
          <p className="mb-4 text-sm text-slate-600">
            Toggle between multi-tenant and single-tenant operation, or control whether users can create new workspaces.
          </p>
          <TenantModeForm settings={settings} activeTenants={activeTenantList} />
        </Card>
        <SetupChecklist />
        <Card>
          <h2 className="font-semibold text-slate-900">Send test email</h2>
          <p className="mt-1 mb-4 text-sm text-slate-600">
            {emailMode() === "smtp"
              ? "Sends a short email to your own address, to verify SMTP settings."
              : emailMode() === "outbox"
                ? "Email is in outbox mode (development): the test email is saved, not sent."
                : "Email is not configured, so nothing can be sent."}
          </p>
          <ActionForm action={sendPlatformTestEmail}>
            <SubmitButton variant="secondary" pendingText="Sending..." disabled={emailMode() === "off"}>
              Send test email
            </SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
