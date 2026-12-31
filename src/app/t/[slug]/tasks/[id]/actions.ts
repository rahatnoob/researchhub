// =============================================================
// TASK EXTRAS — checklist items and file attachments (tenant-scoped).
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, asc, count, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { taskAttachments, taskChecklistItems } from "@/db/schema";
import { requireTenantAccess } from "@/lib/tenant";
import { logActivity } from "@/lib/activity";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_TASK,
  TEXT_CHECK_BYTES,
  detectAttachment,
  safeBaseName,
  tenantAttachmentPrefix,
} from "@/lib/attachments";
import { randomToken } from "@/lib/crypto";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess, logSecurityEvent } from "@/lib/security-log";
import { researchDestination } from "@/lib/drive-policy";
import { claimDriveFile, registeredDriveFile } from "@/lib/research-drive";
import { isResearchDriveKey, MAX_RESEARCH_UPLOAD } from "@/lib/storage-drive-key";
import { deleteFile, inspectFile, saveFile } from "@/lib/storage";
import { loadTenantTaskAccess } from "@/lib/tasks";

const MAX_CHECKLIST_ITEMS = 100;
const ItemText = z.string().trim().min(1, "Write the item first").max(200, "Keep each item under 200 characters");
const Id = z.string().min(1).max(100);

function refresh(basePath: string, taskId: string, projectId: string) {
  revalidatePath(`${basePath}/tasks/${taskId}`);
  revalidatePath(`${basePath}/projects/${projectId}`);
}

async function loadItem(tenantSlug: string, itemId: string) {
  const ctx = await requireTenantAccess(String(tenantSlug ?? ""));
  const id = Id.safeParse(itemId);
  if (!id.success) return null;
  const [item] = await db.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, id.data));
  if (!item) return null;
  const loaded = await loadTenantTaskAccess(ctx, item.taskId);
  if (!loaded) return null;
  return { ctx, item, ...loaded };
}

// ---------------- CHECKLIST ----------------

export async function addChecklistItem(_prev: FormState, formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const loaded = await loadTenantTaskAccess(ctx, String(formData.get("taskId") ?? ""));
  if (!loaded?.canView) return { message: "That task doesn't exist." };
  if (!loaded.canEditChecklist) return denyAccess(ctx.user, "add checklist item", ctx.tenant.id);
  const values = { text: String(formData.get("text") ?? "") };
  const text = ItemText.safeParse(values.text);
  if (!text.success) return { errors: { text: [text.error.issues[0].message] }, values };

  const added = await db.transaction(async (tx) => {
    const [stats] = await tx
      .select({ n: count(), last: max(taskChecklistItems.position) })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, loaded.task.id));
    if (stats.n >= MAX_CHECKLIST_ITEMS) return false;
    await tx.insert(taskChecklistItems).values({
      taskId: loaded.task.id,
      text: text.data,
      position: (stats.last ?? -1) + 1,
      createdById: ctx.user.id,
    });
    return true;
  });
  if (!added) return { message: `A checklist can have at most ${MAX_CHECKLIST_ITEMS} items.`, values };
  refresh(ctx.basePath, loaded.task.id, loaded.task.projectId);
  return { success: "Item added" };
}

export async function setChecklistItemDone(tenantSlug: string, itemId: string, done: boolean): Promise<{ error?: string }> {
  const loaded = await loadItem(tenantSlug, itemId);
  if (!loaded?.canView) return { error: "That item doesn't exist any more." };
  if (!loaded.canEditChecklist) {
    await logSecurityEvent({
      tenantId: loaded.ctx.tenant.id,
      type: "permission_denied",
      userId: loaded.ctx.user.id,
      email: loaded.ctx.user.email,
      detail: "tick checklist item",
    });
    return { error: "You can't change this checklist." };
  }
  await db.update(taskChecklistItems).set({ done: done === true }).where(eq(taskChecklistItems.id, loaded.item.id));
  refresh(loaded.ctx.basePath, loaded.task.id, loaded.task.projectId);
  return {};
}

export async function moveChecklistItem(
  tenantSlug: string,
  itemId: string,
  direction: "up" | "down",
): Promise<{ error?: string }> {
  const loaded = await loadItem(tenantSlug, itemId);
  if (!loaded?.canView) return { error: "That item doesn't exist any more." };
  if (!loaded.canEditChecklist) return { error: "You can't change this checklist." };
  if (direction !== "up" && direction !== "down") return { error: "Unknown direction." };
  await db.transaction(async (tx) => {
    const items = await tx
      .select({ id: taskChecklistItems.id })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, loaded.task.id))
      .orderBy(asc(taskChecklistItems.position), asc(taskChecklistItems.createdAt));
    const from = items.findIndex((i) => i.id === loaded.item.id);
    const to = direction === "up" ? from - 1 : from + 1;
    if (from < 0 || to < 0 || to >= items.length) return;
    [items[from], items[to]] = [items[to], items[from]];
    for (const [position, item] of items.entries()) {
      await tx.update(taskChecklistItems).set({ position }).where(eq(taskChecklistItems.id, item.id));
    }
  });
  refresh(loaded.ctx.basePath, loaded.task.id, loaded.task.projectId);
  return {};
}

