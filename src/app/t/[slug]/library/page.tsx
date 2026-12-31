import Link from "next/link";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import {
  libraryReferences as refs,
  personalPapers as mine,
  readingLists,
  researchGroups,
  reviewStudies,
  literatureReviews,
  paperPdfs,
  readerGrants,
  studyPdfHistory,
} from "@/db/schema";
import { viewableTenantGroupIds } from "@/lib/projects";
import { contains } from "@/lib/search";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam, withParams } from "@/lib/url";
import { ReferenceList, type ReferenceItem } from "@/components/reference-list";
import { SearchBox } from "@/components/search-box";
import { Card, FilterLinks, PageHeader } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { addPersonal } from "./actions";
import { connection } from "@/lib/zotero-connection";
import { Refresh } from "./zotero/picker";
import { ZoteroImport } from "./zotero-controls";

export const metadata = { title: "Library" };
const input = "block w-full rounded-lg border border-slate-300 bg-surface p-2 text-sm";
export default async function LibraryPage(props: PageProps<"/t/[slug]/library">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const tenantId = ctx.tenant.id;
  const zotero = await connection(ctx);
  const params = await props.searchParams;
  const q = textParam(params.q),
    scope = textParam(params.group),
    collection = textParam(params.collection),
    filter = textParam(params.filter);
  const url = ctx.basePath + "/library";
  const ids = await viewableTenantGroupIds(ctx);
  const groups = ids.length
    ? await db
        .select({ id: researchGroups.id, name: researchGroups.name })
        .from(researchGroups)
        .where(and(eq(researchGroups.tenantId, tenantId), inArray(researchGroups.id, ids)))
        .orderBy(asc(researchGroups.name))
    : [];
  const groupIds = ids.filter((id) => !scope || scope === "groups" || scope === id);
  const [personal, shared, lists, studies] = await Promise.all([
    !scope || scope === "personal"
      ? db
          .select({
            id: mine.id,
            title: mine.title,
            authors: mine.authors,
            year: mine.year,
            doi: mine.doi,
            venue: mine.venue,
            remote: mine.remote,
            attachment: paperPdfs.id,
          })
          .from(mine)
          .leftJoin(paperPdfs, eq(paperPdfs.paperId, mine.id))
          .where(
            and(
              eq(mine.owner, ctx.user.id),
              eq(mine.tenantId, tenantId),
              q
                ? or(contains(mine.title, q), contains(mine.authors, q), contains(mine.doi, q), contains(mine.venue, q))
                : undefined,
            ),
          )
          .orderBy(asc(mine.title))
      : [],
    groupIds.length
      ? db
          .select({
            id: refs.id,
            citationKey: refs.citationKey,
            title: refs.title,
            authors: refs.authors,
            year: refs.year,
            venue: refs.venue,
            doi: refs.doi,
            url: refs.url,
            groupName: researchGroups.name,
          })
          .from(refs)
          .innerJoin(researchGroups, eq(refs.groupId, researchGroups.id))
          .where(
            and(
              eq(refs.tenantId, tenantId),
              inArray(refs.groupId, groupIds),
              q
                ? or(
                    contains(refs.title, q),
                    contains(refs.authors, q),
                    contains(refs.citationKey, q),
                    contains(refs.doi, q),
                    contains(refs.venue, q),
                  )
                : undefined,
            ),
          )
          .orderBy(asc(refs.citationKey))
      : [],
    db
      .select()
      .from(readingLists)
      .where(and(eq(readingLists.owner, ctx.user.id), eq(readingLists.tenantId, tenantId))),
    groupIds.length
      ? db
          .select({
            id: reviewStudies.id,
            reference: reviewStudies.referenceId,
            code: reviewStudies.paperCode,
            title: literatureReviews.title,
            pdf: reviewStudies.pdfFileName,
            grant: readerGrants.id,
            previous: studyPdfHistory.id,
          })
          .from(reviewStudies)
          .innerJoin(literatureReviews, eq(literatureReviews.id, reviewStudies.reviewId))
          .leftJoin(
            readerGrants,
            and(eq(readerGrants.studyId, reviewStudies.id), eq(readerGrants.groupId, literatureReviews.groupId)),
          )
          .leftJoin(studyPdfHistory, eq(studyPdfHistory.studyId, reviewStudies.id))
          .where(
            and(
              eq(reviewStudies.tenantId, tenantId),
              eq(literatureReviews.tenantId, tenantId),
              inArray(literatureReviews.groupId, groupIds),
              isNull(literatureReviews.archivedAt),
            ),
          )
      : [],
  ]);
  const byPaper = new Map(lists.map((l) => [l.paper, l]));
  const privatePapers = new Map(personal.map((p) => [p.id, p]));
  const all: ReferenceItem[] = [
    ...Array.from(privatePapers.values(), (p) => ({
      ...p,
      citationKey: p.remote ? "Zotero" : "Personal",
      groupName: "Only me",
      url: null,
    })),
    ...shared,
  ];
  const links = new Map<string, Map<string, (typeof studies)[number]>>();
  for (const study of studies) {
    const group = links.get(study.reference) ?? new Map();
    group.set(study.id, study);
    links.set(study.reference, group);
  }
  const saved = (id: string) => [
    byPaper.get((privatePapers.has(id) ? "private:" : "group:") + id),
    ...Array.from(links.get(id)?.keys() ?? [], (s) => byPaper.get("study:" + s)),
  ];
  const fingerprint = (r: ReferenceItem) =>
    r.doi?.toLowerCase() || r.title.trim().toLowerCase().replace(/\s+/g, " ") + "-" + r.year;
  const counts = new Map<string, number>();
  for (const ref of all) counts.set(fingerprint(ref), (counts.get(fingerprint(ref)) ?? 0) + 1);
  const duplicate = (r: ReferenceItem) => (counts.get(fingerprint(r)) ?? 0) > 1;
  const hasPdf = (id: string) =>
    !!privatePapers.get(id)?.attachment ||
    Array.from(links.get(id)?.values() ?? []).some((s) => s.pdf || s.grant || s.previous);
  const matches = all.filter(
    (r) =>
      (!collection || saved(r.id).some((l) => l?.collection === collection)) &&
      (filter === "duplicates"
        ? duplicate(r)
        : filter === "pdf"
          ? hasPdf(r.id)
          : filter === "rated"
            ? saved(r.id).some((l) => l && l.rating >= 4)
            : true),
  );
  const page = Math.min(Math.ceil(matches.length / 50) || 1, Math.max(1, Number.parseInt(textParam(params.page)) || 1));
  const href = (next: Record<string, string | undefined>) => withParams(url, params, { page: undefined, ...next });
  return (
    <>
      <PageHeader
        title="Library"
        description="Read across your personal collection and research groups. Notes start private."
      />
      <div className="mb-5 space-y-4">
        <div className="flex flex-wrap items-start gap-3 text-sm">
          <details className="rounded-lg border border-indigo-200 bg-surface p-3 open:w-full">
            <summary className="cursor-pointer font-medium text-indigo-700">Add personal reference</summary>
            <ActionForm className="mt-3 grid items-end gap-3 sm:grid-cols-2" action={addPersonal.bind(null, slug)}>
              <label>
                Paper title
                <input name="title" className={input} required maxLength={500} />
              </label>
              <label>
                Authors
                <input name="authors" className={input} maxLength={1000} />
              </label>
              <label>
                Year
                <input name="year" type="number" min={1000} max={3000} className={input} />
              </label>
              <label>
                DOI
                <input name="doi" placeholder="10.…" className={input} />
              </label>
              <SubmitButton>Save to personal library</SubmitButton>
            </ActionForm>
          </details>
          <Link className="rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white" href={url + "/zotero"}>
            {zotero ? "Browse Zotero" : "Connect Zotero"}
          </Link>
          {zotero?.automatic && <Refresh slug={slug} actor={ctx.user.id} />}
          {!zotero && <ZoteroImport actor={ctx.user.id} slug={slug} />}
          <Link href="/account/zotero" className="py-3 text-indigo-700">
            Manage personal PDFs ↗
          </Link>
        </div>
        <FilterLinks
          label="Filter by group"
          items={[
            { href: href({ group: undefined }), label: "Everything", active: !scope },
            { href: href({ group: "personal" }), label: "Only me", active: scope === "personal" },
            { href: href({ group: "groups" }), label: "All my groups", active: scope === "groups" },
            ...groups.map((g) => ({ href: href({ group: g.id }), label: g.name, active: g.id === scope })),
          ]}
        />
        <div className="grid items-center gap-3 lg:grid-cols-[1fr_auto]">
          <SearchBox label="Search references" placeholder="Title, author, venue, key or DOI" />
          <FilterLinks
            label="Reference filters"
            items={[
              ["", "All"],
              ["pdf", "Has PDF"],
              ["rated", "4+ stars"],
              ["duplicates", "Possible duplicates"],
            ].map(([key, label]) => ({ href: href({ filter: key }), label, active: filter === key }))}
          />
        </div>
        {lists.some((l) => l.collection) && (
          <FilterLinks
            label="My collections"
            items={["", ...new Set(lists.map((l) => l.collection).filter(Boolean))].map((c) => ({
              href: href({ collection: c }),
              label: c || "All collections",
              active: collection === c,
            }))}
          />
        )}
        {groups.length > 0 && (
          <p className="text-sm text-slate-600">
            Group imports and exports ·{" "}
            {groups.map((g) => (
              <Link key={g.id} className="mr-3 text-indigo-700" href={ctx.basePath + "/groups/" + g.id + "/library"}>
                {g.name}
              </Link>
            ))}
          </p>
        )}
      </div>
      <Card>
        <div className="flex justify-between border-b border-slate-200 pb-3 text-sm font-semibold">
          <span>{matches.length} references</span>
          <span className="text-slate-500">
            Page {page} / {Math.ceil(matches.length / 50) || 1}
          </span>
        </div>
        <ReferenceList
          refs={matches.slice((page - 1) * 50, page * 50)}
          empty={q ? `Nothing matches "${q}".` : "No references in this view."}
          actions={(r) => (
            <>
              {duplicate(r) && <span className="rounded bg-amber-50 px-2 text-amber-800">Possible duplicate</span>}
              {hasPdf(r.id) && <span>PDF</span>}
              {saved(r.id).map(
                (l, i) =>
                  l && (
                    <span key={i}>
                      {l.collection} {l.rating ? `★ ${l.rating}` : ""}
                    </span>
                  ),
              )}
              <Link className="rounded-md bg-indigo-50 px-3 py-2 font-semibold text-indigo-700" href={url + "/" + r.id}>
                Open reader
              </Link>
              {Array.from(links.get(r.id)?.values() ?? [], (s) => (
                <Link className="text-indigo-700 hover:underline" key={s.id} href={url + "/" + r.id + "?study=" + s.id}>
                  {s.code} · {s.title}
                </Link>
              ))}
            </>
          )}
        />
        <div className="flex justify-between text-sm text-indigo-700">
          {page > 1 && <Link href={href({ page: String(page - 1) })}>Previous page</Link>}
          {page * 50 < matches.length && <Link href={href({ page: String(page + 1) })}>Next page</Link>}
        </div>
      </Card>
    </>
  );
}
