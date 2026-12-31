import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { davEntries } from "@/db/schema";
import { safeEqual, sign } from "@/lib/crypto";
import { driveAccess, driveFiles, driveRequest, personalDrive } from "@/lib/personal-drive";
import { DAV_SCOPE, QUOTA, storageScope, zoteroIdentity } from "@/lib/zotero";
import { DAV_NAME, MAX_UPLOAD } from "../../../../../workers/webdav/protocol";

const command = z.object({
  operation: z.enum(["check", "list", "stat", "read", "prepare", "commit", "delete"]),
  password: z.string().regex(/^rh_[\w-]{43}$/),
  name: z.string().regex(DAV_NAME).optional(),
  size: z.number().int().positive().max(MAX_UPLOAD).optional(),
  fileId: z.string().regex(/^[\w-]{1,200}$/).optional(),
  previous: z.string().regex(/^[\w-]{1,200}$/).nullable().optional(),
  receipt: z.string().optional(),
});

const status = (code: number) => new Response(null, { status: code });
const json = (data: unknown) => Response.json(data, { headers: { "Cache-Control": "no-store" } });

async function trash(fileId: string, token: string) {
  await driveRequest(driveFiles + "/" + encodeURIComponent(fileId), token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true }),
  }).catch(() => null);
}

export async function POST(request: Request) {
  const secret = process.env.WEBDAV_INTERNAL_SECRET;
  if (!secret || !safeEqual(request.headers.get("authorization") ?? "", "Bearer " + secret)) return status(403);
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return status(400);
  const { operation, password, name, size, fileId, previous, receipt } = parsed.data;
  const identity = await zoteroIdentity(password);
  if (!identity || identity.scope !== DAV_SCOPE || !(await storageScope(identity.user.id, null))) return status(401);
  const connection = await personalDrive(identity.user.id);
  if (!connection?.sealedToken) return status(503);
  const filter = eq(davEntries.connectionId, connection.id);

  if (operation === "check") return json({});
  if (operation === "list") {
    const entries = await db.select().from(davEntries).where(filter).limit(30001);
    return entries.length > 30000 ? status(507) : json({ entries });
  }
  if (!name) return status(400);
  const key = and(filter, eq(davEntries.name, name));
  const [entry] = await db.select().from(davEntries).where(key);
  if (operation === "stat") return entry ? json({ entries: [entry] }) : status(404);
  if ((operation === "read" || operation === "delete") && !entry) return status(404);
  const token = await driveAccess(connection);
  if (!token) return status(503);

  if (operation === "read") return json({ entry, token });
  if (operation === "delete") {
    const deleted = await db.delete(davEntries).where(and(key, eq(davEntries.fileId, entry.fileId))).returning();
    if (!deleted.length) return status(409);
    await trash(entry.fileId, token);
    return status(204);
  }
  if (size === undefined) return status(400);
  const receiptFor = (id: string, old: string | null) => sign(JSON.stringify([connection.id, name, size, id, old]));

  if (operation === "prepare") {
    const ids = await driveRequest(driveFiles + "/generateIds?count=1", token);
    if (!ids.ok) return status(502);
    const { ids: [nextId] } = await ids.json();
    const session = await driveRequest("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", token, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Upload-Content-Length": String(size) },
      body: JSON.stringify({ id: nextId, name, parents: [connection.folderId] }),
    });
    const upload = session.headers.get("Location");
    if (!session.ok || !upload) return status(session.status === 403 ? 507 : 502);
    const before = entry?.fileId ?? null;
    return json({ upload, fileId: nextId, previous: before, receipt: receiptFor(nextId, before) });
  }

  if (!fileId || previous === undefined || !receipt || !safeEqual(receipt, receiptFor(fileId, previous))) return status(403);
  if (entry?.fileId === fileId) return status(204);
  const check = await driveRequest(driveFiles + "/" + encodeURIComponent(fileId) + "?fields=id,size,parents,trashed", token);
  if (!check.ok) return status(502);
  const stored = await check.json();
  if (stored.trashed || Number(stored.size) !== size || !stored.parents?.includes(connection.folderId)) return status(409);

  const commit = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(davEntries).where(key);
    if (current?.fileId === fileId) return 204;
    if ((current?.fileId ?? null) !== previous) return 409;
    const [usage] = await tx.select({
      count: sql<number>`count(*)`,
      bytes: sql<number>`coalesce(sum(${davEntries.size}), 0)`,
    }).from(davEntries).where(filter);
    const bytes = Number(usage.bytes) - (current?.size ?? 0) + size;
    if ((Number(usage.count) >= 30000 && !current) || !Number.isFinite(QUOTA) || bytes > QUOTA) return 507;
    const update = { fileId, size, updatedAt: new Date() };
    await tx.insert(davEntries).values({ connectionId: connection.id, name, ...update })
      .onConflictDoUpdate({ target: [davEntries.connectionId, davEntries.name], set: update });
    return current ? 204 : 201;
  });
  // Never trash a staged file on a rejected commit. A concurrent retry could already have published it.
  if (commit === 204 && previous && previous !== fileId) await trash(previous, token);
  return status(commit);
}
