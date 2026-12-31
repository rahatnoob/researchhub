"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { groupPdfPublications, zoteroFiles } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { managedDriveScope } from "@/lib/drive-policy";
import type { FormState } from "@/lib/form-state";
import { preparePublication } from "@/lib/pdf-publication";
import { rateLimit } from "@/lib/rate-limit";
import { isResearchDriveKey } from "@/lib/storage-drive-key";
import { getTenantApiAccess } from "@/lib/tenant";
import { storageScope } from "@/lib/zotero";

export async function changePdfPublication(form: FormData): Promise<FormState> {
  const fileId = String(form.get("fileId") ?? "").slice(0, 100);
  const slug = String(form.get("slug") ?? "").slice(0, 100);
  const groupId = String(form.get("groupId") ?? "").slice(0, 100);
  if (!fileId || !slug || !groupId) return { message: "PDF unavailable." };
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return { message: "PDF unavailable." };
  const { ctx } = access;
  if (groupId === "personal") {
    const [file] = await db.select().from(zoteroFiles).where(and(
      eq(zoteroFiles.id, fileId), eq(zoteroFiles.owner, ctx.user.id),
      eq(zoteroFiles.personalLibrary, true), isNull(zoteroFiles.groupId),
    ));
    if (!file) return { message: "PDF unavailable." };
    const limit = await rateLimit("settings", ctx.user.id, ctx.user.id);
    if (!limit.ok) return { message: limit.message };
    if (form.get("operation") === "revoke") {
      await db.delete(groupPdfPublications).where(eq(groupPdfPublications.fileId, fileId));
      revalidatePath("/account/zotero");
      return { success: "Wider PDF access revoked." };
    }
    const audience = form.get("audience");
    if (form.get("operation") !== "request" || (audience !== "registered" && audience !== "public")) {
      return { message: "Invalid visibility." };
    }
    const source = await preparePublication(file).catch(() => null);
    if (!source) return { message: "The PDF changed in Drive or its publication copy is unavailable." };
    const grant = { ...source, audience, updatedAt: new Date(), approvedBy: ctx.user.id } as const;
    await db.insert(groupPdfPublications).values({ fileId, ...grant })
      .onConflictDoUpdate({ target: groupPdfPublications.fileId, set: grant });
    revalidatePath("/account/zotero");
    return { success: "PDF published." };
  }
  const scope = await storageScope(ctx.user.id, groupId);
  if (!scope?.path.startsWith(ctx.basePath + "/")) return { message: "PDF unavailable." };
  const limit = await rateLimit("settings", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };
  const [file] = await db.select().from(zoteroFiles).where(and(eq(zoteroFiles.id, fileId), eq(zoteroFiles.groupId, groupId)));
  if (!file || file.size !== file.received || !isResearchDriveKey(file.parts[0] ?? "")) {
    return { message: "Publication requires a complete Drive PDF." };
  }

  const action = form.get("operation");
  const owner = file.owner === ctx.user.id;
  const admin = (action !== "request" && await managedDriveScope(slug, groupId)) || null;
  const now = new Date();
  const result = (message: string) => {
    revalidatePath(scope.path);
    return { success: message };
  };

  if (action === "request") {
    const audience = form.get("audience");
    if (!owner || !scope.canAdd || (audience !== "registered" && audience !== "public")) return { message: "Publication request denied." };
    const request = { requestedAudience: audience, requestId: crypto.randomUUID(), updatedAt: now } as const;
    await db.transaction(async (tx) => {
      await tx.insert(groupPdfPublications).values({ fileId, ...request })
        .onConflictDoUpdate({ target: groupPdfPublications.fileId, set: request });
      await logActivity({ tenantId: ctx.tenant.id, groupId, actorId: ctx.user.id,
        action: `requested ${audience} PDF access`, entityType: "zotero_pdf", entityId: fileId }, tx);
    });
    return result("Publication requested.");
  }

  if (action === "revoke" && (owner || admin)) {
    await db.transaction(async (tx) => {
      await tx.delete(groupPdfPublications).where(eq(groupPdfPublications.fileId, fileId));
      await logActivity({ tenantId: ctx.tenant.id, groupId, actorId: ctx.user.id,
        action: "revoked PDF publication", entityType: "zotero_pdf", entityId: fileId }, tx);
    });
    return result("Wider PDF access revoked.");
  }

  if (!admin || (action !== "approve" && action !== "reject")) return { message: "Group admin approval is required." };
  const requestId = String(form.get("requestId") ?? "");
  const key = and(eq(groupPdfPublications.fileId, fileId), eq(groupPdfPublications.requestId, requestId));
  const [request] = await db.select().from(groupPdfPublications).where(key);
  if (!request?.requestedAudience) return { message: "This request changed. Reload to see the current request." };
  const uploaderAccess = action === "approve" ? await storageScope(file.owner, groupId) : null;
  if (action === "approve" && !uploaderAccess?.canAdd) return { message: "The uploader no longer has permission to publish." };
  const source = action === "approve" ? await preparePublication(file).catch(() => null) : null;
  if (action === "approve" && !source) return { message: "The PDF changed in Drive or its approved version could not be saved." };
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.update(groupPdfPublications).set({
      requestedAudience: null, requestId: null, updatedAt: now,
      ...(source ? { ...source, audience: request.requestedAudience, approvedBy: ctx.user.id } : {}),
    }).where(key).returning({ fileId: groupPdfPublications.fileId });
    if (!row) return false;
    await logActivity({ tenantId: ctx.tenant.id, groupId, actorId: ctx.user.id,
      action: source ? `approved ${request.requestedAudience} PDF access` : "rejected PDF publication",
      entityType: "zotero_pdf", entityId: fileId }, tx);
    return true;
  });
  return updated ? result(source ? "PDF publication approved." : "Publication request declined.")
    : { message: "This request changed. Reload to see the current request." };
}
