import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { driveConnections, groupPdfPublications, type researchDriveFiles, type zoteroFiles } from "@/db/schema";
import { driveAccess, driveFiles, driveRequest } from "@/lib/personal-drive";
import { driveFileRecord } from "@/lib/research-drive";
import { isResearchDriveKey } from "@/lib/storage-drive-key";

type ZoteroPdf = typeof zoteroFiles.$inferSelect;
type Publication = typeof groupPdfPublications.$inferSelect;
type DrivePdf = Pick<typeof researchDriveFiles.$inferSelect, "key" | "fileId" | "connectionId" | "size">;

async function checkedSource(file: ZoteroPdf) {
  const key = file.parts[0];
  if ((!file.groupId && !file.personalLibrary) || file.received !== file.size || !key || !isResearchDriveKey(key)) return null;
  const record = await driveFileRecord(key);
  if (!record?.claimedAt || record.size !== file.size || record.contentType !== "application/pdf") return null;
  return verifiedDriveRevision(record, file.digest);
}

async function verifiedDriveRevision(record: DrivePdf, digest: string) {
  const connection = await db.query.driveConnections.findFirst({ where: eq(driveConnections.id, record.connectionId) });
  if (!connection) return null;
  const token = await driveAccess(connection);
  if (!token) return null;
  const path = driveFiles + "/" + encodeURIComponent(record.fileId);
  const result = await driveRequest(path + "?fields=size,sha256Checksum,headRevisionId,trashed", token);
  if (!result.ok) return null;
  const data = await result.json();
  if (data.trashed || Number(data.size) !== record.size || data.sha256Checksum !== digest ||
      typeof data.headRevisionId !== "string" || !data.headRevisionId) return null;
  return { key: record.key, fileId: record.fileId, revisionId: data.headRevisionId as string, path, token };
}

export async function preparePublication(file: ZoteroPdf) {
  return pinDriveRevision(await checkedSource(file));
}

export async function prepareTransferredPublication(record: DrivePdf, digest: string) {
  return pinDriveRevision(await verifiedDriveRevision(record, digest));
}

async function pinDriveRevision(source: Awaited<ReturnType<typeof verifiedDriveRevision>>) {
  if (!source) return null;
  const result = await driveRequest(source.path + "/revisions/" + encodeURIComponent(source.revisionId), source.token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ keepForever: true }),
  });
  return result.ok ? { driveKey: source.key, driveFileId: source.fileId, driveRevisionId: source.revisionId } : null;
}

export async function readPublishedPdf(file: ZoteroPdf, grant: Publication, range?: string) {
  const source = await checkedSource(file);
  if (!source || source.key !== grant.driveKey || source.fileId !== grant.driveFileId || source.revisionId !== grant.driveRevisionId) return null;
  // Fetch the approved revision even if the account holder changes Drive after our check.
  const url = source.path + "/revisions/" + encodeURIComponent(source.revisionId) + "?alt=media";
  const result = await driveRequest(url, source.token, {
    headers: range ? { Range: range } : undefined,
    signal: AbortSignal.timeout(180_000),
  });
  return result.ok ? result : null;
}
