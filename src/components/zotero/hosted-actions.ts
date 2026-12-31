"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { driveConnections, zoteroKeys } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { randomToken, sha256 } from "@/lib/crypto";
import { personalDrive } from "@/lib/personal-drive";
import { rateLimit } from "@/lib/rate-limit";
import { DAV_SCOPE, storageScope } from "@/lib/zotero";

export async function hostedKeyAction(_: string, data: FormData) {
  const user = await requireUser();
  const operation = data.get("operation");
  const limit = await rateLimit("settings", user.id, user.id);
  if (!limit.ok) return limit.message;
  if (!["issue", "revoke", "disconnect"].includes(String(operation))) return "Unknown operation.";
  const connection = await personalDrive(user.id);
  if (operation === "issue" && (!process.env.ZOTERO_WEBDAV_ORIGIN?.startsWith("https://") || !connection?.sealedToken || !(await storageScope(user.id, null)))) {
    return "Connect your Google Drive before generating a WebDAV password.";
  }

  const password = operation === "issue" ? "rh_" + randomToken() : "";
  await db.transaction(async (tx) => {
    await tx.delete(zoteroKeys).where(and(eq(zoteroKeys.owner, user.id), eq(zoteroKeys.scope, DAV_SCOPE)));
    if (password) {
      await tx.insert(zoteroKeys).values({
        owner: user.id,
        scope: DAV_SCOPE,
        digest: sha256(password),
        sessionVersion: user.sessionVersion,
        expires: new Date(Date.now() + 90 * 86_400_000),
      });
    }
    if (operation === "disconnect" && connection) {
      await tx.update(driveConnections).set({ sealedToken: null }).where(eq(driveConnections.id, connection.id));
    }
  });
  revalidatePath("/account/zotero");
  if (password) return password;
  return operation === "disconnect" ? "Drive disconnected." : "WebDAV password revoked.";
}
