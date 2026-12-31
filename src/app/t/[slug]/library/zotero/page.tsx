import Link from "next/link";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { personalPapers as papers } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { textParam } from "@/lib/url";
import { connection, available, credential, identity, rights, zoteroRead } from "@/lib/zotero-connection";
import { oauthReady } from "@/lib/zotero-oauth";
import type { Item } from "@/lib/zotero-item";
import { Account, Pick, Refresh } from "./picker";
export const metadata = { title: "Zotero library", referrer: "no-referrer" as const };
type Choice = { id: string; name: string };
type Group = { id: number; data: { name: string } };
type Collection = { key: string; data: { name: string; parentCollection?: string } };
async function catalog(
  row: NonNullable<Awaited<ReturnType<typeof connection>>>,
  requested: string,
  collection: string,
  q: string,
  start: number,
) {
  const token = credential(row),
    signal = AbortSignal.timeout(15000);
  const info = await identity(token, signal, row.account);
  const choices: Choice[] = [];
  const mine = "users/" + info.account;
  if (rights(info, mine).read) choices.push({ id: mine, name: "My library" });
  if (Object.keys(info.access.groups ?? {}).length) {
    for (let offset = 0; offset < 500; offset += 100) {
      const groups = await zoteroRead<Group[]>(token, mine + "/groups?limit=100&start=" + offset, signal);
      for (const group of groups) {
        const id = "groups/" + group.id;
        if (rights(info, id).read) choices.push({ id, name: group.data.name });
      }
      if (groups.length < 100) break;
    }
  }
  const library = choices.find((x) => x.id === requested) ?? choices[0];
  if (!library) throw Error("403");
  const permissions = rights(info, library.id);
  const collections: Collection[] = [];
  for (let offset = 0; offset < 500; offset += 100) {
    const part = await zoteroRead<Collection[]>(token, library.id + "/collections?limit=100&start=" + offset, signal);
    collections.push(...part);
    if (part.length < 100) break;
  }
  const selected = collections.find((c) => c.key === collection && /^[A-Z0-9]{8}$/.test(c.key));
  const params = new URLSearchParams({
    limit: "21",
    start: String(start),
    itemType: "-attachment || note || annotation",
    sort: "dateModified",
    direction: "desc",
  });
  if (q) params.set("q", q);
  const path = library.id + (selected ? "/collections/" + selected.key : "") + "/items/top?" + params;
  const items = await zoteroRead<Item[]>(token, path, signal);
  return { choices, library, collections, selected, permissions, items };
}
const panel = "rounded-2xl border border-slate-200 bg-surface p-5 shadow-xs";
const control = "rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm min-w-0 max-w-full";
export default async function ZoteroPage(props: PageProps<"/t/[slug]/library/zotero">) {
  const { slug } = await props.params;
  const ctx = await requireTenantAccess(slug);
  const actor = ctx.user.id;
  const url = ctx.basePath + "/library";
  const params = await props.searchParams;
  const link = await connection(ctx);
  const q = textParam(params.q).trim().slice(0, 150);
  const start = Math.min(100000, Math.max(0, parseInt(textParam(params.start)) || 0));
  const [linked, data] = await Promise.all([
    db
      .select({
        id: papers.id,
        title: papers.title,
        remote: papers.remote,
        account: papers.zoteroAccount,
        checked: papers.checkedAt,
        issue: papers.syncIssue,
      })
      .from(papers)
      .where(and(eq(papers.tenantId, ctx.tenant.id), eq(papers.owner, actor), isNotNull(papers.remote))),
    link
      ? catalog(link, textParam(params.library), textParam(params.collection), q, start).catch((err) => {
          console.error("Zotero catalog load failed:", err instanceof Error ? err.message : "unknown");
          return null;
        })
      : null,
  ]);
  const already = new Map(linked.map((p) => [p.remote, p.id]));
  const issues = linked.filter((p) => p.issue && p.account === link?.account);
  const href = (library: string, collection = "", offset = 0, term = "") =>
    "?" + new URLSearchParams({ library, collection, start: String(offset), q: term });
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl space-y-5 px-4 py-7 sm:px-8">
        <Link className="text-sm font-medium text-indigo-700" href={url}>
          ← ResearchHub library
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">{link ? "Zotero library" : "Connect Zotero"}</h1>
        {params.failed && (
          <p role="alert">Zotero could not be connected. Check permissions or disconnect the previous account first.</p>
        )}
        <section className={panel}>
          <Account
            slug={slug}
            actor={actor}
            ready={available()}
            oauth={oauthReady()}
            account={link?.account}
            username={link?.username}
            automatic={link?.automatic}
          />
          {link?.automatic && <Refresh slug={slug} actor={actor} />}
        </section>
        {link && (
          <details className={panel} open={issues.length > 0}>
            <summary className="cursor-pointer font-semibold">
              Sync status · {linked.length} linked · {issues.length} need attention
            </summary>
            <p className="my-2 text-sm text-slate-600">
              Open a paper and select Sync with Zotero to compare changes or send edits.
            </p>
            {linked.map((p) => (
              <Link key={p.id} href={url + "/" + p.id} className="block border-t border-slate-200 py-3 text-sm">
                <strong className="text-indigo-700">{p.title}</strong>
                <span className="block">
                  {p.account !== link.account
                    ? "Different or unlinked account"
                    : (p.issue ??
                      (p.checked
                        ? "Checked " + p.checked.toISOString().replace("T", " ").slice(0, 16) + " UTC"
                        : "Waiting for first check"))}
                </span>
              </Link>
            ))}
          </details>
        )}
        {link && !data && (
          <section role="alert" className={panel}>
            Zotero couldn’t load this library. Check access or try again later. Your saved references remain available.{" "}
            <Link href={url + "/zotero"} className="underline">
              Retry
            </Link>
          </section>
        )}
        {data && (
          <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-semibold">Choose references</h2>
              <span className="text-sm text-slate-600">
                {data.permissions.write ? "Read and write" : "Read only"} ·{" "}
                {data.permissions.notes ? "Includes notes" : "No note access"}
              </span>
            </div>
            <nav aria-label="Zotero libraries" className="my-4 flex flex-wrap gap-2">
              {data.choices.map((l) => (
                <Link
                  key={l.id}
                  className={control + " aria-current:bg-indigo-50 aria-current:text-indigo-700"}
                  aria-current={data.library.id === l.id ? "page" : undefined}
                  href={href(l.id)}
                >
                  {l.name}
                </Link>
              ))}
            </nav>
            <form
              key={data.library.id + q + (data.selected?.key ?? "")}
              className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]"
            >
              <input type="hidden" name="library" value={data.library.id} />
              <select
                aria-label="Collection"
                name="collection"
                className={control}
                defaultValue={data.selected?.key ?? ""}
              >
                <option value="">All collections</option>
                {data.collections.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.data.parentCollection
                      ? data.collections.find((p) => p.key === c.data.parentCollection)?.data.name + " / "
                      : ""}
                    {c.data.name}
                  </option>
                ))}
              </select>
              <input
                type="search"
                className={control}
                placeholder="Search title, author or year"
                name="q"
                aria-label="Search Zotero"
                defaultValue={q}
                maxLength={150}
              />
              <button className={control}>Search</button>
            </form>
            <p className="mt-4 text-sm text-slate-600">Imports stay in Only me. Attachments stay in Zotero.</p>
            {data.collections.length === 500 && (
              <p>Showing the first 500 collections. Search across all collections for other items.</p>
            )}
            <Pick
              key={data.library.id + link!.account}
              slug={slug}
              actor={actor}
              account={link!.account}
              library={data.library.id}
              items={data.items
                .slice(0, 20)
                .filter((i) => i.data.title && !["attachment", "note", "annotation"].includes(i.data.itemType))
                .map((i) => ({
                  key: i.key,
                  title: i.data.title!,
                  details: [
                    i.data.creators
                      ?.slice(0, 3)
                      .map((c) => c.name || c.lastName)
                      .join(", "),
                    i.data.date,
                    i.data.publicationTitle,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  id: already.get(data.library.id + "/items/" + i.key),
                }))}
            />
            <div className="mt-3 flex justify-between text-indigo-700">
              {start > 0 && (
                <Link href={href(data.library.id, data.selected?.key, Math.max(0, start - 20), q)}>Previous</Link>
              )}
              {data.items.length > 20 && (
                <Link href={href(data.library.id, data.selected?.key, start + 20, q)}>Next 20</Link>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
