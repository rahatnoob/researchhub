import "server-only";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/db";
import { driveConnections, researchDriveFiles } from "@/db/schema";
import { driveAccess, driveFiles, driveRequest } from "@/lib/personal-drive";

type DriveConnection = typeof driveConnections.$inferSelect;

export async function openDriveUpload(connection: DriveConnection, name: string, contentType: string, size: number) {
  const token = await driveAccess(connection);
  if (!token) return null;
  const response = await driveRequest("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,sha256Checksum", token, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Upload-Content-Length": String(size),
      "X-Upload-Content-Type": contentType,
    },
    body: JSON.stringify({ name, parents: [connection.folderId], mimeType: contentType }),
  });
  return response.ok ? validatedUploadUrl(response.headers.get("Location") ?? "").href : null;
}

export function validatedUploadUrl(value: string) {
  const url = new URL(value);
  if (url.origin !== "https://www.googleapis.com" || !url.pathname.startsWith("/upload/drive/")) {
    throw new Error("Invalid Drive upload session");
  }
  return url;
}

export async function sendDrivePart(session: string, bytes: Uint8Array<ArrayBuffer>, offset: number, size: number) {
  const url = validatedUploadUrl(session);
  const send = (range: string, body?: Uint8Array<ArrayBuffer>) => fetch(url, {
    method: "PUT",
    redirect: "manual",
    cache: "no-store",
    headers: { "Content-Range": range, "Content-Length": String(body?.length ?? 0) },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const end = offset + bytes.length;
  let start = offset;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await send(`bytes ${start}-${end - 1}/${size}`, bytes.subarray(start - offset))
      .catch(() => null);
    // Recover when Google received bytes but the response was lost.
    const result = response && (response.ok || response.status === 308)
      ? response
      : await send(`bytes */${size}`).catch(() => null);
    if (result?.ok) {
      const file = await result.json().catch(() => null);
      if (typeof file?.id === "string" && Number(file.size) === size && end === size) {
        return { received: size, fileId: file.id, digest: typeof file.sha256Checksum === "string" ? file.sha256Checksum : null };
      }
      return null;
    }
    if (result?.status !== 308) return null;
    const match = /^bytes=0-(\d+)$/.exec(result.headers.get("Range") ?? "");
    const received = match ? Number(match[1]) + 1 : 0;
    if (received === end && end < size) return { received, fileId: null, digest: null };
    if (!Number.isSafeInteger(received) || received < offset || received >= end) return null;
    start = received;
  }
  return null;
}

export function driveFileRecord(key: string, store: DbOrTx = db) {
  return store.query.researchDriveFiles.findFirst({ where: eq(researchDriveFiles.key, key) });
}

export async function registeredDriveFile(key: string, userId: string, connectionId: string) {
  const file = await driveFileRecord(key);
  return file?.uploadedBy === userId && file.connectionId === connectionId && file.claimedAt === null ? file : null;
}

export async function claimDriveFile(store: DbOrTx, key: string, userId: string, connectionId: string) {
  const [file] = await store.update(researchDriveFiles).set({ claimedAt: new Date() }).where(and(
    eq(researchDriveFiles.key, key),
    eq(researchDriveFiles.uploadedBy, userId),
    eq(researchDriveFiles.connectionId, connectionId),
    isNull(researchDriveFiles.claimedAt),
  )).returning({ key: researchDriveFiles.key });
  return !!file;
}

export async function fetchDriveFile(file: Pick<typeof researchDriveFiles.$inferSelect, "fileId" | "connectionId" | "size">, range?: string) {
  const connection = await db.query.driveConnections.findFirst({ where: eq(driveConnections.id, file.connectionId) });
  if (!connection) return null;
  const token = await driveAccess(connection);
  if (!token) return null;
  const response = await driveRequest(`${driveFiles}/${encodeURIComponent(file.fileId)}?alt=media`, token, {
    headers: range ? { Range: range } : undefined,
    signal: AbortSignal.timeout(180_000),
  });
  if (response.ok && range) {
    const requested = /^bytes=(\d+)-(\d+)$/.exec(range);
    const contentRange = requested ? `bytes ${requested[1]}-${requested[2]}/${file.size}` : null;
    if (response.status !== 206 || !contentRange || response.headers.get("Content-Range") !== contentRange) {
      await response.body?.cancel();
      return null;
    }
  }
  return response.ok ? response : null;
}

export async function discardDriveFile(file: typeof researchDriveFiles.$inferSelect) {
  const connection = await db.query.driveConnections.findFirst({ where: eq(driveConnections.id, file.connectionId) });
  if (!connection) return;
  const token = await driveAccess(connection);
  if (!token) return;
  const response = await driveRequest(`${driveFiles}/${encodeURIComponent(file.fileId)}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  });
  if (response.ok || response.status === 404) {
    await db.delete(researchDriveFiles).where(and(eq(researchDriveFiles.key, file.key), eq(researchDriveFiles.fileId, file.fileId)));
  }
}

export async function discardDriveFolder(prefix: string) {
  let cursor = "";
  while (true) {
    const files = await db.select().from(researchDriveFiles).where(and(
      gt(researchDriveFiles.key, cursor),
      sql`substr(${researchDriveFiles.key}, 1, ${prefix.length}) = ${prefix}`,
    )).orderBy(asc(researchDriveFiles.key)).limit(10);
    if (!files.length) return;
    await Promise.allSettled(files.map(discardDriveFile));
    cursor = files[files.length - 1].key;
  }
}
