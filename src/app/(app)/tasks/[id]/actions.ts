// =============================================================
// TASK EXTRAS — checklist items and file attachments.
// Every action loads the task and checks permission on the server:
//   checklist   → the assignee, the task's creator, or a manager
//   attachments → add: project members, the assignee, managers;
//                 delete: whoever uploaded it, or a manager
// =============================================================

"use server";

import { revalidatePath } from "next/cache";
import { and, asc, count, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { taskAttachments, taskChecklistItems } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { logActivity } from "@/lib/activity";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_TASK,
  TEXT_CHECK_BYTES,
  attachmentPrefix,
  detectAttachment,
  safeBaseName,
} from "@/lib/attachments";
import { randomToken } from "@/lib/crypto";
import type { FormState } from "@/lib/form-state";
import { rateLimit } from "@/lib/rate-limit";
import { denyAccess, logSecurityEvent } from "@/lib/security-log";
import { deleteFile, inspectFile, saveFile } from "@/lib/storage";
import { loadTaskAccess } from "@/lib/tasks";

const MAX_CHECKLIST_ITEMS = 100;
const ItemText = z.string().trim().min(1, "Write the item first").max(200, "Keep each item under 200 characters");
const Id = z.string().min(1).max(100);

function refresh(taskId: string, projectId: string) {
  revalidatePath(`/tasks/${taskId}`);
  revalidatePath(`/projects/${projectId}`); // the "3/5" on the kanban card
}

// Load a checklist item together with its task's permissions
async function loadItem(itemId: string) {
  const user = await requireUser();
  const id = Id.safeParse(itemId);
  if (!id.success) return null;
  const [item] = await db.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, id.data));
  if (!item) return null;
  const loaded = await loadTaskAccess(user, item.taskId);
  if (!loaded) return null;
  return { user, item, ...loaded };
}

// ---------------- CHECKLIST ----------------

export async function addChecklistItem(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const loaded = await loadTaskAccess(user, String(formData.get("taskId") ?? ""));
  if (!loaded?.canView) return { message: "That task doesn't exist." };
  if (!loaded.canEditChecklist) return denyAccess(user, "add checklist item");
  const values = { text: String(formData.get("text") ?? "") };
  const text = ItemText.safeParse(values.text);
  if (!text.success) return { errors: { text: [text.error.issues[0].message] }, values };

  const added = await db.transaction(async (tx) => {
    const [stats] = await tx
      .select({ n: count(), last: max(taskChecklistItems.position) })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, loaded.task.id));
    if (stats.n >= MAX_CHECKLIST_ITEMS) return false;
    await tx.insert(taskChecklistItems).values({ taskId: loaded.task.id, text: text.data, position: (stats.last ?? -1) + 1, createdById: user.id });
    return true;
  });
  if (!added) return { message: `A checklist can have at most ${MAX_CHECKLIST_ITEMS} items.`, values };
  refresh(loaded.task.id, loaded.task.projectId);
  return { success: "Item added" };
}

// Sets the item to the value the person saw being chosen (not a "flip"),
// so two people ticking at once can't undo each other by accident.
export async function setChecklistItemDone(itemId: string, done: boolean): Promise<{ error?: string }> {
  const loaded = await loadItem(itemId);
  if (!loaded?.canView) return { error: "That item doesn't exist any more." };
  if (!loaded.canEditChecklist) {
    await logSecurityEvent({ type: "permission_denied", userId: loaded.user.id, email: loaded.user.email, detail: "tick checklist item" });
    return { error: "You can't change this checklist." };
  }
  await db.update(taskChecklistItems).set({ done: done === true }).where(eq(taskChecklistItems.id, loaded.item.id));
  refresh(loaded.task.id, loaded.task.projectId);
  return {};
}

export async function moveChecklistItem(itemId: string, direction: "up" | "down"): Promise<{ error?: string }> {
  const loaded = await loadItem(itemId);
  if (!loaded?.canView) return { error: "That item doesn't exist any more." };
  if (!loaded.canEditChecklist) return { error: "You can't change this checklist." };
  if (direction !== "up" && direction !== "down") return { error: "Unknown direction." };
  // Recompute every position inside one transaction (writers queue up), so
  // two quick moves always leave a clean 0, 1, 2… order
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
  refresh(loaded.task.id, loaded.task.projectId);
  return {};
}

export async function deleteChecklistItem(itemId: string): Promise<{ error?: string }> {
  const loaded = await loadItem(itemId);
  if (!loaded?.canView) return { error: "That item doesn't exist any more." };
  if (!loaded.canEditChecklist) {
    await logSecurityEvent({ type: "permission_denied", userId: loaded.user.id, email: loaded.user.email, detail: "delete checklist item" });
    return { error: "You can't change this checklist." };
  }
  await db.delete(taskChecklistItems).where(eq(taskChecklistItems.id, loaded.item.id));
  refresh(loaded.task.id, loaded.task.projectId);
  return {};
}

// ---------------- ATTACHMENTS ----------------

async function attachTarget(formData: FormData) {
  const user = await requireUser();
  const loaded = await loadTaskAccess(user, String(formData.get("taskId") ?? ""));
  return { user, loaded };
}

