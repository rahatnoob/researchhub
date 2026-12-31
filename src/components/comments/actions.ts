// =============================================================
// COMMENT ACTIONS — post and delete comments on a task or submission,
// strictly scoped to the active tenant workspace.
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { commentMentions, comments } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { getTenantCommentTargetAccess, targetFromForm, tenantGroupViewers } from "@/lib/comments";
import { mentionNames } from "@/lib/format";
import type { FormState } from "@/lib/form-state";
import { notify } from "@/lib/notify";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess } from "@/lib/security-log";
import { requireTenantAccess } from "@/lib/tenant";

const CommentSchema = z.object({
  body: z.string().trim().min(1, "Write something first").max(2000, "Comments can be at most 2,000 characters"),
});

export async function addComment(_prev: FormState, formData: FormData): Promise<FormState> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(tenantSlug);
  const target = targetFromForm(formData);
  if (!target) notFound();
  const access = await getTenantCommentTargetAccess(ctx, target);
  if (!access) notFound();
  if (!access.canView) return denyAccess(ctx.user, "comment on target", ctx.tenant.id);

  const values = { body: String(formData.get("body") ?? "") };
  const parsed = CommentSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  const limit = await rateLimit("comment", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message, values };

  const names = mentionNames(parsed.data.body);
  const mentioned = names.length
    ? (await tenantGroupViewers(ctx.tenant.id, access.groupId))
        .filter((v) => names.includes(v.name.toLowerCase()) && v.id !== ctx.user.id)
        .map((v) => v.id)
    : [];

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(comments)
      .values({ authorId: ctx.user.id, body: parsed.data.body, ...target })
      .returning({ id: comments.id });
    if (mentioned.length) {
      await tx.insert(commentMentions).values(mentioned.map((userId) => ({ commentId: created.id, userId })));
      await notify(
        {
          tenantId: ctx.tenant.id,
          tenantName: ctx.tenant.name,
          userIds: mentioned,
          message: `${ctx.user.name} mentioned you on "${access.label}"`,
          link: access.link,
          actorId: ctx.user.id,
          kind: "mention",
        },
        tx,
      );
    }
    await notify(
      {
        tenantId: ctx.tenant.id,
        tenantName: ctx.tenant.name,
        userIds: access.notifyUserIds.filter((id) => !id || !mentioned.includes(id)),
        message: `${ctx.user.name} commented on "${access.label}"`,
        link: access.link,
        actorId: ctx.user.id,
      },
      tx,
    );
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `commented on "${access.label}"`,
        entityType: access.entityType,
        entityId: access.entityId,
        groupId: access.groupId,
        projectId: access.projectId,
      },
      tx,
    );
  });

  revalidatePath(access.link.split("?")[0]);
  if (access.projectId) revalidatePath(`${ctx.basePath}/projects/${access.projectId}`);
  return { success: "Comment posted" };
}

export async function updateComment(_prev: FormState, formData: FormData): Promise<FormState> {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(tenantSlug);
  const [comment] = await db.select().from(comments).where(eq(comments.id, String(formData.get("commentId") ?? "")));
  if (!comment) return { message: "That comment was deleted." };

  const target = comment.taskId
    ? { taskId: comment.taskId }
    : comment.submissionId
      ? { submissionId: comment.submissionId }
      : comment.reviewId
        ? { reviewId: comment.reviewId }
        : comment.reviewStudyId
          ? { reviewStudyId: comment.reviewStudyId }
          : undefined;
  const access = target && (await getTenantCommentTargetAccess(ctx, target));
  if (!access || !access.canView) notFound();
  if (comment.authorId !== ctx.user.id) return denyAccess(ctx.user, "edit comment", ctx.tenant.id);

  const values = { body: String(formData.get("body") ?? "") };
  const parsed = CommentSchema.safeParse(values);
  if (!parsed.success) return { errors: z.flattenError(parsed.error).fieldErrors, values };

  const existingMentions = await db
    .select({ userId: commentMentions.userId })
    .from(commentMentions)
    .where(eq(commentMentions.commentId, comment.id));
  const alreadyMentioned = new Set(existingMentions.map((m) => m.userId));

  const names = mentionNames(parsed.data.body);
  const mentioned = names.length
    ? (await tenantGroupViewers(ctx.tenant.id, access.groupId))
        .filter((v) => names.includes(v.name.toLowerCase()) && v.id !== ctx.user.id)
        .map((v) => v.id)
    : [];
  const newlyMentioned = mentioned.filter((id) => !alreadyMentioned.has(id));

  await db.transaction(async (tx) => {
    await tx
      .update(comments)
      .set({ body: parsed.data.body })
      .where(and(eq(comments.id, comment.id), eq(comments.authorId, ctx.user.id)));
    await tx.delete(commentMentions).where(eq(commentMentions.commentId, comment.id));
    if (mentioned.length) {
      await tx.insert(commentMentions).values(mentioned.map((userId) => ({ commentId: comment.id, userId })));
    }
    if (newlyMentioned.length) {
      await notify(
        {
          tenantId: ctx.tenant.id,
          tenantName: ctx.tenant.name,
          userIds: newlyMentioned,
          message: `${ctx.user.name} mentioned you on "${access.label}"`,
          link: access.link,
          actorId: ctx.user.id,
          kind: "mention",
        },
        tx,
      );
    }
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `edited a comment on "${access.label}"`,
        entityType: access.entityType,
        entityId: access.entityId,
        groupId: access.groupId,
        projectId: access.projectId,
      },
      tx,
    );
  });

  revalidatePath(access.link.split("?")[0]);
  if (access.projectId) revalidatePath(`${ctx.basePath}/projects/${access.projectId}`);
  return { success: "Comment updated" };
}

export async function deleteComment(formData: FormData) {
  const tenantSlug = String(formData.get("tenantSlug") ?? "");
  const ctx = await requireTenantAccess(tenantSlug);
  const [comment] = await db.select().from(comments).where(eq(comments.id, String(formData.get("commentId") ?? "")));
  if (!comment) return { message: "That comment was already deleted." };

  const target = comment.taskId
    ? { taskId: comment.taskId }
    : comment.submissionId
      ? { submissionId: comment.submissionId }
      : comment.reviewId
        ? { reviewId: comment.reviewId }
        : comment.reviewStudyId
          ? { reviewStudyId: comment.reviewStudyId }
          : undefined;
  const access = target && (await getTenantCommentTargetAccess(ctx, target));
  const allowed = access?.canView && (comment.authorId === ctx.user.id || access.canModerate);
  if (!access || !allowed) return denyAccess(ctx.user, "delete comment", ctx.tenant.id);

  await db.transaction(async (tx) => {
    await tx.delete(comments).where(eq(comments.id, comment.id));
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `deleted a comment on "${access.label}"`,
        entityType: access.entityType,
        entityId: access.entityId,
        groupId: access.groupId,
        projectId: access.projectId,
      },
      tx,
    );
  });
  revalidatePath(access.link.split("?")[0]);
  if (access.projectId) revalidatePath(`${ctx.basePath}/projects/${access.projectId}`);
}