export async function updateChecklistItemText(
  tenantSlug: string,
  itemId: string,
  rawText: string,
): Promise<{ error?: string }> {
  const loaded = await loadItem(tenantSlug, itemId);
  if (!loaded?.canView) return { error: "That item doesn't exist any more." };
  if (!loaded.canEditChecklist) {
    await logSecurityEvent({
      tenantId: loaded.ctx.tenant.id,
      type: "permission_denied",
      userId: loaded.ctx.user.id,
      email: loaded.ctx.user.email,
      detail: "edit checklist item",
    });
    return { error: "You can't change this checklist." };
  }
  const text = ItemText.safeParse(rawText);
  if (!text.success) return { error: text.error.issues[0].message };
  await db.update(taskChecklistItems).set({ text: text.data }).where(eq(taskChecklistItems.id, loaded.item.id));
  refresh(loaded.ctx.basePath, loaded.task.id, loaded.task.projectId);
  return {};
}

export async function deleteChecklistItem(tenantSlug: string, itemId: string): Promise<{ error?: string }> {
  const loaded = await loadItem(tenantSlug, itemId);
  if (!loaded?.canView) return { error: "That item doesn't exist any more." };
  if (!loaded.canEditChecklist) {
    await logSecurityEvent({
      tenantId: loaded.ctx.tenant.id,
      type: "permission_denied",
      userId: loaded.ctx.user.id,
      email: loaded.ctx.user.email,
      detail: "delete checklist item",
    });
    return { error: "You can't change this checklist." };
  }
  await db.delete(taskChecklistItems).where(eq(taskChecklistItems.id, loaded.item.id));
  refresh(loaded.ctx.basePath, loaded.task.id, loaded.task.projectId);
  return {};
}

// ---------------- ATTACHMENTS ----------------

async function attachTarget(formData: FormData) {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const loaded = await loadTenantTaskAccess(ctx, String(formData.get("taskId") ?? ""));
  return { ctx, loaded };
}

async function recordAttachment(
  ctx: { tenant: { id: string }; basePath: string; user: { id: string } },
  loaded: NonNullable<Awaited<ReturnType<typeof loadTenantTaskAccess>>>,
  file: { name: string; path: string; mime: string; size: number; connectionId?: string },
): Promise<FormState> {
  const saved = await db.transaction(async (tx) => {
    const [n] = await tx.select({ n: count() }).from(taskAttachments).where(eq(taskAttachments.taskId, loaded.task.id));
    if (n.n >= MAX_ATTACHMENTS_PER_TASK) return "limit";
    if (file.connectionId) {
      const destination = await researchDestination(ctx.user.id, ctx.tenant.id, loaded.project.groupId, tx);
      if (destination.type !== "drive" || destination.connection.id !== file.connectionId ||
          !(await claimDriveFile(tx, file.path, ctx.user.id, file.connectionId))) return "stale";
    }
    await tx.insert(taskAttachments).values({
      taskId: loaded.task.id,
      fileName: file.name,
      filePath: file.path,
      contentType: file.mime,
      size: file.size,
      uploadedById: ctx.user.id,
    });
    await logActivity(
      {
        tenantId: ctx.tenant.id,
        actorId: ctx.user.id,
        action: `attached "${file.name}" to task "${loaded.task.title}"`,
        entityType: "task",
        entityId: loaded.task.id,
        groupId: loaded.project.groupId,
        projectId: loaded.project.id,
      },
      tx,
    );
    return true;
  });
  if (saved === "stale") return { message: "The upload is already attached or storage settings changed." };
  if (saved === "limit") {
    if (!file.connectionId) await deleteFile(file.path);
    return { message: `A task can have at most ${MAX_ATTACHMENTS_PER_TASK} files.` };
  }
  refresh(ctx.basePath, loaded.task.id, loaded.task.projectId);
  return { success: `"${file.name}" attached` };
}

const FileName = z.string().trim().min(1).max(200);

