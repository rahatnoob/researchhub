"use server";

import { and, count, eq, isNull, or, sum } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { driveConnections, groupPdfPublications, groupPdfTransfers, researchDriveFiles, researchGroups, users, zoteroFiles } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { decrypt, encrypt } from "@/lib/crypto";
import type { FormState } from "@/lib/form-state";
import { managedDriveScope, researchDestination } from "@/lib/drive-policy";
import { driveOAuth, personalDrive } from "@/lib/personal-drive";
import { prepareTransferredPublication } from "@/lib/pdf-publication";
import { rateLimit } from "@/lib/rate-limit";
import { driveFileRecord, fetchDriveFile, openDriveUpload, sendDrivePart } from "@/lib/research-drive";
import { isResearchDriveKey } from "@/lib/storage-drive-key";
import { getEffectiveGroupPermissions, getMemberRbac } from "@/lib/rbac";
import { getTenantApiAccess, getTenantMembership } from "@/lib/tenant";
import { PART, QUOTA, storageScope } from "@/lib/zotero";

async function transferFile(slug: string, groupId: string, fileId: string) {
  if (!slug || !groupId || !fileId || [slug, groupId, fileId].some((value) => value.length > 100)) return null;
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return null;
  const { ctx } = access;
  const scope = await storageScope(ctx.user.id, groupId);
  if (!scope?.path.startsWith(ctx.basePath + "/")) return null;
  const [file] = await db.select().from(zoteroFiles).where(and(eq(zoteroFiles.id, fileId), eq(zoteroFiles.groupId, groupId)));
  if (!file || file.received !== file.size || !isResearchDriveKey(file.parts[0] ?? "")) return null;
  const record = await driveFileRecord(file.parts[0]);
  if (!record || record.contentType !== "application/pdf") return null;
  return { ctx, scope, file, record };
}

