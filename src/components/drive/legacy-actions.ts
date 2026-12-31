"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { researchDriveFiles, researchFileMigrations } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { researchDestination } from "@/lib/drive-policy";
import { driveOAuth } from "@/lib/personal-drive";
import { rateLimit } from "@/lib/rate-limit";
import { fetchDriveFile, openDriveUpload, sendDrivePart } from "@/lib/research-drive";
import { legacyFileRecord, migrationTarget, type MigrationKind } from "@/lib/research-migration-target";
import { legacyFileSize, readLegacyRange } from "@/lib/storage";
import { DRIVE_UPLOAD_PART } from "@/lib/storage-drive-key";
import { getTenantApiAccess } from "@/lib/tenant";

export async function migrateResearchFile(slug: string, kind: MigrationKind, id: string) {
  if (!["manuscript", "study", "attachment"].includes(kind) || id.length > 100 || slug.length > 100) return { error: "File unavailable." };
  const access = await getTenantApiAccess(slug);
  if (!access.ok) return { error: "File unavailable." };
  const { ctx } = access;
  const target = await migrationTarget(ctx, kind, id);
  if (!target) return { error: "You do not have permission to migrate this file." };
  const limit = await rateLimit("zotero", `file-migration:${ctx.user.id}`, ctx.user.id, { tenantId: ctx.tenant.id });
  if (!limit.ok) return { error: limit.message };
  const key = eq(researchFileMigrations.key, target.key);
  const [job] = await db.select().from(researchFileMigrations).where(key);
  if (job?.completedAt) return { done: true, uploaded: job.size, verified: job.size, size: job.size };
  const config = driveOAuth();
  const destination = await researchDestination(ctx.user.id, ctx.tenant.id, target.groupId);
  if (!config || destination.type !== "drive") return { error: "Connect the selected Google Drive before migrating." };
  if (job && (job.connectionId !== destination.connection.id || job.uploadedBy !== ctx.user.id)) {
    return { error: "The destination policy changed during migration." };
  }
  if (!job) {
    const size = await legacyFileSize(target.key).catch(() => null);
    if (!size || !Number.isSafeInteger(size) || size <= 0) return { error: "The legacy file is unavailable." };
    const session = await openDriveUpload(destination.connection, target.name, target.contentType, size).catch(() => null);
    if (!session) return { error: "Could not start a Drive upload. Check the connection and available space." };
    await db.insert(researchFileMigrations).values({
      key: target.key, uploadedBy: ctx.user.id, connectionId: destination.connection.id, size,
      session: encrypt(session, config.key).toString("base64"),
    }).onConflictDoNothing();
    return { uploaded: 0, verified: 0, size };
  }

  const verifying = !!job.driveFileId;
  const start = verifying ? job.verifiedBytes : job.uploadedBytes;
  const end = Math.min(start + DRIVE_UPLOAD_PART, job.size) - 1;
  const original = await readLegacyRange(target.key, start, end, job.size).catch(() => null);
  if (!original) return { error: "The legacy file changed or could not be read. Its location is unchanged." };
  if (!job.driveFileId) {
    if (!job.session) return { error: "The upload session is unavailable." };
    const session = decrypt(Buffer.from(job.session, "base64"), config.key).toString();
    const sent = await sendDrivePart(session, original, start, job.size);
    if (!sent) return { error: "Drive did not confirm the copy. Resume to retry." };
    await db.update(researchFileMigrations).set({
      uploadedBytes: sent.received, ...(sent.fileId ? { driveFileId: sent.fileId, session: null } : {}),
    }).where(and(key, eq(researchFileMigrations.uploadedBytes, start), isNull(researchFileMigrations.completedAt)));
    return { uploaded: sent.received, verified: 0, size: job.size };
  }

  const fileId = job.driveFileId;
  const copy = await fetchDriveFile({ fileId, connectionId: job.connectionId, size: job.size }, `bytes=${start}-${end}`)
    .catch(() => null);
  if (!copy?.body) return { error: "The Drive copy is unavailable. Resume to retry." };
  const received = new Uint8Array(await copy.arrayBuffer());
  if (received.length !== original.length || !received.every((byte, index) => byte === original[index])) {
    return { error: "The Drive copy failed verification. ResearchHub will continue using the original file." };
  }
  const verified = end + 1;
  const progress = and(key, eq(researchFileMigrations.verifiedBytes, start), isNull(researchFileMigrations.completedAt));
  if (verified < job.size) {
    await db.update(researchFileMigrations).set({ verifiedBytes: verified }).where(progress);
    return { uploaded: job.size, verified, size: job.size };
  }
  const committed = await db.transaction(async (tx) => {
    const [current] = await legacyFileRecord(kind, id, ctx.user.id, tx);
    if (current?.key !== target.key) return false;
    const selected = await researchDestination(ctx.user.id, ctx.tenant.id, target.groupId, tx);
    if (selected.type !== "drive" || selected.connection.id !== job.connectionId) return false;
    const [finished] = await tx.update(researchFileMigrations).set({ verifiedBytes: verified, completedAt: new Date() })
      .where(progress).returning({ key: researchFileMigrations.key });
    if (!finished) return false;
    await tx.insert(researchDriveFiles).values({
      key: target.key, fileId, connectionId: job.connectionId, size: job.size,
      uploadedBy: ctx.user.id, contentType: target.contentType, claimedAt: new Date(),
    });
    return true;
  });
  if (!committed) return { error: "The storage policy or workflow changed during verification." };
  revalidatePath(ctx.basePath + "/storage");
  return { done: true, uploaded: job.size, verified, size: job.size };
}
