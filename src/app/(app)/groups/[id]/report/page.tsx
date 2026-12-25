// /groups/[id]/report — the group report, for the group's
// supervisor and admins only. ?from=YYYY-MM-DD&to=YYYY-MM-DD
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canManageGroup, getGroup } from "@/lib/groups";
import { buildReport, reportRange } from "@/lib/reports";
import { denyAccess } from "@/lib/security-log";
import { PageHeader } from "@/components/ui";
import { ReportView } from "@/components/report-view";

export const metadata = { title: "Group report" };

export default async function GroupReportPage(props: PageProps<"/groups/[id]/report">) {
  const user = await requireUser();
  const { id } = await props.params;
  const group = await getGroup(id);
  if (!group) notFound();
  if (!canManageGroup(user, group)) return denyAccess(user, "view group report");

  const range = reportRange(await props.searchParams);
  const report = await buildReport([group.id], range);
  return (
    <>
      <PageHeader
        title={`Report: ${group.name}`}
        description="Progress, completed work, overdue tasks and papers."
        actions={
          <Link href={`/groups/${group.id}`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700 print:hidden">
            ← Back to the group
          </Link>
        }
      />
      <ReportView report={report} range={range} csvBase={`/api/reports/${group.id}`} formPath={`/groups/${group.id}/report`} />
    </>
  );
}
