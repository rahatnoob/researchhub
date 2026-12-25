// =============================================================
// VENUES — journals and conferences papers can be sent to.
// Everyone can read; admins and supervisors add, edit and delete.
// Filter with /venues?type=journal (types come from the admin settings)
// and search by name with ?q=…
// =============================================================

import Link from "next/link";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { submissions, venues } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { contains } from "@/lib/search";
import { getSettings, labelFor } from "@/lib/settings";
import { textParam, withParams } from "@/lib/url";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Dialog } from "@/components/dialog";
import { SearchBox } from "@/components/search-box";
import { Card, DeadlineLabel, EmptyState, FilterLinks, PageHeader, cn } from "@/components/ui";
import { deleteVenue } from "./actions";
import { VenueForm } from "./venue-form";

export const metadata = { title: "Venues" };

export default async function VenuesPage(props: PageProps<"/venues">) {
  const user = await requireUser();
  const searchParams = await props.searchParams;
  const settings = await getSettings();
  // Only the admin's venue types are accepted as a filter (anything else shows all)
  const type = settings.venueTypes.find((t) => t === searchParams.type);
  const q = textParam(searchParams.q);
  const canManage = user.role === "admin" || user.role === "supervisor";

  const list = await db
    .select()
    .from(venues)
    .where(and(type ? eq(venues.type, type) : undefined, q ? contains(venues.name, q) : undefined))
    .orderBy(asc(venues.name));
  const used = await db
    .select({ venueId: submissions.venueId, n: count() })
    .from(submissions)
    .where(inArray(submissions.venueId, list.map((v) => v.id)))
    .groupBy(submissions.venueId);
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
              <VenueForm types={typeOptions} />
            </Dialog>
          )
        }
      />

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterLinks
          label="Filter by type"
          items={[
            { href: withParams("/venues", searchParams, { type: undefined }), label: "All", active: !type },
            ...settings.venueTypes.map((t) => ({
              href: withParams("/venues", searchParams, { type: t }),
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
          {/* "relative" keeps the hidden "Actions" header inside this scroll box on phones */}
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Publisher</th>
                <th className="px-4 py-3 font-medium">Quartile</th>
                <th className="px-4 py-3 font-medium">Deadline</th>
                <th className="px-4 py-3 font-medium">Papers</th>
                {canManage && <th className="px-4 py-3 font-medium sr-only">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((v) => {
                const n = usedBy.get(v.id) ?? 0;
                const past = !!v.deadline && v.deadline < now;
                return (
                  <tr key={v.id} className={cn(past && "text-slate-400")}>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {v.url ? (
                        <a href={v.url} target="_blank" rel="noreferrer" className="hover:text-indigo-700">
                          {v.name}
                        </a>
                      ) : (
                        v.name
                      )}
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
                          <Link href={`/venues/${v.id}/edit`} className="rounded-md px-2 py-1 text-indigo-600 hover:bg-indigo-50">
                            Edit
                          </Link>
                          {n === 0 ? (
                            <ActionForm action={deleteVenue} success={`${v.name} deleted`}>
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
