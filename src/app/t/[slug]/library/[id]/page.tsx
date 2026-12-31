import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import {
  readerEvidence,
  readerDrafts,
  readerNotes,
  readingLists,
  readerGrants,
  reviewQuestions,
  reviewStudies,
  literatureReviews,
  zoteroFiles,
} from "@/db/schema";
import { ActionForm } from "@/components/action-form";
import { SubmitButton } from "@/components/submit-button";
import { requireTenantAccess } from "@/lib/tenant";
import { readerAccess } from "@/lib/paper-reader";
import { listViewableTenantReviews } from "@/lib/reviews";
import { textParam } from "@/lib/url";
import { saveReader } from "../actions";
import { WorkspaceReader } from "./reader";
import { connection } from "@/lib/zotero-connection";
import { ZoteroSync } from "../zotero-controls";

const control = "min-w-0 max-w-full rounded-md border border-slate-300 bg-surface p-2 text-sm";
export const metadata = { title: "Research reader" };
export default async function ReaderPage(props: PageProps<"/t/[slug]/library/[id]">) {
  const { slug, id } = await props.params;
  const params = await props.searchParams;
  const studyId = textParam(params.study);
  const ctx = await requireTenantAccess(slug);
  const source = await readerAccess(ctx, id, studyId);
  if (!source) notFound();
  const { ref, study, review, group, personal, paper, versions } = source;
  const tenantId = ctx.tenant.id,
    owner = ctx.user.id;
  const base = ctx.basePath + "/library/" + id;
  const [notes, [state], files, targets, questions, shared, grants, linked] = await Promise.all([
    db
      .select()
      .from(readerNotes)
      .where(and(eq(readerNotes.owner, owner), eq(readerNotes.tenantId, tenantId), eq(readerNotes.paper, paper)))
      .orderBy(desc(readerNotes.createdAt)),
    db
      .select()
      .from(readingLists)
      .where(and(eq(readingLists.tenantId, tenantId), eq(readingLists.owner, owner), eq(readingLists.paper, paper))),
    personal
      ? db
          .select({ id: zoteroFiles.id, name: zoteroFiles.name })
          .from(zoteroFiles)
          .where(
            and(
              eq(zoteroFiles.owner, owner),
              isNull(zoteroFiles.groupId),
              eq(zoteroFiles.personalLibrary, true),
              eq(zoteroFiles.size, zoteroFiles.received),
            ),
          )
      : [],
    !study ? listViewableTenantReviews(ctx, { groupId: group?.group.id }) : [],
    study
      ? db
          .select({ id: reviewQuestions.id, code: reviewQuestions.code, question: reviewQuestions.question })
          .from(reviewQuestions)
          .where(eq(reviewQuestions.reviewId, study.reviewId))
      : [],
    study && group
      ? db
          .select()
          .from(readerEvidence)
          .where(
            and(
              eq(readerEvidence.tenantId, tenantId),
              eq(readerEvidence.studyId, studyId),
              eq(readerEvidence.groupId, group.group.id),
            ),
          )
          .orderBy(desc(readerEvidence.createdAt))
      : [],
    personal && versions.length
      ? db
          .select({ id: readerGrants.id, attachment: readerGrants.attachmentId, code: reviewStudies.paperCode })
          .from(readerGrants)
          .innerJoin(reviewStudies, eq(readerGrants.studyId, reviewStudies.id))
          .where(
            and(
              inArray(
                readerGrants.attachmentId,
                versions.map((v) => v.id),
              ),
              eq(reviewStudies.tenantId, tenantId),
            ),
          )
      : [],
    !study && group
      ? db
          .select({ id: reviewStudies.id, code: reviewStudies.paperCode, title: literatureReviews.title })
          .from(reviewStudies)
          .innerJoin(literatureReviews, eq(reviewStudies.reviewId, literatureReviews.id))
          .where(
            and(
              eq(reviewStudies.referenceId, id),
              eq(reviewStudies.tenantId, tenantId),
              eq(literatureReviews.groupId, group.group.id),
            ),
          )
      : [],
  ]);
  const active = versions.find((v) => v.id === (textParam(params.version) || state?.version)) ?? versions[0];
  const version = active?.id ?? "";
  const zotero = personal?.remote ? await connection(ctx) : undefined;
  const [draft] = await db
    .select({
      body: readerDrafts.body,
      quote: readerDrafts.quote,
      page: readerDrafts.page,
      revision: readerDrafts.revision,
    })
    .from(readerDrafts)
    .where(
      and(
        eq(readerDrafts.owner, owner),
        eq(readerDrafts.tenantId, tenantId),
        eq(readerDrafts.paper, paper),
        eq(readerDrafts.version, version),
      ),
    );
  const action = saveReader.bind(null, slug, id, studyId, owner);
  const returnTo = study
    ? ctx.basePath + "/reviews/" + study.reviewId + "/studies?sheet=inventory&pool=all&study=" + studyId
    : ctx.basePath + "/library";
  const page = Number(textParam(params.page)) || (state?.version === version ? state.page : 1);
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-surface px-5 py-4">
        <div className="mx-auto max-w-[1680px]">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Link className="font-medium text-indigo-700" href={returnTo}>
              ← {study ? "Paper inventory" : "Library"}
            </Link>
            <span className="text-slate-500">
              {study?.paperCode} {review?.review.title ?? group?.group.name ?? "Personal library · Only me"}
            </span>
            <details className="ml-auto open:w-full">
              <summary className="cursor-pointer font-medium text-indigo-700">Organize & rate</summary>
              <ActionForm action={action} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="op" value="organize" />
                <label>
                  Private collection{" "}
                  <input className={control} name="collection" maxLength={80} defaultValue={state?.collection} />
                </label>
                <label>
                  My relevance{" "}
                  <select className={control} name="rating" defaultValue={state?.rating ?? 0}>
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n ? "★ ".repeat(n) : "Unrated"}
                      </option>
                    ))}
                  </select>
                </label>
                <SubmitButton>Save preferences</SubmitButton>
              </ActionForm>
            </details>
          </div>
          <h1 className="mt-3 text-xl font-semibold">{ref.title}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {[ref.authors, ref.year, ref.venue, ref.doi].filter(Boolean).join(" · ")}
          </p>
          <div className="mt-3 flex flex-wrap items-start gap-4 text-sm">
            {personal && (
              <details className="open:w-full">
                <summary className="cursor-pointer font-medium text-indigo-700">Attach personal PDF</summary>
                <ActionForm action={action} className="mt-3 flex flex-wrap items-center gap-2">
                  <input type="hidden" name="op" value="attach" />
                  <select required name="fileId" aria-label="Personal PDF" className={control} defaultValue="">
                    <option value="" disabled>
                      Choose a private PDF
                    </option>
                    {files
                      .filter((f) => f.name.toLowerCase().endsWith(".pdf"))
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                  </select>
                  <SubmitButton>Attach as version</SubmitButton>
                  <Link className="text-indigo-700" href="/account/zotero">
                    Upload to personal storage ↗
                  </Link>
                </ActionForm>
              </details>
            )}
            {!!targets.length && (
              <details className="open:w-full">
                <summary className="cursor-pointer font-medium text-indigo-700">Link to review</summary>
                <ActionForm action={action} className="mt-3 space-y-3 rounded-lg border border-indigo-200 p-4">
                  <input type="hidden" name="op" value="link" />
                  <input type="hidden" name="version" value={version} />
                  <p>
                    The review group will receive the citation. An existing DOI match will be reused. New papers enter
                    exploration. Private notes stay with you.
                  </p>
                  <select aria-label="Target review" name="reviewId" required defaultValue="" className={control}>
                    <option value="" disabled>
                      Choose review
                    </option>
                    {targets.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.groupName} · {r.title}
                      </option>
                    ))}
                  </select>
                  {personal && active && (
                    <label className="block">
                      <input type="checkbox" name="share" /> Also share {active.name} with this review. Revocation
                      prevents future access but cannot recall downloads.
                    </label>
                  )}
                  <div>
                    <SubmitButton>Link citation</SubmitButton>
                  </div>
                </ActionForm>
              </details>
            )}
            {personal?.remote && (
              <ZoteroSync
                account={zotero?.account}
                issue={personal.syncIssue}
                actor={owner}
                notes={notes.filter((n) => n.remote).map((n) => ({ id: n.id, body: n.body, revision: n.revision }))}
                slug={slug}
                id={id}
                revision={personal.revision}
                remote={personal.remote}
                title={personal.title}
                doi={personal.doi ?? ""}
              />
            )}
            {linked.map((s) => (
              <Link className="text-indigo-700" key={s.id} href={base + "?study=" + s.id}>
                {s.code} · {s.title}
              </Link>
            ))}
            {grants
              .filter((g) => g.attachment === version)
              .map((g) => (
                <ActionForm key={g.id} action={action}>
                  <input type="hidden" name="op" value="revoke" />
                  <input type="hidden" name="version" value={version} />
                  <input type="hidden" name="grantId" value={g.id} />
                  <SubmitButton variant="secondary">Revoke PDF access · {g.code}</SubmitButton>
                </ActionForm>
              ))}
          </div>
        </div>
      </header>
      <WorkspaceReader
        draft={draft}
        key={paper + version}
        action={action}
        version={version}
        initialPage={page}
        study={studyId}
        canShare={!!review?.canContribute}
        abstract={study?.abstract ?? ""}
        versions={versions.map((v) => ({ id: v.id, name: v.name, date: v.date?.toISOString().slice(0, 10) }))}
        src={version ? `/api/t/${slug}/library/${id}/pdf?study=${studyId}&version=${version}` : ""}
        questions={questions}
        notes={notes.map(({ id, quote, body, revision, page, version, kind, remote }) => ({
          id,
          quote,
          body,
          revision,
          page,
          version,
          kind,
          remote,
        }))}
        shared={shared.map(({ id, quote, body, page, version, questionId, revision, noteId, owner: author }) => ({
          id,
          quote,
          body,
          page,
          version,
          questionId,
          revision,
          mine: owner === author ? noteId : null,
        }))}
      />
    </main>
  );
}
