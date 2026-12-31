"use server";
import { and, eq, or, lt, isNull, asc } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { connection, credential, identity, rights } from "@/lib/zotero-connection";
import { db } from "@/db";
import { personalPapers as papers, readerNotes as notes } from "@/db/schema";
import { rateLimit } from "@/lib/rate-limit";
import { requireTenantAccess } from "@/lib/tenant";
import { type Item, reconcile, zoteroClient, noteText, noteHtml } from "@/lib/zotero-item";

export type SyncResult = {
  message?: string;
  savedId?: string;
  success?: string;
  conflicts?: { name: string; local: string; remote: string }[];
};
export async function syncItem(
  slug: string,
  actor: string,
  id: string,
  revision: number,
  fd: FormData,
): Promise<SyncResult> {
  return performSync(slug, actor, id, revision, fd, false);
}
async function performSync(
  slug: string,
  actor: string,
  id: string,
  revision: number,
  fd: FormData,
  automatic: boolean,
): Promise<SyncResult> {
  const ctx = await requireTenantAccess(slug);
  const owner = ctx.user.id,
    tenantId = ctx.tenant.id;
  const field = (name: string) => String(fd.get(name) ?? "").trim();
  const stale = { message: "The item changed. Reload before syncing again." };
  if (owner !== actor) return stale;
  if (!(await rateLimit(automatic ? "zoteroRefresh" : "zoteroItem", owner, owner, { tenantId })).ok)
    return { message: "Too many Zotero syncs. Try again later." };
  const [paper] = id
    ? await db
        .select()
        .from(papers)
        .where(and(eq(papers.id, id), eq(papers.owner, owner), eq(papers.tenantId, tenantId)))
    : [];
  if (id && (!paper?.remote || paper.revision !== revision)) return stale;
  const remote = paper?.remote ?? field("library") + "/" + field("number") + "/items/" + field("key").toUpperCase();
  if (!/^(users|groups)\/[1-9]\d{0,14}\/items\/[A-Z0-9]{8}$/.test(remote))
    return { message: "Check the library ID, item key and API key." };
  const library = remote.slice(0, -8);
  const signal = AbortSignal.timeout(20000);
  const connected = automatic || field("connected") === "yes";
  const link = connected ? await connection(ctx) : undefined;
  if (connected && (!link || (!automatic && link.account !== field("account")) || (automatic && !link.automatic)))
    return stale;
  if (paper?.zoteroAccount && paper.zoteroAccount !== link?.account)
    return { message: "Reconnect the original Zotero account to sync this item." };
  let issue = "";
  let saved = "";
  try {
    const token = link ? credential(link) : field("token");
    if (!token) return { message: "Connect Zotero before syncing." };
    const permissions = link ? rights(await identity(token, signal, link.account), remote.split("/items/")[0]) : null;
    if (permissions && !permissions.read)
      return { message: "This library needs read access. Update permissions in Zotero." };
    const request = zoteroClient(token, signal);
    const item: Item = await request(remote);
    if (
      item.key !== remote.slice(-8) ||
      !item.data.title?.trim() ||
      item.data.parentItem ||
      ["attachment", "annotation", "note"].includes(item.data.itemType) ||
      !Number.isSafeInteger(item.version)
    )
      return { message: "Choose a top-level bibliographic item." };
    if (!id) {
      const [existing] = await db
        .select()
        .from(papers)
        .where(and(eq(papers.tenantId, tenantId), eq(papers.owner, owner), eq(papers.remote, remote)));
      if (existing) return { message: "Already imported. Open this reference in Only me to sync changes." };
    }
    const children: Item[] =
      permissions && !permissions.notes ? [] : await request(remote + "/children?itemType=note&limit=26");
    if (children.length > 25) return { message: "The sync pilot supports up to 25 child notes per item." };
    const current = id
      ? await db
          .select()
          .from(notes)
          .where(and(eq(notes.tenantId, tenantId), eq(notes.owner, owner), eq(notes.paper, "private:" + id)))
      : [];
    const conflicts: NonNullable<SyncResult["conflicts"]> = [];
    const writes: { path: string; version: number; data: Record<string, string> }[] = [];
    function merge(name: string, base: string, local: string, value: string) {
      const result = reconcile(base, local, value, field(name));
      if (result === null) conflicts.push({ name, local, remote: value });
      return result ?? value;
    }
    const title = item.data.title.trim(),
      doi = item.data.DOI ?? "";
    const baseline = { title, doi, version: String(item.version) };
    const patch: Record<string, string> = {};
    if (paper && !automatic) {
      if (!field("title") || field("title").length > 1000 || field("doi").length > 255)
        return { message: "Check the title and DOI." };
      baseline.title = merge("title-" + item.version, paper.baseline?.title ?? "", field("title"), title);
      baseline.doi = merge("doi-" + item.version, paper.baseline?.doi ?? "", field("doi"), doi);
      if (baseline.title !== title) patch.title = baseline.title;
      if (baseline.doi !== doi) patch.DOI = baseline.doi;
      if (Object.keys(patch).length) writes.push({ path: remote, version: item.version, data: patch });
    }
    const updates: { local: typeof notes.$inferSelect | undefined; remote: string; body: string; baseline: string }[] =
      [];
    for (const child of children) {
      if (
        child.data.parentItem !== item.key ||
        child.data.itemType !== "note" ||
        !Number.isSafeInteger(child.version) ||
        !/^[A-Z0-9]{8}$/.test(child.key)
      )
        throw Error("invalid");
      const path = library + child.key;
      const local = current.find((n) => n.remote === path);
      const html = child.data.note ?? "";
      const value = noteText(html);
      if (value.length > 8000) return { message: "A Zotero note exceeds the pilot limit of 8,000 characters." };
      if (!local && !value) continue;
      const push = !automatic && local && field("push-" + local.id) === String(local.revision);
      if (local && field("push-" + local.id) && !push) return stale;
      if (local && local.body !== noteText(local.baseline ?? "") && !push) {
        if (html !== local.baseline && local.body !== value)
          issue = "Note conflict. Select the edited note in Sync with Zotero to compare both versions.";
        if (local.body !== value) continue;
      }
      let body = value;
      if (local && push) {
        const name = "note-" + child.key + "-" + child.version + "-" + local.revision;
        if (html !== local.baseline && value === noteText(local.baseline ?? "") && local.body !== value) {
          if (!field(name)) conflicts.push({ name, local: local.body, remote: value });
          if (field(name) === "local") body = local.body;
        } else body = merge(name, noteText(local.baseline ?? ""), local.body, value);
      }
      const next = body === value ? html : noteHtml(body);
      if (next !== html) writes.push({ path, version: child.version, data: { note: next } });
      updates.push({ local, remote: path, body, baseline: next });
    }
    if (paper && current.some((n) => n.remote && field("push-" + n.id) && !updates.some((u) => u.local?.id === n.id)))
      return { message: "A selected note is missing or inaccessible. Check its permissions in Zotero." };
    if (conflicts.length) return { message: "Choose which edits to keep, then sync again.", conflicts };
    if (writes.length && !field("confirm")) return { message: "Confirm writing to Zotero before sending edits." };
    if (writes.length && permissions && !permissions.write)
      return { message: "This connection is read-only. Grant write access in Zotero to send edits." };
    for (const write of writes) {
      if (link && (await connection(ctx))?.sealed !== link.sealed) return stale;
      await request(write.path, write);
    }
    if (link && (await connection(ctx))?.sealed !== link.sealed) return stale;
    const values = {
      owner,
      tenantId,
      remote,
      baseline,
      zoteroAccount: link?.account ?? null,
      checkedAt: new Date(),
      syncIssue: issue || null,
      title: baseline.title,
      doi: baseline.doi || null,
      authors:
        item.data.creators?.map((c) => c.name || [c.firstName, c.lastName].filter(Boolean).join(" ")).join(", ") ||
        null,
      year: Number(item.data.date?.match(/\b\d{4}\b/)?.[0]) || null,
      venue: item.data.publicationTitle || null,
    };
    const unchanged =
      automatic &&
      paper &&
      paper.title === values.title &&
      paper.doi === values.doi &&
      paper.authors === values.authors &&
      paper.year === values.year &&
      paper.venue === values.venue &&
      updates.every((u) => u.local && u.local.baseline === u.baseline && u.local.body === u.body);
    saved = await db.transaction(async (tx) => {
      const [row] = paper
        ? await tx
            .update(papers)
            .set({ ...values, revision: unchanged ? revision : revision + 1 })
            .where(
              and(
                eq(papers.id, id),
                eq(papers.revision, revision),
                eq(papers.owner, owner),
                eq(papers.tenantId, tenantId),
              ),
            )
            .returning()
        : await tx.insert(papers).values(values).returning();
      if (!row) throw Error("stale");
      for (const { local, ...data } of updates) {
        if (!local)
          await tx.insert(notes).values({
            ...data,
            tenantId,
            owner,
            paper: "private:" + row.id,
            kind: "note",
            page: 1,
            version: "",
            quote: "",
          });
        else if (local.baseline !== data.baseline || local.body !== data.body) {
          const changed = await tx
            .update(notes)
            .set({ ...data, revision: local.revision + 1 })
            .where(and(eq(notes.id, local.id), eq(notes.revision, local.revision)))
            .returning();
          if (!changed.length) throw Error("stale");
        }
      }
      return row.id;
    });
  } catch (e) {
    if (e instanceof Error && ["401", "403"].includes(e.message))
      return { message: "Zotero denied access. Reconnect or check library permissions." };
    if (e instanceof Error && ["412", "stale"].includes(e.message)) return stale;
    return { message: "Sync incomplete. Check access and retry. Earlier edits may already be in Zotero." };
  }
  revalidatePath(ctx.basePath + "/library");
  if (!id && connected) return { savedId: saved, success: "Imported privately" };
  if (!id) redirect(ctx.basePath + "/library/" + saved);
  revalidatePath(ctx.basePath + "/library/" + saved);
  if (issue) return { message: issue };
  return { success: "Reference synced. Unselected local note edits remain private." };
}

