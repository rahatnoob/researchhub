// =============================================================
// TIMELINE (Gantt) — bars on a calendar strip, drawn with plain CSS
// (absolute positions inside a box), no chart library and no browser
// JavaScript: it's a server component, and the zoom is a link.
//
//   <Timeline label="Project timeline" groups={[{ title, diamond, rows }]} zoom="week" />
//
// • a group = a heading row (e.g. a milestone, with its diamond) + rows
// • a row   = a bar from `start` to `end` that links somewhere, plus
//             optional diamonds inside the row (e.g. a project's milestones)
// • a red "Today" line, and week or month zoom
// The strip scrolls sideways inside its own box on phones; the names
// column stays put.
// =============================================================

import Link from "next/link";
import { cn } from "./ui";

export type TimelineDiamond = { date: Date; label: string; done?: boolean };
export type TimelineRow = {
  id: string;
  label: string;
  href: string;
  start: Date;
  end: Date;
  barClass: string; // colour, e.g. "bg-emerald-500"
  note: string; // read out with the bar, e.g. "In progress"
  diamonds?: TimelineDiamond[];
};
export type TimelineGroup = { title: string; diamond?: TimelineDiamond; rows: TimelineRow[] };
export type TimelineZoom = "week" | "month";

const DAY = 24 * 60 * 60 * 1000;
const PX_PER_DAY: Record<TimelineZoom, number> = { week: 28, month: 8 };

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
const days = (a: Date, b: Date) => Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY);
const short = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function Timeline({ label, groups, zoom, today = new Date() }: { label: string; groups: TimelineGroup[]; zoom: TimelineZoom; today?: Date }) {
  const all = groups.flatMap((g) => [
    ...(g.diamond ? [g.diamond.date] : []),
    ...g.rows.flatMap((r) => [r.start, r.end, ...(r.diamonds ?? []).map((d) => d.date)]),
  ]);
  if (all.length === 0) return null;

  // The visible range: a little before the first date and after the last,
  // always including today, starting on a Monday (week) or the 1st (month)
  const min = new Date(Math.min(...all.map((d) => d.getTime()), today.getTime()) - 3 * DAY);
  const max = new Date(Math.max(...all.map((d) => d.getTime()), today.getTime()) + 10 * DAY);
  const from = startOfDay(zoom === "month" ? new Date(min.getFullYear(), min.getMonth(), 1) : new Date(min.getTime() - ((min.getDay() + 6) % 7) * DAY));
  const total = Math.max(days(from, max), 35);
  const px = PX_PER_DAY[zoom];
  const width = total * px;
  const x = (d: Date) => days(from, d) * px;

  // Header ticks: every Monday (week zoom) or every 1st of the month
  const ticks: { left: number; text: string }[] = [];
  for (let i = 0; i <= total; i++) {
    const d = new Date(from.getTime() + i * DAY);
    if (zoom === "week" ? d.getDay() === 1 : d.getDate() === 1) {
      ticks.push({ left: i * px, text: zoom === "week" ? short(d) : d.toLocaleDateString("en-GB", { month: "short", year: "2-digit" }) });
    }
  }
  const todayX = x(today);

  return (
    <div role="region" aria-label={label} className="overflow-x-auto rounded-lg border border-slate-200 bg-surface">
      <div className="relative" style={{ width: `calc(10rem + ${width}px)` }}>
        {/* Header */}
        <div className="sticky top-0 flex border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
          <div className="sticky left-0 z-20 w-40 shrink-0 border-r border-slate-200 bg-slate-50 px-3 py-2 font-medium">Name</div>
          <div className="relative h-8" style={{ width }}>
            {ticks.map((t) => (
              <span key={t.left} className="absolute top-2 border-l border-slate-200 pl-1 whitespace-nowrap" style={{ left: t.left }}>
                {t.text}
              </span>
            ))}
          </div>
        </div>

        {/* Grid lines + today line, behind the rows */}
        <div className="pointer-events-none absolute inset-y-0 left-40" style={{ width }} aria-hidden>
          {ticks.map((t) => (
            <span key={t.left} className="absolute inset-y-0 border-l border-slate-100" style={{ left: t.left }} />
          ))}
          {todayX >= 0 && todayX <= width && (
            <span data-testid="today-line" className="absolute inset-y-0 z-10 border-l-2 border-rose-500" style={{ left: todayX }}>
              <span className="absolute top-1 left-1 rounded bg-rose-500 px-1 text-[10px] font-medium text-white">Today</span>
            </span>
          )}
        </div>

        {groups.map((g, gi) => (
          <div key={gi}>
            {(g.title || g.diamond) && (
              <div className="flex border-b border-slate-100 bg-slate-50/60">
                <div className="sticky left-0 z-20 w-40 shrink-0 truncate border-r border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700" title={g.title}>
                  {g.title}
                </div>
                <div className="relative h-7" style={{ width }}>
                  {g.diamond && <Diamond diamond={g.diamond} left={x(g.diamond.date)} />}
                </div>
              </div>
            )}
            {g.rows.length === 0 && (
              <div className="flex border-b border-slate-100">
                <div className="sticky left-0 z-20 w-40 shrink-0 border-r border-slate-200 bg-surface px-3 py-2 text-xs text-slate-400">Nothing here</div>
              </div>
            )}
            {g.rows.map((r) => {
              const left = x(r.start);
              const barWidth = Math.max((days(r.start, r.end) + 1) * px, px);
              return (
                <div key={r.id} className="flex border-b border-slate-100">
                  <div className="sticky left-0 z-20 w-40 shrink-0 truncate border-r border-slate-200 bg-surface px-3 py-2 text-sm text-slate-700" title={r.label}>
                    {r.label}
                  </div>
                  <div className="relative h-9" style={{ width }}>
                    <Link
                      href={r.href}
                      data-timeline-bar
                      aria-label={`${r.label}: ${short(r.start)} to ${short(r.end)}, ${r.note}`}
                      title={`${r.label} (${short(r.start)} – ${short(r.end)}, ${r.note})`}
                      className={cn("absolute top-2 z-10 h-5 truncate rounded px-1.5 text-[11px] leading-5 font-medium text-white hover:brightness-110", r.barClass)}
                      style={{ left, width: barWidth }}
                    >
                      {barWidth > 60 ? r.label : ""}
                    </Link>
                    {r.diamonds?.map((d, i) => <Diamond key={i} diamond={d} left={x(d.date)} />)}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function Diamond({ diamond, left }: { diamond: TimelineDiamond; left: number }) {
  return (
    <span
      role="img"
      data-timeline-milestone
      aria-label={`Milestone ${diamond.label}, ${short(diamond.date)}${diamond.done ? ", completed" : ""}`}
      title={`${diamond.label} (${short(diamond.date)})`}
      className={cn("absolute top-1/2 z-10 size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 ring-2 ring-surface", diamond.done ? "bg-emerald-500" : "bg-indigo-600")}
      style={{ left }}
    />
  );
}

// The same colours as the status badges, for task bars
export const TASK_BAR_CLASS: Record<string, string> = {
  todo: "bg-slate-400",
  in_progress: "bg-sky-500",
  in_review: "bg-amber-500",
  done: "bg-emerald-500",
};
