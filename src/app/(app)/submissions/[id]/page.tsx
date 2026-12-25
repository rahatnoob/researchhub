// =============================================================
// ONE SUBMISSION — pipeline stepper, details, the actions this user
// may take (from src/lib/pipeline.ts), manuscript versions, review
// decisions and the comment thread.
// =============================================================

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { manuscriptVersions, projects, reviewDecisions, submissionAuthors, users, venues } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { fullDateTime } from "@/lib/dates";
import { ACTION_LABEL, DECISION_LABEL, availableActions, waitingActions, type SubmissionStatus } from "@/lib/pipeline";
import { getSettings } from "@/lib/settings";
import { usesBlob } from "@/lib/storage";
import { getPipelineState, getSubmissionAccess } from "@/lib/submissions";
import { CommentThread } from "@/components/comments/comment-thread";
import { AttachedReferences } from "@/components/attached-references";
import { LiveRefresh } from "@/components/live";
import { Card, DeadlineLabel, EmptyState, SubmissionStatusBadge, cn, formatDate, textLinkClass } from "@/components/ui";
import { loadGroupChoices, loadVenueChoices } from "../load-choices";
import { SubmissionForm } from "../submission-form";
import { PipelineActionButton } from "./pipeline-action";
import { UploadForm } from "./upload-form";

export const metadata = { title: "Submission" };

export default async function SubmissionPage(props: PageProps<"/submissions/[id]">) {
  const user = await requireUser();
  const { id } = await props.params;

  const access = await getSubmissionAccess(user, id);
  if (!access) notFound();
  if (!access.canView) redirect("/forbidden");
  const { submission, group, isAuthor, isManager, canEdit } = access;
  const settings = await getSettings();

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
        uploader: users.name,
      })
      .from(manuscriptVersions)
      .innerJoin(users, eq(manuscriptVersions.uploadedById, users.id))
      .where(eq(manuscriptVersions.submissionId, submission.id))
      .orderBy(asc(manuscriptVersions.version)),
    db.select().from(reviewDecisions).where(eq(reviewDecisions.submissionId, submission.id)).orderBy(asc(reviewDecisions.round)),
    submission.venueId ? db.select().from(venues).where(eq(venues.id, submission.venueId)) : Promise.resolve([]),
    submission.projectId
      ? db.select({ id: projects.id, title: projects.title }).from(projects).where(eq(projects.id, submission.projectId))
      : Promise.resolve([]),
    submission.approvedById ? db.select({ name: users.name }).from(users).where(eq(users.id, submission.approvedById)) : Promise.resolve([]),
  ]);

  const actor = { isAuthor, isManager };
  const actions = availableActions(state, actor);
  const waiting = waitingActions(state, actor);
  const editable = canEdit && (submission.status === "drafting" || submission.status === "revision");
  const [choices, venueChoices] = editable ? await Promise.all([loadGroupChoices([group.id]), loadVenueChoices()]) : [[], []];

  return (
    <>
      <LiveRefresh scopes={[`submission:${submission.id}`]} />
      <Link href="/submissions" className={textLinkClass}>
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
          {/* ---------- What can happen next ---------- */}
          <Card>
            <h2 className="font-semibold text-slate-900">Next steps</h2>
            {actions.length === 0 && waiting.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">
                {submission.status === "published" ? "This paper is published. 🎉" : "There's nothing for you to do here right now."}
              </p>
            ) : (
              <div className="mt-3 flex flex-wrap items-start gap-2">
                {actions.map((a) => (
                  <PipelineActionButton key={a} submissionId={submission.id} action={a} label={ACTION_LABEL[a]} version={state.latestVersion} />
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
          </Card>

          {/* ---------- Manuscript versions ---------- */}
          <Card>
            <h2 className="font-semibold text-slate-900">Manuscript versions ({versions.length})</h2>
            {versions.length === 0 ? (
              <div className="mt-3">
                <EmptyState>No manuscript uploaded yet.</EmptyState>
              </div>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100">
                {versions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3" aria-label={`Version ${v.version}`}>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900">
                        v{v.version} · <span className="break-all">{v.fileName}</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        {v.uploader} · <time title={fullDateTime(v.createdAt)}>{formatDate(v.createdAt)}</time>
                        {v.note && <> · {v.note}</>}
                      </div>
                    </div>
                    <a href={`/api/files/${v.id}`} className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
                      Download
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {canEdit && submission.status !== "published" && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <h3 className="mb-2 text-sm font-semibold text-slate-700">Upload a new version</h3>
                <UploadForm submissionId={submission.id} directUpload={usesBlob()} />
              </div>
            )}
          </Card>

          {/* ---------- Review decisions ---------- */}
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
                    <div className="text-sm font-medium text-slate-900">
                      Round {d.round}: {DECISION_LABEL[d.decision]}
                      <span className="ml-2 text-xs font-normal text-slate-500">{formatDate(d.receivedAt)}</span>
                    </div>
                    {d.reviewerComments && <p className="mt-1 text-sm whitespace-pre-line text-slate-700">{d.reviewerComments}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <AttachedReferences target={{ submissionId: submission.id }} groupId={submission.groupId} canEdit={canEdit} />
          <CommentThread target={{ submissionId: submission.id }} />
        </div>

        {/* ---------- Details ---------- */}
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
                        Deadline: <DeadlineLabel deadline={venue.deadline} warnDays={settings.deadlineWarningDays} />
                      </div>
                    )}
                  </>
                ) : (
                  "Not chosen yet"
                )}
              </Detail>
              <Detail label="Group">
                <Link href={`/groups/${group.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
                  {group.name}
                </Link>
              </Detail>
              <Detail label="Project">
                {project ? (
                  <Link href={`/projects/${project.id}`} className="font-medium text-indigo-600 hover:text-indigo-700">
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
              <details>
                <summary className="cursor-pointer font-semibold text-slate-900">Edit details</summary>
                <div className="mt-4">
                  <SubmissionForm
                    groups={choices}
                    venues={venueChoices}
                    areas={settings.researchAreas}
                    currentUserId={submission.correspondingAuthorId}
                    submission={{ ...submission, coAuthorIds: authors.map((a) => a.id) }}
                  />
                </div>
              </details>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

// The pipeline across the top. Accepted / rejected / published are end states.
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
  // A rejected paper sits where "Accepted" would be, shown in red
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
