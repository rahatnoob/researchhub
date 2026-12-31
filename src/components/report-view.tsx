// =============================================================
// REPORT VIEW — shared by the group report and the admin
// department report. A server component: charts are the existing SVG
// components, and the whole page prints cleanly ("Print / Save as PDF").
// =============================================================

import Link from "next/link";
import type { buildTenantReport } from "@/lib/reports";
import { DECISION_LABEL, SUBMISSION_STATUS_LABEL } from "@/lib/pipeline";
import { SUBMISSION_STATUSES } from "@/db/schema";
import { BarChart } from "./charts";
import { PrintButton } from "./print-button";
import { Button, Card, EmptyState, ProgressBar, formatDate } from "./ui";

type Report = Awaited<ReturnType<typeof buildTenantReport>>;

export function ReportView({
  report,
  range,
  basePath,
  csvBase,
  formPath,
  showGroup,
}: {
  report: Report;
  range: { fromText: string; toText: string };
  basePath: string; // e.g. /t/default
  csvBase: string; // e.g. /api/t/default/reports/<groupId>
  formPath: string;
  showGroup?: boolean;
}) {
  const s = report.summary;
  const tiles: [string, number][] = [
    ["Projects", s.projects],
    ["Members", s.members],
    ["Tasks", s.tasks],
    ["Completed in range", s.completed],
    ["Overdue now", s.overdue],
    ["Papers", s.papers],
  ];
  return (
    <div className="space-y-6">
      {/* Date range + downloads (hidden when printing) */}
      <Card className="print:hidden">
        <form action={formPath} method="get" className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="block font-medium text-slate-700">From</span>
            <input type="date" name="from" defaultValue={range.fromText} className="mt-1 rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm" />
          </label>
          <label className="text-sm">
            <span className="block font-medium text-slate-700">To</span>
            <input type="date" name="to" defaultValue={range.toText} className="mt-1 rounded-md border border-slate-300 bg-surface px-3 py-1.5 text-sm" />
          </label>
          <Button type="submit" variant="secondary" className="px-3 py-1.5">
            Show
          </Button>
          <span className="ml-auto flex flex-wrap items-center gap-3 text-sm">
            <span className="text-slate-500">Download CSV:</span>
            <a href={`${csvBase}/tasks`} className="font-medium text-indigo-600 hover:text-indigo-700" download>
              Tasks
            </a>
            <a href={`${csvBase}/submissions`} className="font-medium text-indigo-600 hover:text-indigo-700" download>
              Papers
            </a>
            <a href={`${csvBase}/members`} className="font-medium text-indigo-600 hover:text-indigo-700" download>
              Members
            </a>
            <PrintButton />
          </span>
        </form>
      </Card>
      <p className="hidden text-sm text-slate-600 print:block">
        {formatDate(new Date(`${range.fromText}T00:00:00`))} – {formatDate(new Date(`${range.toText}T00:00:00`))}
      </p>

      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Summary">
        {tiles.map(([label, n]) => (
          <li key={label} aria-label={`${label}: ${n}`} className="rounded-lg border border-slate-200 bg-surface p-4 shadow-xs">
            <div className="text-2xl font-semibold text-slate-900 tabular-nums">{n}</div>
            <div className="text-xs text-slate-500">{label}</div>
          </li>
        ))}
      </ul>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="font-semibold text-slate-900">Project progress</h2>
          {report.perProject.length === 0 ? (
            <div className="mt-3">
              <EmptyState>No projects.</EmptyState>
            </div>
          ) : (
            <ul className="mt-2 space-y-3">
              {report.perProject.map((p) => (
                <li key={p.id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <Link href={`${basePath}/projects/${p.id}`} className="truncate font-medium text-slate-800 hover:text-indigo-700">
                      {p.title}
                    </Link>
                    <span className="shrink-0 text-xs text-slate-500">
                      {showGroup && `${p.groupName} · `}
                      {p.done}/{p.total} done
                    </span>
                  </div>
                  <ProgressBar done={p.done} total={p.total} label={`${p.title} progress`} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          {report.perMember.length === 0 ? (
            <EmptyState>No members.</EmptyState>
          ) : (
            <BarChart
              title="Tasks completed per member (in range)"
              description={`${report.summary.completed} tasks were completed between the chosen dates.`}
              labels={report.perMember.map((m) => m.name)}
              series={[{ name: "Completed", values: report.perMember.map((m) => m.completed) }]}
            />
          )}
        </Card>
        <Card>
          <h2 className="font-semibold text-slate-900">Overdue tasks ({report.overdue.length})</h2>
          {report.overdue.length === 0 ? (
            <div className="mt-3">
              <EmptyState>Nothing is overdue. 🎉</EmptyState>
            </div>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100" aria-label="Overdue tasks">
              {report.overdue.map((t) => (
                <li key={t.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0">
                    <Link href={`${basePath}/tasks/${t.id}`} className="font-medium text-slate-800 hover:text-indigo-700">
                      {t.title}
                    </Link>
                    <span className="block text-xs text-slate-500">
                      {t.projectTitle} · {t.assigneeName ?? "Unassigned"}
                    </span>
                  </span>
                  <span className="text-xs font-medium text-rose-600">Due {formatDate(t.dueDate!)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <BarChart
            title="Papers by stage"
            description={`${report.summary.papers} papers in total.`}
            labels={SUBMISSION_STATUSES.map((st) => SUBMISSION_STATUS_LABEL[st])}
            series={[{ name: "Papers", values: SUBMISSION_STATUSES.map((st) => report.papersByStage.filter((p) => p.status === st).length) }]}
          />
          <h3 className="mt-6 text-sm font-semibold text-slate-900">Recent decisions (in range)</h3>
          {report.decisions.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No decisions in this period.</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 text-sm" aria-label="Recent decisions">
              {report.decisions.map((d, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="min-w-0 text-slate-800">
                    {d.title}
                    <span className="block text-xs text-slate-500">
                      {d.venue ?? "No venue"} · round {d.round}
                    </span>
                  </span>
                  <span className="text-xs text-slate-600">
                    {DECISION_LABEL[d.decision]} · {formatDate(d.receivedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
