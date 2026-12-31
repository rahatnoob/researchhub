import { storagePolicyContext } from "@/lib/drive-policy";
// =============================================================
// ONE SUBMISSION — pipeline stepper, details, actions, manuscript
// versions, review decisions, references and comment thread.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { manuscriptVersions, projects, reviewDecisions, submissionAuthors, users, venues } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { fullDateTime } from "@/lib/dates";
import { ACTION_LABEL, DECISION_LABEL, availableActions, waitingActions, type SubmissionStatus } from "@/lib/pipeline";
import { usesBlob } from "@/lib/storage";
import { getPipelineState, getTenantSubmissionAccess } from "@/lib/submissions";
import { CommentThread } from "@/components/comments/comment-thread";
import { ActionForm } from "@/components/action-form";
import { AttachedReferences } from "@/components/attached-references";
import { ConfirmButton } from "@/components/confirm-button";
import { LiveRefresh } from "@/components/live";
import { Card, DeadlineLabel, EmptyState, SubmissionStatusBadge, cn, formatDate, textLinkClass } from "@/components/ui";
import { deleteSubmission } from "../actions";
import { loadGroupChoices, loadVenueChoices } from "../load-choices";
import { SubmissionForm } from "../submission-form";
import { DecisionControls } from "./decision-controls";
import { PipelineActionButton } from "./pipeline-action";
import { UploadForm } from "./upload-form";
import { VersionControls } from "./version-controls";

export const metadata = { title: "Submission" };

