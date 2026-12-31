import { buildTenantReport, reportRange } from "@/lib/reports";
import { requireTenantPermission } from "@/lib/tenant";
import { ReportView } from "@/components/report-view";
import { PageHeader } from "@/components/ui";

export const metadata = { title: "Workspace report" };

export default async function TenantReportPage({ params, searchParams }: PageProps<"/t/[slug]/admin/reports">) {
  const { slug } = await params;
  const ctx = await requireTenantPermission(slug, "view_reports");
  const range = reportRange(await searchParams);
  const report = await buildTenantReport(ctx.tenant.id, null, range);

  return (
    <>
      <PageHeader
        title="Workspace report"
        description={`Summary across all research groups in ${ctx.tenant.name}.`}
      />
      <ReportView
        report={report}
        range={range}
        basePath={ctx.basePath}
        csvBase={`/api/t/${ctx.tenant.slug}/reports/all`}
        formPath={`${ctx.basePath}/admin/reports`}
        showGroup
      />
    </>
  );
}
