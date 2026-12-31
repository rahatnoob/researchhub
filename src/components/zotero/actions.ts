"use server";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { zoteroKeys as keys, zoteroFiles as files } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { randomToken, sha256 } from "@/lib/crypto";
import { storageScope } from "@/lib/zotero";
import { deleteFile } from "@/lib/storage";
import { rateLimit } from "@/lib/rate-limit";

export async function keyAction(_: string, fd: FormData) {
  const user = await requireUser();
  const scope = String(fd.get("scope") ?? "");
  const access = await storageScope(user.id, scope || null);
  if (!access?.canAdd) return "Storage access denied.";
  const limit = await rateLimit("settings", user.id, user.id);
  if (!limit.ok) return limit.message;
  const token = fd.get("op") === "issue" ? "rh_" + randomToken() : "";
  await db.transaction(async (tx) => {
    await tx.delete(keys).where(and(eq(keys.owner, user.id), eq(keys.scope, scope)));
    if (token)
      await tx
        .insert(keys)
        .values({
          scope,
          owner: user.id,
          sessionVersion: user.sessionVersion,
          digest: sha256(token),
          expires: new Date(Date.now() + 90 * 86400000),
        });
  });
  revalidatePath(access.path);
  return token || "Connector revoked";
}

export async function removeBackup(fd: FormData) {
  const user = await requireUser();
  const groupId = String(fd.get("scope") ?? "") || null;
  const access = await storageScope(user.id, groupId);
  if (!access) return { message: "Access denied" };
  const [row] = await db
    .delete(files)
    .where(
      and(
        eq(files.id, String(fd.get("id"))),
        groupId ? eq(files.groupId, groupId) : isNull(files.groupId),
        groupId && access.canManage ? undefined : eq(files.owner, user.id),
      ),
    )
    .returning();
  if (!row) return { message: "File unavailable" };
  await Promise.all(row.parts.map(deleteFile));
  revalidatePath(access.path);
  return { success: "ResearchHub copy removed" };
}
