"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { researchDriveFiles, researchGroups, zoteroBlobMigrations, zoteroFiles } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { decrypt, encrypt } from "@/lib/crypto";
import { researchDestination } from "@/lib/drive-policy";
import { driveOAuth } from "@/lib/personal-drive";
import { rateLimit } from "@/lib/rate-limit";
import { openDriveUpload, sendDrivePart } from "@/lib/research-drive";
import { readFile } from "@/lib/storage";
import { isResearchDriveKey, researchDriveKey } from "@/lib/storage-drive-key";
import { PART, storageScope } from "@/lib/zotero";

export async function copyLegacyZoteroPart(fileId: string) {
  const user = await requireUser();
  const key = eq(zoteroBlobMigrations.fileId, fileId.slice(0, 100));
  const [file] = await db.select().from(zoteroFiles).where(and(
    eq(zoteroFiles.id, fileId.slice(0, 100)), eq(zoteroFiles.owner, user.id),
  ));
  if (!file || file.received !== file.size || !file.parts.length) return { error: "File unavailable." };
  const scope = await storageScope(user.id, file.groupId);
  if (!scope?.canAdd) return { error: "You do not have permission to migrate this file." };
  const limit = await rateLimit("zotero", `blob-migration:${user.id}`, user.id);
  if (!limit.ok) return { error: limit.message };
  const [migration] = await db.select().from(zoteroBlobMigrations).where(key);
  if (migration?.verifiedAt && isResearchDriveKey(file.parts[0])) {
    return { done: true, received: file.size, size: file.size };
  }
  if (file.parts.some(isResearchDriveKey)) return { error: "This file already uses Drive." };
  const group = file.groupId ? await db.query.researchGroups.findFirst({ where: eq(researchGroups.id, file.groupId) }) : null;
  const config = driveOAuth();
  const destination = await researchDestination(user.id, group?.tenantId ?? null, file.groupId);
  if (!config || destination.type !== "drive") return { error: "Connect the selected Google Drive before migrating." };
  if (migration && (migration.connectionId !== destination.connection.id ||
      JSON.stringify(migration.sourceParts) !== JSON.stringify(file.parts))) {
    return { error: "The storage policy or source changed. This copy cannot continue." };
  }

  const contentType = file.groupId ? "application/pdf" : "application/octet-stream";
  if (!migration?.session) {
    const session = await openDriveUpload(destination.connection, file.name, contentType, file.size).catch(() => null);
    if (!session) return { error: "Could not start a Drive upload. Check the connection and available space." };
    await db.insert(zoteroBlobMigrations).values({
      fileId: file.id, connectionId: destination.connection.id, sourceParts: file.parts,
      session: encrypt(session, config.key).toString("base64"),
    }).onConflictDoNothing();
    return { received: 0, size: file.size };
  }

  const start = migration.received;
  const path = migration.sourceParts[Math.floor(start / PART)];
  const part = path ? await readFile(path) : null;
  if (!part) return { error: "A legacy storage part is missing." };
  // Blob can report size 0 for streamed ZIPs. Bound the actual read by the
  // expected part length and still require Drive's whole-file SHA-256 below.
  const bytes = new Uint8Array(Math.min(PART, file.size - start));
  const reader = part.stream.getReader();
  let offset = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.byteLength > bytes.length - offset) {
        await reader.cancel();
        return { error: "The legacy storage part exceeds the expected size." };
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== bytes.length) return { error: "The old store returned incomplete bytes." };
  const session = decrypt(Buffer.from(migration.session, "base64"), config.key).toString();
  const sent = await sendDrivePart(session, bytes, start, file.size);
  if (!sent) return { error: "Drive did not confirm the copy. Resume to retry." };
  const currentJob = and(key, eq(zoteroBlobMigrations.received, start), isNull(zoteroBlobMigrations.verifiedAt));
  const driveId = sent.fileId;
  if (!driveId) {
    await db.update(zoteroBlobMigrations).set({ received: sent.received }).where(currentJob);
    return { received: sent.received, size: file.size };
  }
  if (sent.digest?.toLowerCase() !== file.digest.toLowerCase()) {
    return { error: "The Drive copy failed its checksum. The original is still available." };
  }

  const committed = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(zoteroFiles).where(and(eq(zoteroFiles.id, file.id), eq(zoteroFiles.owner, user.id)));
    if (!current || JSON.stringify(current.parts) !== JSON.stringify(migration.sourceParts)) return false;
    const selected = await researchDestination(user.id, group?.tenantId ?? null, file.groupId, tx);
    if (selected.type !== "drive" || selected.connection.id !== migration.connectionId) return false;
    const [job] = await tx.update(zoteroBlobMigrations).set({
      received: file.size, verifiedAt: new Date(), session: null,
    }).where(currentJob).returning({ id: zoteroBlobMigrations.fileId });
    if (!job) return false;
    const driveKey = researchDriveKey(`zotero/${file.id}/`, file.groupId ? "pdf" : "bin");
    await tx.insert(researchDriveFiles).values({
      key: driveKey, fileId: driveId, connectionId: migration.connectionId, uploadedBy: user.id,
      size: file.size, contentType, claimedAt: new Date(),
    });
    await tx.update(zoteroFiles).set({ parts: [driveKey] }).where(eq(zoteroFiles.id, file.id));
    return true;
  });
  if (!committed) return { error: "The file or storage policy changed during verification. The original remains stored." };
  revalidatePath(scope.path);
  return { done: true, received: file.size, size: file.size };
}
