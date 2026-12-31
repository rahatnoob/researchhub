import { and, count, desc, eq, isNull, sum, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { researchDriveFiles, researchGroups, zoteroDriveUploads, zoteroFiles as files } from "@/db/schema";
import { decrypt, encrypt, sha256 } from "@/lib/crypto";
import { storageReady, connector, storageScope, QUOTA, PART } from "@/lib/zotero";
import { getCurrentUser, gateError } from "@/lib/auth";
import { saveFile, readFile, deleteFile } from "@/lib/storage";
import { viewZoteroPdf } from "@/lib/zotero-pdf";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { researchDestination } from "@/lib/drive-policy";
import { driveOAuth } from "@/lib/personal-drive";
import { driveFileRecord, fetchDriveFile, openDriveUpload, sendDrivePart } from "@/lib/research-drive";
import { isResearchDriveKey, MAX_RESEARCH_UPLOAD, researchDriveKey } from "@/lib/storage-drive-key";

const fail = (status: number, error: string) => Response.json({ error }, { status });
const missing = () => fail(404, "File unavailable");
const limited = async (owner: string) => {
  const limit = await rateLimit("zotero", owner, owner);
  return limit.ok ? null : tooManyRequests(limit);
};
const metadata = z.object({
  name: z.string().max(180),
  size: z
    .number()
    .int()
    .positive()
    .max(MAX_RESEARCH_UPLOAD),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
type Scope = NonNullable<Awaited<ReturnType<typeof connector>>>;
function owned(auth: Scope) {
  return and(eq(files.owner, auth.owner), auth.groupId ? eq(files.groupId, auth.groupId) : isNull(files.groupId));
}
async function connectorDestination(auth: Scope) {
  const group = auth.groupId ? await db.query.researchGroups.findFirst({
    where: eq(researchGroups.id, auth.groupId),
  }) : null;
  if (auth.groupId && !group) return { type: "unavailable", message: "Group unavailable" } as const;
  return researchDestination(auth.owner, group?.tenantId ?? null, auth.groupId);
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const id = params.get("id");
  const auth = await connector(req);
  if (!id) {
    if (!auth) return fail(401, "Connector key required");
    const limit = await limited(auth.owner);
    if (limit) return limit;
    const entries = await db
      .select({ id: files.id, name: files.name, size: files.size, digest: files.digest, received: files.received })
      .from(files)
      .where(and(owned(auth), eq(files.personalLibrary, false)))
      .orderBy(desc(files.createdAt), desc(sql`rowid`));
    return Response.json(
      { part: PART, path: auth.path, folder: sha256(auth.owner).slice(0, 20), group: !!auth.groupId, entries },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const [file] = await db
    .select()
    .from(files)
    .where(and(eq(files.id, id), eq(files.size, files.received)));
  if (!file) return missing();
  if (auth) {
    if (file.personalLibrary || auth.owner !== file.owner || auth.groupId !== file.groupId) return missing();
  } else {
    const user = await getCurrentUser();
    if (!user || gateError(user)) return missing();
    if (file.groupId ? !(await storageScope(user.id, file.groupId)) : user.id !== file.owner) return missing();
  }
  if (params.get("view") === "1") return viewZoteroPdf(file, req);
  const part = params.get("part");
  const index = part === null ? 0 : part === "" ? Number.NaN : Number(part);
  if (!Number.isSafeInteger(index) || index < 0 || index * PART >= file.size) return missing();
  let stream: ReadableStream<Uint8Array> | null | undefined;
  const driveKey = file.parts[0];
  if (driveKey && isResearchDriveKey(driveKey)) {
    const record = await driveFileRecord(driveKey);
    if (!record?.claimedAt || record.size !== file.size) return missing();
    const start = index * PART;
    const end = Math.min(file.size, start + PART) - 1;
    const result = await fetchDriveFile(record, `bytes=${start}-${end}`).catch(() => null);
    if (result?.status !== 206) {
      await result?.body?.cancel();
      return missing();
    }
    stream = result.body;
  } else if (file.parts[index]) {
    stream = (await readFile(file.parts[index]))?.stream;
  }
  if (!stream) return missing();
  return new Response(stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(req: Request) {
  const auth = await connector(req);
  if (!auth) return fail(401, "Connector key required");
  const limit = await limited(auth.owner);
  if (limit) return limit;
  if (Number(req.headers.get("content-length") ?? Infinity) > 2048) return fail(413, "Invalid metadata");
  const parsed = metadata.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(400, "Invalid metadata or file exceeds 95 MiB");
  const { name, size, digest } = parsed.data;
  if (
    auth.groupId
      ? !name.toLowerCase().endsWith(".pdf") || /[\\/]/.test(name) || Array.from(name).some((c) => c.charCodeAt(0) < 32)
      : !/^([A-Z0-9]{8}\.(zip|prop)|lastsync(\.txt)?)$/.test(name)
  )
    return fail(400, "Wrong file type for connector scope");
  const [previous] = await db.select().from(files).where(and(owned(auth), eq(files.name, name)))
    .orderBy(desc(files.createdAt), desc(sql`rowid`)).limit(1);
  if (previous?.digest === digest && previous.size === size) {
    return Response.json({ id: previous.id, received: previous.received });
  }
  const destination = await connectorDestination(auth);
  const config = driveOAuth();
  if (destination.type === "unavailable") return fail(409, destination.message);
  if (destination.type === "legacy" && !storageReady()) return fail(503, "Private storage unavailable");
  const contentType = auth.groupId ? "application/pdf" : "application/octet-stream";
  const upload = destination.type === "drive" && config
    ? await openDriveUpload(destination.connection, name, contentType, size).catch(() => null)
    : null;
  if (destination.type === "drive" && (!upload || !config)) return fail(503, "Could not start the Drive upload.");

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(files)
      .where(and(owned(auth), eq(files.name, name)))
      .orderBy(desc(files.createdAt), desc(sql`rowid`))
      .limit(1);
    if (existing && existing.digest === digest && existing.size === size)
      return Response.json({ id: existing.id, received: existing.received });
    const [usage] = await tx
      .select({ bytes: sum(files.size), count: count() })
      .from(files)
      .where(eq(files.owner, auth.owner));
    if (!Number.isFinite(QUOTA) || Number(usage.bytes) + size > QUOTA || usage.count >= 30000)
      return fail(413, "ResearchHub storage quota reached. Remove old backups.");
    const [row] = await tx
      .insert(files)
      .values({ name, size, digest, groupId: auth.groupId, owner: auth.owner })
      .returning({ id: files.id, received: files.received });
    if (upload && config && destination.type === "drive") {
      await tx.insert(zoteroDriveUploads).values({
        zoteroFileId: row.id, connectionId: destination.connection.id,
        session: encrypt(upload, config.key).toString("base64"),
      });
    }
    return Response.json(row);
  });
}

export async function PUT(req: Request) {
  const auth = await connector(req);
  if (!auth) return fail(401, "Connector key required");
  const limit = await limited(auth.owner);
  if (limit) return limit;
  const params = new URL(req.url).searchParams;
  const [file] = await db
    .select()
    .from(files)
    .where(and(owned(auth), eq(files.id, params.get("id") ?? "")));
  if (!file) return missing();
  if (file.size === file.received || params.get("offset") !== String(file.received))
    return fail(409, "Recheck upload position");
  const length = Math.min(PART, file.size - file.received);
  if (Number(req.headers.get("content-length")) !== length) return fail(400, "Incorrect part length");
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length !== length) return fail(400, "Truncated part");
  if (auth.groupId && !file.received && new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-")
    return fail(400, "Expected a PDF");
  const destination = await connectorDestination(auth);
  const pending = await db.query.zoteroDriveUploads.findFirst({ where: eq(zoteroDriveUploads.zoteroFileId, file.id) });
  if (pending) {
    const config = driveOAuth();
    if (!config || destination.type !== "drive" || destination.connection.id !== pending.connectionId) {
      return fail(409, "The Drive destination changed. Remove this incomplete upload and retry.");
    }
    const session = decrypt(Buffer.from(pending.session, "base64"), config.key).toString();
    const part = await sendDrivePart(session, bytes, file.received, file.size);
    if (!part) return fail(502, "Google Drive did not confirm this upload. Retry or remove the incomplete upload.");
    return db.transaction(async (tx) => {
      const [record] = await tx.select().from(files).where(eq(files.id, file.id));
      if (!record || record.received !== file.received) return fail(409, "Recheck upload position");
      const parts: string[] = [];
      if (part.fileId) {
        const key = researchDriveKey("zotero/" + file.id + "/", auth.groupId ? "pdf" : "bin");
        await tx.insert(researchDriveFiles).values({
          key, fileId: part.fileId, connectionId: pending.connectionId,
          uploadedBy: auth.owner, size: file.size, claimedAt: new Date(),
          contentType: auth.groupId ? "application/pdf" : "application/octet-stream",
        });
        parts.push(key);
        await tx.delete(zoteroDriveUploads).where(eq(zoteroDriveUploads.zoteroFileId, file.id));
      }
      const [saved] = await tx.update(files).set({ received: part.received, parts })
        .where(eq(files.id, file.id)).returning({ received: files.received });
      return Response.json(saved);
    });
  }
  if (destination.type !== "legacy") return fail(409, "The storage policy changed. Remove this incomplete upload and retry.");
  if (!storageReady()) return fail(503, "Private storage unavailable");
  const key = "zotero/" + file.id + "/" + crypto.randomUUID();
  await saveFile(key, bytes, "application/octet-stream");
  const [saved] = await db
    .update(files)
    .set({ parts: [...file.parts, key], received: file.received + length })
    .where(and(eq(files.id, file.id), eq(files.received, file.received)))
    .returning({ received: files.received });
  if (!saved) {
    await deleteFile(key);
    return fail(409, "Recheck upload position");
  }
  return Response.json(saved);
}
