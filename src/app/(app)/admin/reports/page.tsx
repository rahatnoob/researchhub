// /admin/reports — the department report: every group together.
import Link from "next/link";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { researchGroups } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { buildReport, reportRange } from "@/lib/reports";
import { Card, PageHeader } from "@/components/ui";
import { ReportView } from "@/components/report-view";

export const metadata = { title: "Department report" };

export default async function DepartmentReportPage(props: PageProps<"/admin/reports">) {
  await requireRole("admin");
  const range = reportRange(await props.searchParams);
  const [report, groups] = await Promise.all([
    buildReport(null, range),
    db.select({ id: researchGroups.id, name: researchGroups.name }).from(researchGroups).orderBy(asc(researchGroups.name)),
  ]);
  return (
    <>
      <PageHeader title="Department report" description="All research groups together." />
      <ReportView report={report} range={range} csvBase="/api/reports/all" formPath="/admin/reports" showGroup />
      <Card className="mt-6 print:hidden">
        <h2 className="font-semibold text-slate-900">Group reports</h2>
        {groups.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">No groups yet.</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-3 text-sm">
            {groups.map((g) => (
              <li key={g.id}>
                <Link href={`/groups/${g.id}/report?from=${range.fromText}&to=${range.toText}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                  {g.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
