// =============================================================
// COMMENT ACTIONS — post and delete comments on a task or submission.
// They live next to the reusable CommentThread component (not next
// to one page) because several pages show a thread.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { commentMentions, comments } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { requireUser } from "@/lib/auth";
import { getCommentTargetAccess, groupViewers, targetFromForm } from "@/lib/comments";
import { mentionNames } from "@/lib/format";
import type { FormState } from "@/lib/form-state";
import { notify } from "@/lib/notify";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess } from "@/lib/security-log";

const CommentSchema = z.object({
  body: z.string().trim().min(1, "Write something first").max(2000, "Comments can be at most 2,000 characters"),
});

export async function addComment(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const target = targetFromForm(formData);
  if (!target) notFound();
  const access = await getCommentTargetAccess(user, target);
  if (!access) notFound();
  if (!access.canView) return denyAccess(user, "comment on target");

  const values = { body: String(formData.get("body") ?? "") };
  const parsed = CommentSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  // At most 30 comments per 10 minutes per user
  const limit = await rateLimit("comment", user.id, user.id);
  if (!limit.ok) return { message: limit.message, values };

  // @[Name] mentions: only people who can view this task/paper count. Anyone
  // else is ignored silently (their name isn't even confirmed to exist).
  const names = mentionNames(parsed.data.body);
  const mentioned = names.length
    ? (await groupViewers(access.groupId)).filter((v) => names.includes(v.name.toLowerCase()) && v.id !== user.id).map((v) => v.id)
    : [];

  await db.transaction(async (tx) => {
    // Stored as plain text. It's shown through the safe renderer in
    // src/lib/format.tsx (React elements only), so HTML in a comment is never run.
    const [created] = await tx.insert(comments).values({ authorId: user.id, body: parsed.data.body, ...target }).returning({ id: comments.id });
    if (mentioned.length) {
      await tx.insert(commentMentions).values(mentioned.map((userId) => ({ commentId: created.id, userId })));
      await notify(
        { userIds: mentioned, message: `${user.name} mentioned you on "${access.label}"`, link: access.link, actorId: user.id, groupId: access.groupId, kind: "mention" },
        tx,
      );
    }
    await notify(
      {
        // People who were mentioned already got a (more specific) notification
        userIds: access.notifyUserIds.filter((id) => !id || !mentioned.includes(id)),
        message: `${user.name} commented on "${access.label}"`,
        link: access.link,
        actorId: user.id,
        groupId: access.groupId,
      },
      tx,
    );
    await logActivity(
      {
        actorId: user.id,
        action: `commented on "${access.label}"`,
        entityType: access.entityType,
        entityId: access.entityId,
        groupId: access.groupId,
        projectId: access.projectId,
      },
      tx,
    );
  });

  revalidatePath(access.link);
  if (access.projectId) revalidatePath(`/projects/${access.projectId}`);
  return { success: "Comment posted" };
}

export async function deleteComment(formData: FormData) {
  const user = await requireUser();
  const [comment] = await db.select().from(comments).where(eq(comments.id, String(formData.get("commentId") ?? "")));
  if (!comment) return { message: "That comment was already deleted." };

  const target = comment.taskId ? { taskId: comment.taskId } : comment.submissionId ? { submissionId: comment.submissionId } : undefined;
  const access = target && (await getCommentTargetAccess(user, target));
  // Your own comment, or any comment on something you manage
  const allowed = access?.canView && (comment.authorId === user.id || access.canModerate);
  if (!access || !allowed) return denyAccess(user, "delete comment");

  await db.delete(comments).where(eq(comments.id, comment.id));
  revalidatePath(access.link);
}