async function recordAttachment(
  user: { id: string },
  loaded: NonNullable<Awaited<ReturnType<typeof loadTaskAccess>>>,
  file: { name: string; path: string; mime: string; size: number },
): Promise<FormState> {
  const saved = await db.transaction(async (tx) => {
    const [n] = await tx.select({ n: count() }).from(taskAttachments).where(eq(taskAttachments.taskId, loaded.task.id));
    if (n.n >= MAX_ATTACHMENTS_PER_TASK) return false;
    await tx.insert(taskAttachments).values({
      taskId: loaded.task.id,
      fileName: file.name,
      filePath: file.path,
      contentType: file.mime,
      size: file.size,
      uploadedById: user.id,
    });
    await logActivity(
      {
        actorId: user.id,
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
  if (!saved) {
    await deleteFile(file.path);
    return { message: `A task can have at most ${MAX_ATTACHMENTS_PER_TASK} files.` };
  }
  refresh(loaded.task.id, loaded.task.projectId);
  return { success: `"${file.name}" attached` };
}

const FileName = z.string().trim().min(1).max(200);

// Local disk mode (development, tests): the file comes in the form
export async function uploadAttachment(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, loaded } = await attachTarget(formData);
  if (!loaded?.canView) return { message: "That task doesn't exist." };
  if (!loaded.canAttach) return denyAccess(user, "attach file to task");
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { errors: { file: ["Choose a file"] } };
  if (file.size > MAX_ATTACHMENT_BYTES) return { errors: { file: ["The file is bigger than 20 MB"] } };
  const name = FileName.safeParse(file.name);
  if (!name.success) return { errors: { file: ["The file needs a shorter name"] } };
  const limit = await rateLimit("upload", `attach:${user.id}`, user.id);
  if (!limit.ok) return { message: limit.message };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectAttachment(name.data, bytes, true);
  if ("error" in kind) return { errors: { file: [kind.error] } };
  const path = `${attachmentPrefix(loaded.task.id)}${randomToken().slice(0, 12)}-${safeBaseName(name.data)}.${kind.ext}`;
  await saveFile(path, bytes, kind.mime);
  return recordAttachment(user, loaded, { name: name.data, path, mime: kind.mime, size: file.size });
}

// Blob mode (the live site): the browser already uploaded the file to
// `pathname`. Check it from its bytes; anything wrong deletes it.
export async function registerAttachment(_prev: FormState, formData: FormData): Promise<FormState> {
  const { user, loaded } = await attachTarget(formData);
  if (!loaded?.canView) return { message: "That task doesn't exist." };
  const pathname = String(formData.get("pathname") ?? "");
  const prefix = attachmentPrefix(loaded.task.id);
  if (!pathname.startsWith(prefix) || !/^[a-z0-9._-]{1,140}$/i.test(pathname.slice(prefix.length))) {
    return { message: "That upload doesn't belong to this task." };
  }
  const [already] = await db.select({ id: taskAttachments.id }).from(taskAttachments).where(eq(taskAttachments.filePath, pathname));
  if (already) return { message: "This file was already added." };
  const fail = async (message: string) => {
    await deleteFile(pathname);
    return { message };
  };
  if (!loaded.canAttach) {
    await deleteFile(pathname);
    return denyAccess(user, "attach file to task");
  }
  const name = FileName.safeParse(formData.get("fileName") ?? "");
  if (!name.success) return fail("The file needs a name.");
  const limit = await rateLimit("upload", `attach:${user.id}`, user.id);
  if (!limit.ok) return fail(limit.message);
  const info = await inspectFile(pathname, TEXT_CHECK_BYTES);
  if (!info) return { message: "The upload didn't arrive. Please try again." };
  if (info.size > MAX_ATTACHMENT_BYTES) return fail("The file is bigger than 20 MB.");
  const kind = detectAttachment(name.data, info.firstBytes, info.size <= TEXT_CHECK_BYTES);
  if ("error" in kind) return fail(kind.error);
  // The stored name must end in the same extension the bytes were checked for
  if (!pathname.toLowerCase().endsWith(`.${kind.ext}`)) {
    return fail("The file name doesn't match its type.");
  }
  return recordAttachment(user, loaded, { name: name.data, path: pathname, mime: kind.mime, size: info.size });
}

export async function deleteAttachment(formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const id = Id.safeParse(formData.get("attachmentId"));
  if (!id.success) return { message: "That file doesn't exist." };
  const [file] = await db.select().from(taskAttachments).where(eq(taskAttachments.id, id.data));
  if (!file) return { message: "That file doesn't exist." };
  const loaded = await loadTaskAccess(user, file.taskId);
  if (!loaded?.canView) return { message: "That file doesn't exist." };
  if (!loaded.canManage && file.uploadedById !== user.id) return denyAccess(user, "delete task attachment");
  const removed = await db
    .delete(taskAttachments)
    .where(and(eq(taskAttachments.id, file.id), eq(taskAttachments.taskId, loaded.task.id)))
    .returning({ id: taskAttachments.id });
  if (removed.length) await deleteFile(file.filePath);
  refresh(loaded.task.id, loaded.task.projectId);
  return { success: `"${file.fileName}" deleted` };
}
