// =============================================================
// SUBMISSIONS — papers the user can view, with status and research-area
// filters and search as you type (?q=…). Filtering runs on the server,
// always inside the groups this user may view.
//   admin  → all papers;  others → papers of groups they lead or belong to
// =============================================================

import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { db } from "@/db";
import { groupMembers, SUBMISSION_STATUSES, submissions, users, venues } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { SUBMISSION_STATUS_LABEL } from "@/lib/pipeline";
import { viewableGroupIds } from "@/lib/projects";
import { contains } from "@/lib/search";
import { getSettings } from "@/lib/settings";
import { textParam, withParams } from "@/lib/url";
import { SearchBox } from "@/components/search-box";
import { Card, EmptyState, FilterLinks, PageHeader, SubmissionStatusBadge, formatDate, primaryLinkClass } from "@/components/ui";

export const metadata = { title: "Submissions" };

type Status = (typeof SUBMISSION_STATUSES)[number];

export default async function SubmissionsPage(props: PageProps<"/submissions">) {
  const user = await requireUser();
  const searchParams = await props.searchParams;
  const status = SUBMISSION_STATUSES.find((s) => s === searchParams.status) as Status | undefined;
  const q = textParam(searchParams.q);
  const { researchAreas } = await getSettings();
  const area = researchAreas.find((a) => a === searchParams.area);

  const groupIds = await viewableGroupIds(user);
  const author = alias(users, "author");
  const list = await db
    .select({
      id: submissions.id,
      title: submissions.title,
      status: submissions.status,
      updatedAt: submissions.updatedAt,
      venue: venues.name,
      author: author.name,
    })
    .from(submissions)
    .leftJoin(venues, eq(submissions.venueId, venues.id))
    .innerJoin(author, eq(submissions.correspondingAuthorId, author.id))
    .where(
      and(
        groupIds ? inArray(submissions.groupId, groupIds) : undefined,
        status ? eq(submissions.status, status) : undefined,
        area ? eq(submissions.researchArea, area) : undefined,
        q ? contains(submissions.title, q) : undefined,
      ),
    )
    .orderBy(desc(submissions.updatedAt));

  // Anyone in a group can start a paper in it
  const [membership] = await db.select({ g: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, user.id)).limit(1);

  return (
    <>
      <PageHeader
        title="Submissions"
        description="Papers moving through internal review and on to journals and conferences."
        actions={
          membership && (
            <Link href="/submissions/new" className={primaryLinkClass}>
              New submission
            </Link>
          )
        }
      />

      <div className="mb-6 space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <FilterLinks
            label="Filter by status"
            items={[undefined, ...SUBMISSION_STATUSES].map((st) => ({
              href: withParams("/submissions", searchParams, { status: st }),
              label: st ? SUBMISSION_STATUS_LABEL[st] : "All",
              active: status === st,
            }))}
          />
          <SearchBox label="Search papers" />
        </div>
        {researchAreas.length > 0 && (
          <FilterLinks
            label="Filter by research area"
            items={[undefined, ...researchAreas].map((a) => ({
              href: withParams("/submissions", searchParams, { area: a }),
              label: a ?? "All areas",
              active: area === a,
            }))}
          />
        )}
      </div>

      {list.length === 0 ? (
        <EmptyState>
          {q ? `No papers match "${q}".` : status || area ? "No papers match these filters." : "No papers yet. Start one with “New submission”."}
        </EmptyState>
      ) : (
        <Card padding="p-0" className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Venue</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Corresponding author</th>
                <th className="px-4 py-3 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((s) => (
                <tr key={s.id}>
                  <td className="max-w-sm px-4 py-3">
                    <Link href={`/submissions/${s.id}`} className="font-medium text-slate-900 hover:text-indigo-700">
                      {s.title}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{s.venue ?? "—"}</td>
                  <td className="px-4 py-3">
                    <SubmissionStatusBadge status={s.status} />
                  </td>
                  <td className="px-4 py-3 text-slate-600">{s.author}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(s.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