export async function uploadAttachment(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, loaded } = await attachTarget(formData);
  if (!loaded?.canView) return { message: "That task doesn't exist." };
  if (!loaded.canAttach) return denyAccess(ctx.user, "attach file to task", ctx.tenant.id);
  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, loaded.project.groupId);
  if (destination.type !== "legacy") return { message: "Reload to upload using Google Drive." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { errors: { file: ["Choose a file"] } };
  if (file.size > MAX_ATTACHMENT_BYTES) return { errors: { file: ["The file is bigger than 20 MB"] } };
  const name = FileName.safeParse(file.name);
  if (!name.success) return { errors: { file: ["The file needs a shorter name"] } };
  const limit = await rateLimit("upload", `attach:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectAttachment(name.data, bytes, true);
  if ("error" in kind) return { errors: { file: [kind.error] } };
  const path = `${tenantAttachmentPrefix(ctx.tenant.id, loaded.task.id)}${randomToken().slice(0, 12)}-${safeBaseName(name.data)}.${kind.ext}`;
  await saveFile(path, bytes, kind.mime);
  return recordAttachment(ctx, loaded, { name: name.data, path, mime: kind.mime, size: file.size });
}

export async function registerAttachment(_prev: FormState, formData: FormData): Promise<FormState> {
  const { ctx, loaded } = await attachTarget(formData);
  if (!loaded?.canView) return { message: "That task doesn't exist." };
  const pathname = String(formData.get("pathname") ?? "");
  const prefix = tenantAttachmentPrefix(ctx.tenant.id, loaded.task.id);
  if (!pathname.startsWith(prefix) || !/^[a-z0-9._-]{1,140}$/i.test(pathname.slice(prefix.length))) {
    return { message: "That upload doesn't belong to this task." };
  }
  const [already] = await db.select({ id: taskAttachments.id }).from(taskAttachments).where(eq(taskAttachments.filePath, pathname));
  if (already) return { message: "This file was already added." };
  if (!loaded.canAttach) return denyAccess(ctx.user, "attach file to task", ctx.tenant.id);
  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, loaded.project.groupId);
  if (destination.type === "unavailable") return { message: destination.message };
  const isDrive = isResearchDriveKey(pathname);
  const connectionId = destination.type === "drive" ? destination.connection.id : undefined;
  if (isDrive !== !!connectionId) return { message: "Storage settings changed. Reload before uploading." };
  if (connectionId && !(await registeredDriveFile(pathname, ctx.user.id, connectionId))) {
    return { message: "This Drive upload is unavailable." };
  }
  const fail = async (message: string) => {
    if (!isDrive) await deleteFile(pathname);
    return { message };
  };
  const name = FileName.safeParse(formData.get("fileName") ?? "");
  if (!name.success) return fail("The file needs a name.");
  const limit = await rateLimit("upload", `attach:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return fail(limit.message);
  const info = await inspectFile(pathname, TEXT_CHECK_BYTES);
  if (!info) return { message: "The upload didn't arrive. Please try again." };
  if (info.size > (isDrive ? MAX_RESEARCH_UPLOAD : MAX_ATTACHMENT_BYTES)) return fail("The file exceeds the upload limit.");
  const kind = detectAttachment(name.data, info.firstBytes, info.size <= TEXT_CHECK_BYTES);
  if ("error" in kind) return fail(kind.error);
  if (!pathname.toLowerCase().endsWith(`.${kind.ext}`)) {
    return fail("The file name doesn't match its type.");
  }
  return recordAttachment(ctx, loaded, { name: name.data, path: pathname, mime: kind.mime, size: info.size, connectionId });
}

export async function deleteAttachment(formData: FormData): Promise<FormState> {
  const ctx = await requireTenantAccess(String(formData.get("tenantSlug") ?? ""));
  const id = Id.safeParse(formData.get("attachmentId"));
  if (!id.success) return { message: "That file doesn't exist." };
  const [file] = await db.select().from(taskAttachments).where(eq(taskAttachments.id, id.data));
  if (!file) return { message: "That file doesn't exist." };
  const loaded = await loadTenantTaskAccess(ctx, file.taskId);
  if (!loaded?.canView) return { message: "That file doesn't exist." };
  if (!loaded.canManage && file.uploadedById !== ctx.user.id) {
    return denyAccess(ctx.user, "delete task attachment", ctx.tenant.id);
  }
  const removed = await db.transaction(async (tx) => {
    const deleted = await tx
      .delete(taskAttachments)
      .where(and(eq(taskAttachments.id, file.id), eq(taskAttachments.taskId, loaded.task.id)))
      .returning({ id: taskAttachments.id });
    if (deleted.length) {
      await logActivity(
        {
          tenantId: ctx.tenant.id,
          actorId: ctx.user.id,
          action: `removed attachment "${file.fileName}" from task "${loaded.task.title}"`,
          entityType: "task",
          entityId: loaded.task.id,
          groupId: loaded.project.groupId,
          projectId: loaded.project.id,
        },
        tx,
      );
    }
    return deleted;
  });
  if (removed.length) await deleteFile(file.filePath);
  refresh(ctx.basePath, loaded.task.id, loaded.task.projectId);
  return { success: `"${file.fileName}" deleted` };
}
