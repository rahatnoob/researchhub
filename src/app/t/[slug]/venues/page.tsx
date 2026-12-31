import Link from "next/link";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { submissions, venues } from "@/db/schema";
import { contains } from "@/lib/search";
import { VENUE_REVIEW_POLICY_LABELS } from "@/lib/review-synthesis";
import { labelFor } from "@/lib/settings";
import { hasTenantPermission, requireTenantAccess } from "@/lib/tenant";
import { textParam, withParams } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog } from "@/components/dialog";
import { SearchBox } from "@/components/search-box";
import { Card, DeadlineLabel, EmptyState, FilterLinks, PageHeader, cn } from "@/components/ui";
import { deleteVenue } from "./actions";
import { VenueForm } from "./venue-form";

export const metadata = { title: "Venues" };

export default async function VenuesPage(props: PageProps<"/t/[slug]/venues">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const searchParams = await props.searchParams;
  const settings = ctx.tenant;
  const type = settings.venueTypes.find((t) => t === searchParams.type);
  const q = textParam(searchParams.q);
  const canManage = hasTenantPermission(ctx, "manage_venues");

  const list = await db
    .select()
    .from(venues)
    .where(and(eq(venues.tenantId, ctx.tenant.id), type ? eq(venues.type, type) : undefined, q ? contains(venues.name, q) : undefined))
    .orderBy(asc(venues.name));
  const used = list.length
    ? await db
        .select({ venueId: submissions.venueId, n: count() })
        .from(submissions)
        .where(and(eq(submissions.tenantId, ctx.tenant.id), inArray(submissions.venueId, list.map((v) => v.id))))
        .groupBy(submissions.venueId)
    : [];
  const usedBy = new Map(used.map((u) => [u.venueId, u.n]));
  const now = new Date();
  const typeOptions = settings.venueTypes.map((t) => ({ value: t, label: labelFor(t) }));

  return (
    <>
      <PageHeader
        title="Venues"
        description="Journals, conferences and more, with their deadlines."
        actions={
          canManage && (
            <Dialog trigger="Add venue" title="Add a venue">
              <VenueForm tenantSlug={ctx.tenant.slug} types={typeOptions} />
            </Dialog>
          )
        }
      />

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterLinks
          label="Filter by type"
          items={[
            { href: withParams(`${ctx.basePath}/venues`, searchParams, { type: undefined }), label: "All", active: !type },
            ...settings.venueTypes.map((t) => ({
              href: withParams(`${ctx.basePath}/venues`, searchParams, { type: t }),
              label: labelFor(t),
              active: type === t,
            })),
          ]}
        />
        <SearchBox label="Search venues" />
      </div>

      {list.length === 0 ? (
        <EmptyState>{q ? `No venues match "${q}".` : type ? "No venues of this type yet." : "No venues yet."}</EmptyState>
      ) : (
        <Card padding="p-0" className="relative overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Publisher</th>
                <th className="px-4 py-3 font-medium">Quartile</th>
                <th className="px-4 py-3 font-medium">Deadline</th>
                <th className="px-4 py-3 font-medium">Papers</th>
                {canManage && <th className="sr-only px-4 py-3 font-medium">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((v) => {
                const n = usedBy.get(v.id) ?? 0;
                const past = !!v.deadline && v.deadline < now;
                return (
                  <tr key={v.id} className={cn(past && "text-slate-400")}>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      <div className="flex flex-wrap items-center gap-2">
                        {v.url ? (
                          <a href={v.url} target="_blank" rel="noreferrer" className="hover:text-indigo-700">
                            {v.name}
                          </a>
                        ) : (
                          v.name
                        )}
                        {v.acceptsSystematicReviews && (
                          <span
                            title={v.methodExpectations ?? v.indexingNote ?? undefined}
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-medium",
                              v.acceptsSystematicReviews === "yes" && "bg-emerald-50 text-emerald-800",
                              v.acceptsSystematicReviews === "conditional" && "bg-amber-50 text-amber-800",
                              v.acceptsSystematicReviews === "no" && "bg-rose-50 text-rose-700",
                              v.acceptsSystematicReviews === "unknown" && "bg-slate-100 text-slate-600",
                            )}
                          >
                            {VENUE_REVIEW_POLICY_LABELS[v.acceptsSystematicReviews]}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">{labelFor(v.type)}</td>
                    <td className="px-4 py-3">{v.publisher ?? "—"}</td>
                    <td className="px-4 py-3">{v.quartile ?? "—"}</td>
                    <td className="px-4 py-3">
                      <DeadlineLabel deadline={v.deadline} warnDays={settings.deadlineWarningDays} />
                    </td>
                    <td className="px-4 py-3">{n}</td>
                    {canManage && (
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <Link href={`${ctx.basePath}/venues/${v.id}/edit`} className="rounded-md px-2 py-1 text-indigo-600 hover:bg-indigo-50">
                            Edit
                          </Link>
                          {n === 0 ? (
                            <ActionForm action={deleteVenue} success={`${v.name} deleted`}>
                              <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                              <input type="hidden" name="venueId" value={v.id} />
                              <ConfirmButton
                                variant="ghost"
                                className="px-2 py-1 text-rose-600 hover:bg-rose-50"
                                message={`Delete ${v.name}?`}
                              >
                                Delete
                              </ConfirmButton>
                            </ActionForm>
                          ) : (
                            <span className="px-2 py-1 text-xs text-slate-400" title="Papers use this venue">
                              In use
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