// One due reference per visible library tick. This path can only pull, never PATCH.
export async function refreshNext(slug: string, actor: string) {
  const ctx = await requireTenantAccess(slug);
  if (ctx.user.id !== actor) return;
  const link = await connection(ctx);
  if (!link?.automatic) return;
  const due = and(
    eq(papers.owner, actor),
    eq(papers.tenantId, ctx.tenant.id),
    eq(papers.zoteroAccount, link.account),
    or(isNull(papers.checkedAt), lt(papers.checkedAt, new Date(Date.now() - 300000))),
  );
  const [paper] = await db.select().from(papers).where(due).orderBy(asc(papers.checkedAt)).limit(1);
  if (!paper) return;
  const [claimed] = await db
    .update(papers)
    .set({ checkedAt: new Date() })
    .where(and(due, eq(papers.id, paper.id), eq(papers.revision, paper.revision)))
    .returning({ id: papers.id });
  if (!claimed) return;
  const result = await performSync(slug, actor, paper.id, paper.revision, new FormData(), true);
  if (result.message)
    await db
      .update(papers)
      .set({ syncIssue: result.message })
      .where(
        and(
          eq(papers.id, paper.id),
          eq(papers.owner, actor),
          eq(papers.tenantId, ctx.tenant.id),
          eq(papers.revision, paper.revision),
        ),
      );
  return result.message ?? "Zotero checked";
}
