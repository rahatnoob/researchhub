"use server";

import { and, eq, isNull, or, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import {
  libraryReferences,
  personalPapers as papers,
  paperPdfs,
  readerGrants,
  readingLists as lists,
  readerNotes as notes,
  readerDrafts as drafts,
  readerEvidence as evidence,
  reviewQuestions,
  reviewStudies,
  zoteroFiles,
  literatureReviews,
} from "@/db/schema";
import { normalizeDoi } from "@/lib/bibtex";
import { readerAccess } from "@/lib/paper-reader";
import { requireTenantAccess } from "@/lib/tenant";
import { getTenantLibraryAccess } from "@/lib/library";
import { getTenantReviewAccess, nextPaperCodes } from "@/lib/reviews";
import type { FormState } from "@/lib/form-state";

const text = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
export async function addPersonal(slug: string, fd: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(slug);
  const title = text(fd, "title"),
    authors = text(fd, "authors"),
    year = Number(text(fd, "year")),
    doi = normalizeDoi(text(fd, "doi"))?.toLowerCase();
  if (
    !title ||
    title.length > 500 ||
    authors.length > 1000 ||
    (text(fd, "doi") && !doi) ||
    (text(fd, "year") && (!Number.isInteger(year) || year < 1000 || year > 3000))
  )
    return { message: "Check the paper title, DOI and year." };
  const [paper] = await db
    .insert(papers)
    .values({ title, authors: authors || null, year: year || null, doi, owner: ctx.user.id, tenantId: ctx.tenant.id })
    .returning();
  redirect(ctx.basePath + "/library/" + paper.id);
}

export async function saveReader(
  slug: string,
  id: string,
  studyId: string,
  actor: string,
  fd: FormData,
): Promise<FormState> {
  const ctx = await requireTenantAccess(slug);
  const owner = ctx.user.id,
    tenantId = ctx.tenant.id;
  const missing = { message: "This item is no longer available. Refresh and check your access." };
  if (owner !== actor) return missing;
  const source = await readerAccess(ctx, id, studyId);
  if (!source) return missing;
  const { paper, personal, study, group, review } = source;
  const op = text(fd, "op");
  const version = text(fd, "version");
  const page = Number(text(fd, "page") || 1);
  if (version && !source.versions.some((v) => v.id === version)) return missing;
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return { message: "Choose a valid page." };
  const personalScope = { tenantId, owner, paper };
  const ownNote = and(
    eq(notes.id, text(fd, "noteId")),
    eq(notes.tenantId, tenantId),
    eq(notes.owner, owner),
    eq(notes.paper, paper),
    eq(notes.revision, Number(text(fd, "revision")) || 0),
  );
  const stale = { message: "This note changed elsewhere. Copy your edits and reload." };
  const draftWhere = and(
    eq(drafts.tenantId, tenantId),
    eq(drafts.owner, owner),
    eq(drafts.paper, paper),
    eq(drafts.version, version),
  );
  const previous = text(fd, "draftRevision");
  if (op === "draft") {
    const body = String(fd.get("body") ?? ""),
      quote = text(fd, "quote");
    if (body.length > 8000 || quote.length > 4000 || (!version && quote))
      return { message: "Draft too long or missing its PDF." };
    const revision = crypto.randomUUID();
    const fields = { body, quote, page, revision };
    const changed = previous
      ? await db
          .update(drafts)
          .set(fields)
          .where(and(draftWhere, eq(drafts.revision, previous)))
          .returning()
      : await db
          .insert(drafts)
          .values({ ...personalScope, version, ...fields })
          .onConflictDoNothing()
          .returning();
    return changed.length ? { success: "Private draft saved", values: { revision } } : stale;
  }
  if (op === "organize" || op === "progress") {
    const rating = Number(text(fd, "rating"));
    if (!Number.isInteger(rating) || rating < 0 || rating > 5) return missing;
    const fields = op === "progress" ? { version, page } : { collection: text(fd, "collection").slice(0, 80), rating };
    await db
      .insert(lists)
      .values({ ...personalScope, ...fields })
      .onConflictDoUpdate({ target: [lists.tenantId, lists.owner, lists.paper], set: fields });
    if (op === "progress") return { success: "Position saved" };
  } else if (op === "capture" || op === "edit") {
    const body = text(fd, "body"),
      quote = text(fd, "quote");
    const kind = text(fd, "kind") === "bookmark" ? "bookmark" : quote ? "highlight" : "note";
    if (body.length > 8000 || quote.length > 4000 || (!body && (op === "edit" || kind === "note")))
      return { message: "Enter a note or select a passage. Keep notes under 8,000 characters and quotes under 4,000." };
    if (op === "edit") {
      const changed = await db
        .update(notes)
        .set({ body, revision: sql`${notes.revision}+1` })
        .where(ownNote)
        .returning({ id: notes.id });
      if (!changed.length) return stale;
    } else {
      if (!version && kind !== "note") return missing;
      const captured = await db.transaction(async (tx) => {
        if (kind !== "bookmark") {
          const [draft] = await tx.select().from(drafts).where(draftWhere);
          if ((draft?.revision ?? "") !== previous) return false;
          if (draft) await tx.delete(drafts).where(draftWhere);
        }
        await tx.insert(notes).values({ ...personalScope, body, quote, kind, page, version });
        return true;
      });
      if (!captured) return stale;
    }
  } else if (op === "publish" && review?.canContribute && study && group) {
    const questionId = text(fd, "questionId") || null;
    if (
      questionId &&
      !(await db.query.reviewQuestions.findFirst({
        where: and(eq(reviewQuestions.id, questionId), eq(reviewQuestions.reviewId, study.reviewId)),
      }))
    )
      return missing;
    const result = await db.transaction(async (tx) => {
      const [n] = await tx.select().from(notes).where(ownNote);
      if (!n || n.kind === "bookmark" || n.version !== version) return false;
      await tx
        .insert(evidence)
        .values({
          tenantId,
          owner,
          groupId: group.group.id,
          studyId,
          noteId: n.id,
          questionId,
          version: n.version,
          page: n.page,
          quote: n.quote,
          body: n.body,
          revision: n.revision,
        })
        .onConflictDoNothing();
      return true;
    });
    if (!result) return stale;
  } else if (op === "withdraw" && study) {
    await db
      .delete(evidence)
      .where(
        and(
          eq(evidence.noteId, text(fd, "noteId")),
          eq(evidence.owner, owner),
          eq(evidence.studyId, study.id),
          eq(evidence.tenantId, tenantId),
        ),
      );
  } else if (op === "attach" && personal) {
    const fileId = text(fd, "fileId");
    const [file] = await db
      .select()
      .from(zoteroFiles)
      .where(
        and(
          eq(zoteroFiles.id, fileId),
          eq(zoteroFiles.owner, owner),
          eq(zoteroFiles.personalLibrary, true),
          isNull(zoteroFiles.groupId),
          eq(zoteroFiles.size, zoteroFiles.received),
        ),
      );
    if (!file || !file.name.toLowerCase().endsWith(".pdf")) return missing;
    await db.insert(paperPdfs).values({ paperId: id, fileId }).onConflictDoNothing();
  } else if (op === "revoke" && personal) {
    const attachment = source.versions.find((v) => v.id === version);
    if (!attachment) return missing;
    await db
      .delete(readerGrants)
      .where(and(eq(readerGrants.id, text(fd, "grantId")), eq(readerGrants.attachmentId, attachment.id)));
  } else if (op === "link" && !study) {
    const target = await getTenantReviewAccess(ctx, text(fd, "reviewId"));
    if (!target?.canContribute || target.review.archivedAt || (group && target.group.id !== group.group.id))
      return missing;
    if (personal && !(await getTenantLibraryAccess(ctx, target.group.id))?.canAdd) return missing;
    const share = !!personal && fd.get("share") === "on";
    if (share && !version) return { message: "Select the PDF you want to share." };
    const reviewId = target.review.id,
      groupId = target.group.id;
    const linked = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(literatureReviews)
        .where(
          and(
            eq(literatureReviews.id, reviewId),
            eq(literatureReviews.tenantId, tenantId),
            eq(literatureReviews.groupId, groupId),
            isNull(literatureReviews.archivedAt),
          ),
        );
      if (!current) return;
      let referenceId = id;
      if (personal) {
        const citationKey = "personal-" + personal.id;
        const [match] = await tx
          .select()
          .from(libraryReferences)
          .where(
            and(
              eq(libraryReferences.tenantId, tenantId),
              eq(libraryReferences.groupId, groupId),
              or(
                eq(libraryReferences.citationKey, citationKey),
                personal.doi ? sql`lower(${libraryReferences.doi})=${personal.doi.toLowerCase()}` : undefined,
              ),
            ),
          );
        if (match) referenceId = match.id;
        else {
          const [copy] = await tx
            .insert(libraryReferences)
            .values({
              tenantId,
              groupId,
              citationKey,
              title: personal.title,
              authors: personal.authors,
              doi: personal.doi,
              year: personal.year,
              venue: personal.venue,
              addedById: owner,
            })
            .returning();
          referenceId = copy.id;
        }
      }
      const [existing] = await tx
        .select()
        .from(reviewStudies)
        .where(and(eq(reviewStudies.reviewId, reviewId), eq(reviewStudies.referenceId, referenceId)));
      const record =
        existing ??
        (
          await tx
            .insert(reviewStudies)
            .values({
              tenantId,
              reviewId,
              referenceId,
              paperCode: (await nextPaperCodes(reviewId, 1, tx))[0],
              pool: "exploratory",
              discoveryMethod: "manual",
              readingStatus: "background_only",
              finalDecision: "background_only",
              addedById: owner,
            })
            .returning()
        )[0];
      if (share)
        await tx
          .insert(readerGrants)
          .values({ attachmentId: version, studyId: record.id, groupId })
          .onConflictDoNothing();
      return record;
    });
    if (!linked) return missing;
    revalidatePath(ctx.basePath + "/library");
    redirect(ctx.basePath + "/library/" + linked.referenceId + "?study=" + linked.id);
  } else return missing;
  revalidatePath(ctx.basePath + "/library/" + id);
  revalidatePath(ctx.basePath + "/library");
  return {
    success:
      op === "publish"
        ? "Evidence shared"
        : op === "withdraw"
          ? "Sharing withdrawn"
          : op === "revoke"
            ? "PDF access revoked"
            : "Saved",
  };
}