export default async function SubmissionPage(props: PageProps<"/t/[slug]/submissions/[id]">) {
  const { slug, id } = await props.params;
  const ctx = await requireTenantAccess(slug);

  const access = await getTenantSubmissionAccess(ctx, id);
  if (!access) notFound();
  if (!access.canView) redirect(`${ctx.basePath}/forbidden`);
  const { submission, group, isAuthor, isManager, canEdit } = access;

  const [state, authors, versions, decisions, [venue], [project], [approver]] = await Promise.all([
    getPipelineState(submission),
    db
      .select({ id: users.id, name: users.name, order: submissionAuthors.authorOrder })
      .from(submissionAuthors)
      .innerJoin(users, eq(submissionAuthors.userId, users.id))
      .where(eq(submissionAuthors.submissionId, submission.id))
      .orderBy(asc(submissionAuthors.authorOrder)),
    db
      .select({
        id: manuscriptVersions.id,
        version: manuscriptVersions.version,
        fileName: manuscriptVersions.fileName,
        note: manuscriptVersions.note,
        createdAt: manuscriptVersions.createdAt,
        uploadedById: manuscriptVersions.uploadedById,
        uploader: users.name,
      })
      .from(manuscriptVersions)
      .innerJoin(users, eq(manuscriptVersions.uploadedById, users.id))
      .where(eq(manuscriptVersions.submissionId, submission.id))
      .orderBy(asc(manuscriptVersions.version)),
    db.select().from(reviewDecisions).where(eq(reviewDecisions.submissionId, submission.id)).orderBy(asc(reviewDecisions.round)),
    submission.venueId
      ? db.select().from(venues).where(and(eq(venues.id, submission.venueId), eq(venues.tenantId, ctx.tenant.id)))
      : Promise.resolve([]),
    submission.projectId
      ? db
          .select({ id: projects.id, title: projects.title })
          .from(projects)
          .where(and(eq(projects.id, submission.projectId), eq(projects.tenantId, ctx.tenant.id)))
      : Promise.resolve([]),
    submission.approvedById ? db.select({ name: users.name }).from(users).where(eq(users.id, submission.approvedById)) : Promise.resolve([]),
  ]);

  const actor = { isAuthor, isManager };
  const actions = availableActions(state, actor);
  const waiting = waitingActions(state, actor);
  const editable =
    (canEdit && (submission.status === "drafting" || submission.status === "internal_review" || submission.status === "revision")) ||
    isManager;
  const canDeleteSubmission = isManager || (submission.correspondingAuthorId === ctx.user.id && submission.status === "drafting");
  const [choices, venueChoices] = editable
    ? await Promise.all([loadGroupChoices(ctx.tenant.id, [group.id]), loadVenueChoices(ctx.tenant.id)])
    : [[], []];

  return (
    <>
      <LiveRefresh scopes={[`submission:${submission.id}`]} />
      <Link href={`${ctx.basePath}/submissions`} className={textLinkClass}>
        ← All submissions
      </Link>
      <div className="mt-3 mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{submission.title}</h1>
        <SubmissionStatusBadge status={submission.status} />
        {approver && submission.approvedAt && (
          <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200 ring-inset">
            ✓ Approved by {approver.name} on {formatDate(submission.approvedAt)}
          </span>
        )}
      </div>

      <Stepper status={submission.status} />

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card>
            <h2 className="font-semibold text-slate-900">Next steps</h2>
            {actions.length === 0 && waiting.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">
                {submission.status === "published" ? "This paper is published. 🎉" : "There's nothing for you to do here right now."}
              </p>
            ) : (
              <div className="mt-3 flex flex-wrap items-start gap-2">
                {actions.map((a) => (
                  <PipelineActionButton
                    key={a}
                    tenantSlug={ctx.tenant.slug}
                    submissionId={submission.id}
                    action={a}
                    label={ACTION_LABEL[a]}
                    version={state.latestVersion}
                  />
                ))}
              </div>
            )}
            {waiting.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm text-slate-500">
                {waiting.map((w) => (
                  <li key={w.action}>
                    <span className="font-medium text-slate-700">{ACTION_LABEL[w.action]}:</span> {w.reason}
                  </li>
                ))}
              </ul>
            )}
            {submission.status === "internal_review" && !submission.venueId && editable && (
              <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200 ring-inset">
                Choose a venue in Edit details before marking this paper as submitted.
              </p>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-slate-900">Manuscript versions ({versions.length})</h2>
            {versions.length === 0 ? (
              <div className="mt-3">
                <EmptyState>No manuscript uploaded yet.</EmptyState>
              </div>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {versions.map((v) => {
                  const canEditNote = canEdit && submission.status !== "published";
                  const canDeleteVersion =
                    canEditNote &&
                    (isManager || v.uploadedById === ctx.user.id) &&
                    (versions.length > 1 || submission.status === "drafting");
                  return (
                    <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3" aria-label={`Version ${v.version}`}>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-slate-900">
                          v{v.version} · <span className="break-all">{v.fileName}</span>
                        </div>
                        <div className="text-xs text-slate-500">
                          {v.uploader} · <time title={fullDateTime(v.createdAt)}>{formatDate(v.createdAt)}</time>
                          {v.note && <> · {v.note}</>}
                        </div>
                        <VersionControls
                          tenantSlug={ctx.tenant.slug}
                          submissionId={submission.id}
                          versionId={v.id}
                          version={v.version}
                          note={v.note}
                          canEditNote={canEditNote}
                          canDelete={canDeleteVersion}
                        />
                      </div>
                      <a href={`/api/t/${ctx.tenant.slug}/files/${v.id}`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
                        Download
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
            {canEdit && submission.status !== "published" && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <h3 className="mb-2 text-sm font-semibold text-slate-700">Upload a new version</h3>
                <UploadForm
                  tenantSlug={ctx.tenant.slug}
                  tenantId={ctx.tenant.id}
                  submissionId={submission.id}
                  directUpload={usesBlob()}
                driveUpload={!!(await storagePolicyContext(ctx.tenant.id, submission.groupId, ctx.user.id)).workspace}
                />
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-slate-900">Review decisions ({decisions.length})</h2>
            {decisions.length === 0 ? (
              <div className="mt-3">
                <EmptyState>No decisions from the venue yet.</EmptyState>
              </div>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {decisions.map((d) => (
                  <li key={d.id} className="py-3" aria-label={`Round ${d.round}`}>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                      <span>
                        Round {d.round}: {DECISION_LABEL[d.decision]}
                      </span>
                      {(d.latestVersion ?? 0) > 0 && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                          v{d.latestVersion}
                        </span>
                      )}
                      <span className="text-xs font-normal text-slate-500">{formatDate(d.receivedAt)}</span>
                    </div>
                    {d.reviewerComments && <p className="mt-1 text-sm whitespace-pre-line text-slate-700">{d.reviewerComments}</p>}
                    <DecisionControls
                      tenantSlug={ctx.tenant.slug}
                      submissionId={submission.id}
                      decisionId={d.id}
                      round={d.round}
                      decision={d.decision}
                      reviewerComments={d.reviewerComments}
                      receivedAt={d.receivedAt}
                      canEdit={canEdit}
                      canDelete={isManager}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <AttachedReferences
            target={{ submissionId: submission.id }}
            tenantId={ctx.tenant.id}
            tenantSlug={ctx.tenant.slug}
            groupId={submission.groupId}
            canEdit={canEdit}
          />
          <CommentThread ctx={ctx} target={{ submissionId: submission.id }} />
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <dl className="space-y-3 text-sm">
              <Detail label="Authors">
                <ol className="list-decimal pl-5">
                  {authors.map((a) => (
                    <li key={a.id}>
                      {a.name}
                      {a.id === submission.correspondingAuthorId && <span className="text-xs text-slate-500"> (corresponding)</span>}
                    </li>
                  ))}
                </ol>
              </Detail>
              <Detail label="Venue">
                {venue ? (
                  <>
                    <div>{venue.name}</div>
                    {venue.deadline && (
                      <div className="text-xs">
                        Deadline: <DeadlineLabel deadline={venue.deadline} warnDays={ctx.tenant.deadlineWarningDays} />
                      </div>
                    )}
                  </>
                ) : (
                  "Not chosen yet"
                )}
              </Detail>
              <Detail label="Group">
                <Link href={`${ctx.basePath}/groups/${group.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                  {group.name}
                </Link>
              </Detail>
              <Detail label="Project">
                {project ? (
                  <Link href={`${ctx.basePath}/projects/${project.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                    {project.title}
                  </Link>
                ) : (
                  "None"
                )}
              </Detail>
              {submission.researchArea && <Detail label="Research area">{submission.researchArea}</Detail>}
              {submission.submittedAt && <Detail label="Submitted">{formatDate(submission.submittedAt)}</Detail>}
              {submission.doi && (
                <Detail label="DOI">
                  <a href={`https://doi.org/${submission.doi}`} target="_blank" rel="noreferrer" className="break-all text-indigo-600">
                    {submission.doi}
                  </a>
                </Detail>
              )}
              {submission.abstract && (
                <Detail label="Abstract">
                  <p className="whitespace-pre-line text-slate-700">{submission.abstract}</p>
                </Detail>
              )}
            </dl>
          </Card>

          {editable && (
            <Card>
              <details open={submission.status === "internal_review" && !submission.venueId}>
                <summary className="cursor-pointer font-semibold text-slate-900">Edit details</summary>
                <div className="mt-4">
                  <SubmissionForm
                    tenantSlug={ctx.tenant.slug}
                    groups={choices}
                    venues={venueChoices}
                    areas={ctx.tenant.researchAreas}
                    currentUserId={submission.correspondingAuthorId}
                    submission={{ ...submission, coAuthorIds: authors.map((a) => a.id) }}
                  />
                </div>
              </details>
            </Card>
          )}

          {canDeleteSubmission && (
            <Card className="border-rose-200">
              <h2 className="font-semibold text-slate-900">Delete submission</h2>
              <p className="mt-1 text-sm text-slate-600">Removes this paper, all uploaded manuscript versions, and review decisions.</p>
              <ActionForm action={deleteSubmission} className="mt-3">
                <input type="hidden" name="tenantSlug" value={ctx.tenant.slug} />
                <input type="hidden" name="submissionId" value={submission.id} />
                <ConfirmButton variant="danger" message={`Delete "${submission.title}" and all its files? This can't be undone.`}>
                  Delete submission
                </ConfirmButton>
              </ActionForm>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

const STEPS: { key: SubmissionStatus; label: string }[] = [
  { key: "drafting", label: "Drafting" },
  { key: "internal_review", label: "Internal review" },
  { key: "submitted", label: "Submitted" },
  { key: "under_review", label: "Under review" },
  { key: "revision", label: "Revision" },
  { key: "accepted", label: "Accepted" },
  { key: "published", label: "Published" },
];

function Stepper({ status }: { status: SubmissionStatus }) {
  const steps = status === "rejected" ? STEPS.map((s) => (s.key === "accepted" ? { key: "rejected" as const, label: "Rejected" } : s)) : STEPS;
  const current = steps.findIndex((s) => s.key === status);
  return (
    <ol aria-label="Pipeline" className="flex flex-wrap gap-x-1 gap-y-2">
      {steps.map((s, i) => {
        const state = i < current ? "done" : i === current ? "current" : "todo";
        return (
          <li
            key={s.key}
            aria-current={state === "current" ? "step" : undefined}
            className={cn(
              "flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset",
              state === "done" && "bg-indigo-50 text-indigo-700 ring-indigo-200",
              state === "current" && (s.key === "rejected" ? "bg-rose-600 text-white ring-rose-600" : "bg-indigo-600 text-white ring-indigo-600"),
              state === "todo" && "bg-surface text-slate-400 ring-slate-200",
            )}
          >
            {state === "done" && <span aria-hidden>✓</span>}
            {s.label}
          </li>
        );
      })}
    </ol>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className="mt-0.5 text-slate-900">{children}</dd>
    </div>
  );
}
