// =============================================================
// COMMENT THREAD — a reusable list of comments plus a form.
//   <CommentThread target={{ taskId }} />
//   <CommentThread target={{ submissionId }} />
// A server component: it loads the comments itself and checks
// that the user may see them before showing anything.
// =============================================================

import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { commentMentions, comments, users } from "@/db/schema";
import { renderComment } from "@/lib/format";
import { requireUser } from "@/lib/auth";
import { getCommentTargetAccess, type CommentTarget } from "@/lib/comments";
import { fullDateTime, relativeTime } from "@/lib/dates";
import { ConfirmButton } from "@/components/confirm-button";
import { Card, EmptyState, RoleBadge } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { deleteComment } from "./actions";
import { CommentForm } from "./comment-form";

export async function CommentThread({ target }: { target: CommentTarget }) {
  const user = await requireUser();
  const access = await getCommentTargetAccess(user, target);
  if (!access?.canView) return null;

  const rows = await db
    .select({
      id: comments.id,
      body: comments.body,
      createdAt: comments.createdAt,
      authorId: comments.authorId,
      authorName: users.name,
      authorRole: users.role,
    })
    .from(comments)
    .innerJoin(users, eq(comments.authorId, users.id))
    .where("taskId" in target ? eq(comments.taskId, target.taskId) : eq(comments.submissionId, target.submissionId))
    .orderBy(asc(comments.createdAt));

  // Who was really mentioned in each comment (so only those names are highlighted)
  const mentionRows = rows.length
    ? await db
        .select({ commentId: commentMentions.commentId, name: users.name })
        .from(commentMentions)
        .innerJoin(users, eq(commentMentions.userId, users.id))
        .where(inArray(commentMentions.commentId, rows.map((r) => r.id)))
    : [];
  const mentionsFor = (id: string) => mentionRows.filter((m) => m.commentId === id).map((m) => m.name);

  return (
    <Card>
      <h2 className="font-semibold text-slate-900">Comments ({rows.length})</h2>
      {rows.length === 0 ? (
        <div className="mt-3">
          <EmptyState>No comments yet. Start the conversation below.</EmptyState>
        </div>
      ) : (
        <ul className="mt-1 divide-y divide-slate-100">
          {rows.map((c) => (
            <li key={c.id} className="py-3" aria-label={`Comment by ${c.authorName}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-slate-900">{c.authorName}</span>
                <RoleBadge role={c.authorRole} />
                <time dateTime={c.createdAt.toISOString()} title={fullDateTime(c.createdAt)} className="text-xs text-slate-500">
                  {relativeTime(c.createdAt)}
                </time>
                {(c.authorId === user.id || access.canModerate) && (
                  <ActionForm action={deleteComment} success="Comment deleted" className="ml-auto">
                    <input type="hidden" name="commentId" value={c.id} />
                    <ConfirmButton
                      variant="ghost"
                      className="px-2 py-0.5 text-xs text-rose-600 hover:bg-rose-50"
                      message="Delete this comment? This can't be undone."
                    >
                      Delete
                    </ConfirmButton>
                  </ActionForm>
                )}
              </div>
              {/* The safe renderer: bold, italic, code, lists, links and mentions, as React elements */}
              <div className="mt-1 text-sm text-slate-700">{renderComment(c.body, mentionsFor(c.id))}</div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 border-t border-slate-100 pt-4">
        <CommentForm target={target} />
      </div>
    </Card>
  );
}
