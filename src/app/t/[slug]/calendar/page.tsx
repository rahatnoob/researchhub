import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { tenantMemberships } from "@/db/schema";
import { EVENT_TYPES, tenantCalendarEvents, type CalendarEvent, type EventType } from "@/lib/calendar";
import { toDateInput } from "@/lib/dates";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam, withParams } from "@/lib/url";
import { CalendarFeedControls } from "@/components/calendar-feed-controls";
import { Card, PageHeader, cn } from "@/components/ui";
import { createTenantCalendarFeed, revokeTenantCalendarFeed } from "./actions";

export const metadata = { title: "Calendar" };

const TYPE_INFO: Record<EventType, { label: string; dot: string; chip: string }> = {
  task: { label: "My tasks", dot: "bg-indigo-500", chip: "bg-indigo-50 text-indigo-800 ring-indigo-200" },
  milestone: { label: "Milestones", dot: "bg-emerald-500", chip: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  project: { label: "Project ends", dot: "bg-amber-500", chip: "bg-amber-50 text-amber-800 ring-amber-200" },
  venue: { label: "Venue deadlines", dot: "bg-rose-500", chip: "bg-rose-50 text-rose-800 ring-rose-200" },
};
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default async function CalendarPage({ params, searchParams }: PageProps<"/t/[slug]/calendar">) {
  const { slug } = await params;
  const ctx = await requireTenantAccess(slug);
  const query = await searchParams;
  const settings = ctx.tenant;

  const match = textParam(query.month, 7).match(/^(\d{4})-(\d{2})$/);
  const today = new Date();
  const first = match ? new Date(Number(match[1]), Number(match[2]) - 1, 1) : new Date(today.getFullYear(), today.getMonth(), 1);
  if (Number.isNaN(first.getTime()) || first.getFullYear() < 2000 || first.getFullYear() > 2100) {
    first.setTime(new Date(today.getFullYear(), today.getMonth(), 1).getTime());
  }
  const nextMonth = new Date(first.getFullYear(), first.getMonth() + 1, 1);
  const prevMonth = new Date(first.getFullYear(), first.getMonth() - 1, 1);

  const allTasks = query.all === "1";
  const hidden = new Set(
    textParam(query.hide, 60)
      .split(",")
      .filter((t): t is EventType => (EVENT_TYPES as readonly string[]).includes(t)),
  );
  const types = EVENT_TYPES.filter((t) => !hidden.has(t));

  const start = new Date(first);
  start.setDate(1 - ((first.getDay() - settings.weekStartsOn + 7) % 7));
  const end = new Date(nextMonth);
  end.setDate(end.getDate() + ((settings.weekStartsOn - nextMonth.getDay() + 7) % 7));

  const [events, [membership]] = await Promise.all([
    tenantCalendarEvents(ctx, { from: start, to: end, allTasks, types }),
    db
      .select({ calendarTokenHash: tenantMemberships.calendarTokenHash })
      .from(tenantMemberships)
      .where(and(eq(tenantMemberships.tenantId, ctx.tenant.id), eq(tenantMemberships.userId, ctx.user.id))),
  ]);

  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const key = toDateInput(e.date);
    byDay.set(key, [...(byDay.get(key) ?? []), e]);
  }

  const days: Date[] = [];
  for (const d = new Date(start); d < end; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  const todayKey = toDateInput(today);
  const monthName = first.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const here = (changes: Record<string, string | undefined>) => withParams(`${ctx.basePath}/calendar`, query, changes);
  const toggleType = (t: EventType) => {
    const next = new Set(hidden);
    if (next.has(t)) next.delete(t);
    else next.add(t);
    return here({ hide: [...next].join(",") || undefined });
  };
  const thisMonthEvents = events.filter((e) => e.date >= first && e.date < nextMonth);

  return (
    <div>
      <PageHeader title="Calendar" description="Due dates, milestones, project ends and venue deadlines." />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={here({ month: monthKey(prevMonth) })} className="rounded-md px-2 py-1 text-sm ring-1 ring-slate-300 ring-inset hover:bg-slate-50" aria-label="Previous month">
            ←
          </Link>
          <Link href={here({ month: undefined })} className="rounded-md px-3 py-1 text-sm font-medium ring-1 ring-slate-300 ring-inset hover:bg-slate-50">
            Today
          </Link>
          <Link href={here({ month: monthKey(nextMonth) })} className="rounded-md px-2 py-1 text-sm ring-1 ring-slate-300 ring-inset hover:bg-slate-50" aria-label="Next month">
            →
          </Link>
          <h2 className="ml-2 text-lg font-semibold text-slate-900" aria-live="polite">
            {monthName}
          </h2>
        </div>
        <nav aria-label="Show on the calendar" className="flex flex-wrap gap-2">
          {EVENT_TYPES.map((t) => (
            <Link
              key={t}
              href={toggleType(t)}
              aria-pressed={!hidden.has(t)}
              className={cn(
                "flex items-center gap-1.5 rounded-full px-3 py-1 text-sm ring-1 ring-inset",
                hidden.has(t) ? "text-slate-400 ring-slate-200 line-through" : "bg-surface text-slate-700 ring-slate-300",
              )}
            >
              <span className={cn("size-2 rounded-full", TYPE_INFO[t].dot)} aria-hidden />
              {TYPE_INFO[t].label}
            </Link>
          ))}
          <Link
            href={here({ all: allTasks ? undefined : "1" })}
            aria-pressed={allTasks}
            className={cn("rounded-full px-3 py-1 text-sm ring-1 ring-inset", allTasks ? "bg-indigo-600 text-white ring-indigo-600" : "bg-surface text-slate-700 ring-slate-300")}
          >
            All tasks in my projects
          </Link>
        </nav>
      </div>

      <Card padding="p-0" className="hidden overflow-hidden md:block">
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-xs font-medium text-slate-500">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="py-2">
              {DAY_NAMES[(settings.weekStartsOn + i) % 7]}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7" role="grid" aria-label={monthName}>
          {days.map((d) => {
            const key = toDateInput(d);
            const list = byDay.get(key) ?? [];
            const inMonth = d.getMonth() === first.getMonth();
            return (
              <div key={key} role="gridcell" aria-label={d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })} className={cn("min-h-28 border-r border-b border-slate-100 p-1.5 [&:nth-child(7n)]:border-r-0", !inMonth && "bg-slate-50/60")}>
                <div className={cn("mb-1 text-right text-xs", key === todayKey ? "font-bold text-indigo-700" : inMonth ? "text-slate-600" : "text-slate-400")}>
                  {key === todayKey ? <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-white">{d.getDate()}</span> : d.getDate()}
                </div>
                <ul className="space-y-1">
                  {list.slice(0, 4).map((e) => (
                    <li key={e.uid}>
                      <EventChip event={e} />
                    </li>
                  ))}
                  {list.length > 4 && <li className="px-1 text-xs text-slate-500">+{list.length - 4} more</li>}
                </ul>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="md:hidden">
        {thisMonthEvents.length === 0 ? (
          <Card>
            <p className="text-sm text-slate-600">Nothing this month.</p>
          </Card>
        ) : (
          <ol className="space-y-3" aria-label={`Agenda for ${monthName}`}>
            {[...new Set(thisMonthEvents.map((e) => toDateInput(e.date)))].map((key) => (
              <li key={key}>
                <h3 className={cn("mb-1 text-sm font-semibold", key === todayKey ? "text-indigo-700" : "text-slate-700")}>
                  {new Date(`${key}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}
                  {key === todayKey && " · Today"}
                </h3>
                <ul className="space-y-1">
                  {byDay.get(key)!.map((e) => (
                    <li key={e.uid}>
                      <EventChip event={e} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}
      </div>

      <Card className="mt-6 max-w-2xl">
        <h2 id="feed" className="scroll-mt-4 font-semibold text-slate-900">
          Private calendar feed ({ctx.tenant.name})
        </h2>
        <p className="mt-1 mb-4 text-sm text-slate-600">
          A private <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">.ics</code> link for this workspace only. Removing or disabling your membership immediately turns it off.{" "}
          {membership?.calendarTokenHash ? "A link is active." : "No link yet."}
        </p>
        <CalendarFeedControls
          tenantSlug={ctx.tenant.slug}
          active={!!membership?.calendarTokenHash}
          createAction={createTenantCalendarFeed}
          revokeAction={revokeTenantCalendarFeed}
        />
      </Card>
    </div>
  );
}

function EventChip({ event }: { event: CalendarEvent }) {
  const info = TYPE_INFO[event.type];
  return (
    <Link
      href={event.link}
      data-event-type={event.type}
      title={event.title}
      className={cn("block truncate rounded px-1.5 py-0.5 text-xs ring-1 ring-inset hover:brightness-95", info.chip, event.done && "line-through opacity-70")}
    >
      {event.title}
    </Link>
  );
}
