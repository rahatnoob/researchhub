// =============================================================
// /library — the reference libraries of all my groups.
// Filter by group (?group=) and search as you type (?q=). Adding,
// importing and exporting happen in each group's own library page.
// =============================================================

import Link from "next/link";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { db } from "@/db";
import { libraryReferences, researchGroups } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { viewableGroupIds } from "@/lib/projects";
import { contains } from "@/lib/search";
import { textParam, withParams } from "@/lib/url";
import { ReferenceList } from "@/components/reference-list";
import { SearchBox } from "@/components/search-box";
import { Card, FilterLinks, PageHeader } from "@/components/ui";

export const metadata = { title: "Library" };

export default async function LibraryPage(props: PageProps<"/library">) {
  const user = await requireUser();
  const params = await props.searchParams;
  const q = textParam(params.q);
  const ids = await viewableGroupIds(user); // null = admin (every group)
  const groups = await db
    .select({ id: researchGroups.id, name: researchGroups.name })
    .from(researchGroups)
    .where(ids === null ? undefined : inArray(researchGroups.id, ids.length ? ids : ["-"]))
    .orderBy(asc(researchGroups.name));
  const chosen = groups.find((g) => g.id === textParam(params.group));
  const groupFilter = chosen ? [chosen.id] : groups.map((g) => g.id);

  const refs = groupFilter.length
    ? await db
        .select({
          id: libraryReferences.id,
          citationKey: libraryReferences.citationKey,
          title: libraryReferences.title,
          authors: libraryReferences.authors,
          year: libraryReferences.year,
          venue: libraryReferences.venue,
          doi: libraryReferences.doi,
          url: libraryReferences.url,
          groupName: researchGroups.name,
        })
        .from(libraryReferences)
        .innerJoin(researchGroups, eq(libraryReferences.groupId, researchGroups.id))
        .where(
          and(
            inArray(libraryReferences.groupId, groupFilter),
            q ? or(contains(libraryReferences.title, q), contains(libraryReferences.authors, q), contains(libraryReferences.citationKey, q), contains(libraryReferences.doi, q)) : undefined,
          ),
        )
        .orderBy(asc(libraryReferences.citationKey))
        .limit(500)
    : [];

  return (
    <>
      <PageHeader title="Library" description="References shared in your research groups." />
      {groups.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-600">You aren&apos;t in a research group yet, so there&apos;s no library to show.</p>
        </Card>
      ) : (
        <>
          <div className="mb-4 space-y-3">
            <FilterLinks
              label="Filter by group"
              items={[
                { href: withParams("/library", params, { group: undefined }), label: "All my groups", active: !chosen },
                ...groups.map((g) => ({ href: withParams("/library", params, { group: g.id }), label: g.name, active: chosen?.id === g.id })),
              ]}
            />
            <div className="max-w-sm">
              <SearchBox label="Search references" placeholder="Title, author, key or DOI" />
            </div>
            <p className="text-sm text-slate-600">
              Add, import or export in a group&apos;s library:{" "}
              {groups.map((g, i) => (
                <span key={g.id}>
                  {i > 0 && " · "}
                  <Link href={`/groups/${g.id}/library`} className="font-medium text-indigo-600 hover:text-indigo-700">
                    {g.name}
                  </Link>
                </span>
              ))}
            </p>
          </div>
          <Card>
            <ReferenceList refs={refs} empty={q ? `Nothing matches "${q}".` : "No references yet."} />
          </Card>
        </>
      )}
    </>
  );
}