export async function offerGroupPdfTransfer(form: FormData): Promise<FormState> {
  const slug = String(form.get("slug") ?? "");
  const groupId = String(form.get("groupId") ?? "");
  const fileId = String(form.get("fileId") ?? "");
  const target = await transferFile(slug, groupId, fileId);
  if (!target) return { message: "PDF unavailable." };
  const { ctx, scope, record, file } = target;
  const limit = await rateLimit("settings", ctx.user.id, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { message: limit.message };
  if (form.get("operation") === "cancel") {
    await db.delete(groupPdfTransfers).where(and(
      eq(groupPdfTransfers.fileId, file.id),
      file.owner === ctx.user.id ? undefined : or(
        eq(groupPdfTransfers.recipientId, ctx.user.id), eq(groupPdfTransfers.requestedBy, ctx.user.id),
      ),
    ));
    revalidatePath(scope.path);
    return { success: "Transfer offer closed." };
  }
  const operation = form.get("operation");
  let recipientId: string;
  let policyDestination: string | null = null;
  if (operation === "policy") {
    const admin = await managedDriveScope(slug, groupId);
    if (!admin) return { message: "Group management permission is required." };
    const selected = await researchDestination(file.owner, ctx.tenant.id, groupId);
    if (selected.type !== "drive" || selected.connection.id === record.connectionId) {
      return { message: "The current policy has no different connected destination." };
    }
    if (!(await mayMovePolicyFile(ctx.user.id, ctx.tenant.id, groupId, record.connectionId, selected.connection.id))) {
      return { message: "Workspace management permission is required for this move." };
    }
    recipientId = file.owner;
    policyDestination = selected.connection.id;
  } else {
    if (operation !== "offer" || file.owner !== ctx.user.id || !scope.canAdd) {
      return { message: "Only the current holder can offer this transfer." };
    }
    const ownerDrive = await personalDrive(ctx.user.id);
    if (ownerDrive?.id !== record.connectionId) return { message: "This PDF uses group or workspace storage." };
    const email = String(form.get("recipient") ?? "").trim().toLowerCase().slice(0, 254);
    const recipient = await db.query.users.findFirst({ where: and(eq(users.email, email), eq(users.disabled, false)) });
    if (!recipient || recipient.id === ctx.user.id || !(await storageScope(recipient.id, groupId))?.canAdd) {
      return { message: "Choose another group member who can upload to this library." };
    }
    recipientId = recipient.id;
  }
  const existing = await db.query.groupPdfTransfers.findFirst({ where: eq(groupPdfTransfers.fileId, file.id) });
  if (existing && existing.expiresAt > new Date()) return { message: "Cancel the existing offer before starting another." };
  const offer = {
    fileId: file.id, transferId: crypto.randomUUID(), uploaderId: file.owner, recipientId,
    kind: policyDestination ? "policy" as const : "ownership" as const,
    requestedBy: ctx.user.id, destinationConnectionId: policyDestination,
    sourceFileId: record.fileId, sourceConnectionId: record.connectionId,
    expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
  };
  await db.insert(groupPdfTransfers).values(offer).onConflictDoUpdate({
    target: groupPdfTransfers.fileId,
    set: { ...offer, received: 0, session: null },
    setWhere: eq(groupPdfTransfers.transferId, existing?.transferId ?? ""),
  });
  revalidatePath(scope.path);
  return { success: policyDestination
    ? "Drive move requested. The uploader can review it in the group library."
    : "Transfer offered. The recipient can accept it in the group library." };
}

async function mayMovePolicyFile(requester: string, tenantId: string, groupId: string, sourceId: string, destinationId: string) {
  const [member, user, group, source, destination] = await Promise.all([
    getTenantMembership(tenantId, requester),
    db.query.users.findFirst({ where: eq(users.id, requester) }),
    db.query.researchGroups.findFirst({ where: and(eq(researchGroups.id, groupId), eq(researchGroups.tenantId, tenantId)) }),
    db.query.driveConnections.findFirst({ where: eq(driveConnections.id, sourceId) }),
    db.query.driveConnections.findFirst({ where: eq(driveConnections.id, destinationId) }),
  ]);
  if (!member || member.disabled || !user || user.disabled || !group || !source || !destination) return false;
  const access = await getEffectiveGroupPermissions({ tenantId, userId: requester, role: member.role }, groupId, {
    supervisorId: group.supervisorId,
  });
  if (!access.permissions.has("manage_group")) return false;
  if (source.scope === "workspace" || destination.scope === "workspace") {
    return (await getMemberRbac(tenantId, requester, member.role)).permissions.has("manage_workspace");
  }
  return true;
}

export async function copyGroupPdfPart(slug: string, groupId: string, fileId: string, transferId: string) {
  const target = await transferFile(slug, groupId, fileId);
  if (!target) return { error: "PDF unavailable." };
  const { ctx, scope, record, file } = target;
  const key = and(eq(groupPdfTransfers.fileId, file.id), eq(groupPdfTransfers.transferId, transferId));
  const [offer] = await db.select().from(groupPdfTransfers).where(key);
  if (!offer || offer.recipientId !== ctx.user.id || offer.uploaderId !== file.owner ||
      offer.expiresAt <= new Date() || !scope.canAdd || offer.sourceConnectionId !== record.connectionId ||
      offer.sourceFileId !== record.fileId || !(await storageScope(file.owner, groupId))) {
    return { error: "The transfer offer is unavailable." };
  }
  const limit = await rateLimit("zotero", `transfer:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };
  const config = driveOAuth();
  const policy = offer.kind === "policy"
    ? await researchDestination(ctx.user.id, ctx.tenant.id, groupId)
    : null;
  const destination = offer.kind === "policy"
    ? policy?.type === "drive" ? policy.connection : null
    : await personalDrive(ctx.user.id);
  if (!config || !destination?.sealedToken || (offer.destinationConnectionId && offer.destinationConnectionId !== destination.id)) {
    return { error: "Connect your individual Google Drive before accepting." };
  }
  if (offer.kind === "policy" && (!offer.requestedBy ||
      !(await mayMovePolicyFile(offer.requestedBy, ctx.tenant.id, groupId, record.connectionId, destination.id)))) {
    return { error: "An authorized admin must request the move under the current storage policy." };
  }
  if (offer.kind === "ownership" && destination.googleSubject === (await db.query.driveConnections.findFirst({
    where: eq(driveConnections.id, record.connectionId),
  }))?.googleSubject) return { error: "Choose a recipient with a separate Google Drive account." };

  if (!offer.session) {
    const session = await openDriveUpload(destination, file.name, "application/pdf", file.size).catch(() => null);
    if (!session) return { error: "Could not start copying to the recipient’s Drive." };
    await db.update(groupPdfTransfers).set({
      session: encrypt(session, config.key).toString("base64"), destinationConnectionId: destination.id,
    }).where(and(key, eq(groupPdfTransfers.received, 0), eq(groupPdfTransfers.recipientId, ctx.user.id),
      isNull(groupPdfTransfers.session)));
    return { received: 0, size: file.size };
  }

  const start = offer.received;
  const end = Math.min(start + PART, file.size) - 1;
  const source = await fetchDriveFile(record, `bytes=${start}-${end}`).catch(() => null);
  if (!source?.body) return { error: "The original Drive is unavailable." };
  const bytes = new Uint8Array(await source.arrayBuffer());
  if (bytes.byteLength !== end - start + 1) return { error: "The source returned incomplete data." };
  const session = decrypt(Buffer.from(offer.session, "base64"), config.key).toString();
  const copied = await sendDrivePart(session, bytes, start, file.size);
  if (!copied) return { error: "Drive could not confirm the copy. Resume the transfer to retry." };
  if (!copied.fileId) {
    await db.update(groupPdfTransfers).set({ received: copied.received }).where(and(key, eq(groupPdfTransfers.received, start)));
    return { received: copied.received, size: file.size };
  }
  const newFileId = copied.fileId;
  if (copied.digest?.toLowerCase() !== file.digest.toLowerCase()) return { error: "The copied PDF failed its checksum. Cancel the offer and start again." };
  const publication = await db.query.groupPdfPublications.findFirst({ where: eq(groupPdfPublications.fileId, file.id) });
  const revision = publication?.audience
    ? await prepareTransferredPublication({ ...record, connectionId: destination.id, fileId: newFileId }, file.digest).catch(() => null)
    : null;
  if (publication?.audience && !revision) return { error: "The public link could not be verified on the destination. Resume to retry." };
  const saved = await db.transaction(async (tx) => {
    const [active] = await tx.select().from(groupPdfTransfers).where(and(key, eq(groupPdfTransfers.received, start)));
    if (!active || active.expiresAt <= new Date()) return false;
    const [current] = await tx.select().from(zoteroFiles).where(and(eq(zoteroFiles.id, file.id), eq(zoteroFiles.owner, file.owner)));
    if (current?.parts[0] !== record.key) return false;
    const grant = await tx.query.groupPdfPublications.findFirst({ where: eq(groupPdfPublications.fileId, file.id) });
    if (grant?.audience && !revision) return false;
    if (offer.kind === "policy") {
      const selected = await researchDestination(ctx.user.id, ctx.tenant.id, groupId, tx);
      if (selected.type !== "drive" || selected.connection.id !== destination.id) return false;
    }
    const [usage] = await tx.select({ bytes: sum(zoteroFiles.size), count: count() }).from(zoteroFiles)
      .where(eq(zoteroFiles.owner, ctx.user.id));
    if (offer.kind === "ownership" &&
        (!Number.isFinite(QUOTA) || Number(usage.bytes) + file.size > QUOTA || usage.count >= 30000)) return false;
    const [updated] = await tx.update(researchDriveFiles).set({ fileId: newFileId, connectionId: destination.id })
      .where(and(eq(researchDriveFiles.key, record.key), eq(researchDriveFiles.fileId, record.fileId),
        eq(researchDriveFiles.connectionId, record.connectionId))).returning({ key: researchDriveFiles.key });
    if (!updated) return false;
    if (grant) {
      await tx.update(groupPdfPublications).set({
        ...(grant.audience && revision ? revision : {}),
        requestedAudience: null, requestId: null, updatedAt: new Date(),
      }).where(eq(groupPdfPublications.fileId, file.id));
    }
    await tx.update(zoteroFiles).set({ owner: ctx.user.id }).where(eq(zoteroFiles.id, file.id));
    await tx.delete(groupPdfTransfers).where(key);
    await logActivity({
      tenantId: ctx.tenant.id, groupId, actorId: ctx.user.id,
      action: offer.kind === "policy" ? "accepted a verified Drive policy move" : "accepted a verified group PDF transfer", entityType: "zotero_pdf", entityId: file.id,
    }, tx);
    return true;
  });
  if (!saved) return { error: "The offer, quota or publication changed. Check the transfer before resuming." };
  revalidatePath(scope.path);
  return { received: file.size, size: file.size, done: true };
}

