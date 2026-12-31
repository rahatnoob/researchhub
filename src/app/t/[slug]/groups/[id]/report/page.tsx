// /t/[slug]/groups/[id]/report — the group report, for the group's
// supervisor and tenant admins only. ?from=YYYY-MM-DD&to=YYYY-MM-DD
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenantAccess } from "@/lib/tenant";
import { canManageTenantGroupWithOverrides, getTenantGroup } from "@/lib/groups";
import { buildTenantReport, reportRange } from "@/lib/reports";
import { denyAccess } from "@/lib/security-log";
import { PageHeader } from "@/components/ui";
import { ReportView } from "@/components/report-view";

export const metadata = { title: "Group report" };

export default async function GroupReportPage(props: PageProps<"/t/[slug]/groups/[id]/report">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const group = await getTenantGroup(ctx.tenant.id, id);
  if (!group) notFound();
  if (!(await canManageTenantGroupWithOverrides(ctx, group))) return denyAccess(ctx.user, "view group report", ctx.tenant.id);

  const range = reportRange(await props.searchParams);
  const report = await buildTenantReport(ctx.tenant.id, [group.id], range);
  return (
    <>
      <PageHeader
        title={`Report: ${group.name}`}
        description="Progress, completed work, overdue tasks and papers."
        actions={
          <Link href={`${ctx.basePath}/groups/${group.id}`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700 print:hidden">
            ← Back to the group
          </Link>
        }
      />
      <ReportView
        report={report}
        range={range}
        basePath={ctx.basePath}
        csvBase={`/api/t/${ctx.tenant.slug}/reports/${group.id}`}
        formPath={`${ctx.basePath}/groups/${group.id}/report`}
      />
    </>
  );
}
