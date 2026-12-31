// =============================================================
// FILE STORAGE — every read and write of uploaded files goes
// through here, so the rest of the app never cares WHERE files live.
//
// Drive files use a reserved key and a database record. Other keys still
// use one of the legacy drivers selected by the environment:
//   • Vercel Blob (private store) when BLOB_READ_WRITE_TOKEN is set.
//     Used on the live site, because Vercel's own disk forgets files.
//   • The local disk otherwise: the folder named by UPLOADS_DIR
//     (default "uploads"). Used in development and by the e2e tests.
//
// A file's "key" is its path inside the store, e.g.
//   submissions/<submissionId>/v2-my-paper.pdf
// Files are never public: downloads go through the permission check
// in /api/files/[versionId].
// (No "server-only" import: the seed script uses this file too.)
// The "turbopackIgnore" comments tell the bundler these paths are only
// known at run time, so it shouldn't try to pack the whole project.
// =============================================================

import { createReadStream } from "node:fs";
import { mkdir, open, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { del, get, head, list, put } from "@vercel/blob";
import { isResearchDriveKey, isResearchWorkflowKey } from "./storage-drive-key";

// true on the live site (a Blob store is connected)
export function usesBlob() {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

// Keys are always simple relative paths. Refuse anything odd before it
// reaches either driver (e.g. "../.env", "/etc/passwd", "a\\b").
function checkKey(key: string) {
  if (!/^[a-z0-9][a-z0-9/_.-]*$/i.test(key) || key.includes("..") || key.includes("//")) {
    throw new Error("Bad file key");
  }
  return key;
}

// ---------------- local disk driver ----------------

function root() {
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.UPLOADS_DIR ?? "uploads");
}

// Turn a key into a real path, refusing anything that escapes the folder
function resolveKey(key: string) {
  const full = path.resolve(/*turbopackIgnore: true*/ root(), checkKey(key));
  if (!full.startsWith(root() + path.sep)) throw new Error("Bad file key");
  return full;
}

// ---------------- the API the app uses ----------------

export async function saveFile(key: string, bytes: Uint8Array, contentType = "application/pdf") {
  if (isResearchDriveKey(key)) throw new Error("Drive keys require a Drive upload");
  if (usesBlob()) {
    await put(checkKey(key), Buffer.from(bytes), { access: "private", contentType, allowOverwrite: true, addRandomSuffix: false });
    return;
  }
  const full = resolveKey(key);
  await mkdir(/*turbopackIgnore: true*/ path.dirname(full), { recursive: true });
  await writeFile(/*turbopackIgnore: true*/ full, bytes);
}

// A stream of the file's bytes plus its size, or null if the file is missing
export async function readFile(key: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null> {
  try {
    const driveKey = isResearchDriveKey(checkKey(key));
    if (driveKey || (process.env.GOOGLE_DRIVE_CLIENT_ID && isResearchWorkflowKey(key))) {
      const { driveFileRecord, fetchDriveFile } = await import("./research-drive");
      const file = await driveFileRecord(key);
      if (file?.claimedAt) {
        const result = await fetchDriveFile(file);
        return result?.body ? { stream: result.body, size: file.size } : null;
      }
      if (driveKey || file) return null;
    }
    if (usesBlob()) {
      const result = await get(checkKey(key), { access: "private" });
      if (!result || result.statusCode !== 200) return null;
      return { stream: result.stream, size: result.blob.size };
    }
    const full = resolveKey(key);
    const info = await stat(/*turbopackIgnore: true*/ full);
    if (!info.isFile()) return null;
    return { stream: Readable.toWeb(createReadStream(/*turbopackIgnore: true*/ full)) as ReadableStream<Uint8Array>, size: info.size };
  } catch {
    return null;
  }
}

// The file's size and its first few bytes (to check what kind of file it
// really is), or null if it doesn't exist. Reads only the start of the file.
export async function inspectFile(key: string, byteCount = 8): Promise<{ size: number; firstBytes: Uint8Array } | null> {
  try {
    if (isResearchDriveKey(checkKey(key))) {
      const { driveFileRecord, fetchDriveFile } = await import("./research-drive");
      const file = await driveFileRecord(key);
      if (!file) return null;
      const result = await fetchDriveFile(file, `bytes=0-${Math.min(file.size, byteCount) - 1}`);
      if (result?.status !== 206) {
        await result?.body?.cancel();
        return null;
      }
      return { size: file.size, firstBytes: new Uint8Array(await result.arrayBuffer()) };
    }
    if (usesBlob()) {
      const info = await head(checkKey(key));
      // Ask the store for just the first bytes (an HTTP "Range" request)
      const result = await get(key, { access: "private", useCache: false, headers: { Range: `bytes=0-${byteCount - 1}` } });
      if (!result || !result.stream) return null;
      const reader = result.stream.getReader();
      const chunks: number[] = [];
      while (chunks.length < byteCount) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(...value.slice(0, byteCount - chunks.length));
      }
      await reader.cancel();
      return { size: info.size, firstBytes: new Uint8Array(chunks) };
    }
    const full = resolveKey(key);
    const handle = await open(/*turbopackIgnore: true*/ full, "r");
    try {
      const info = await handle.stat();
      const buffer = new Uint8Array(byteCount);
      const { bytesRead } = await handle.read(buffer, 0, byteCount, 0);
      return { size: info.size, firstBytes: buffer.slice(0, bytesRead) };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

// Migration reads bypass the registry so the original can be compared with the copy.
export async function legacyFileSize(key: string) {
  if (usesBlob()) return (await head(checkKey(key))).size;
  const info = await stat(/*turbopackIgnore: true*/ resolveKey(key));
  return info.isFile() ? info.size : null;
}

export async function readLegacyRange(key: string, start: number, end: number, size: number) {
  const length = end - start + 1;
  if (usesBlob()) {
    const result = await get(checkKey(key), { access: "private", useCache: false, headers: { Range: `bytes=${start}-${end}` } });
    if (!result?.stream) return null;
    const range = result.headers.get("content-range");
    if (range !== `bytes ${start}-${end}/${size}` && !(start === 0 && length === size && result.blob.size === size)) {
      await result.stream.cancel();
      return null;
    }
    const bytes = new Uint8Array(await new Response(result.stream).arrayBuffer());
    return bytes.length === length ? bytes : null;
  }
  const file = await open(/*turbopackIgnore: true*/ resolveKey(key), "r");
  try {
    if ((await file.stat()).size !== size) return null;
    const buffer = new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      const { bytesRead } = await file.read(buffer, offset, length - offset, start + offset);
      if (!bytesRead) return null;
      offset += bytesRead;
    }
    return buffer;
  } finally {
    await file.close();
  }
}

// Delete one file (no error if it's already gone)
export async function deleteFile(key: string) {
  try {
    const driveKey = isResearchDriveKey(checkKey(key));
    if (driveKey || (process.env.GOOGLE_DRIVE_CLIENT_ID && isResearchWorkflowKey(key))) {
      const { driveFileRecord, discardDriveFile } = await import("./research-drive");
      const file = await driveFileRecord(key);
      if (file) await discardDriveFile(file);
      if (driveKey) return;
    }
    if (usesBlob()) await del(checkKey(key));
    else await unlink(/*turbopackIgnore: true*/ resolveKey(key));
  } catch {
    // already gone
  }
}

// Delete files under a workflow folder after its database references are removed.
export async function removeFolder(key: string) {
  const prefix = checkKey(key).replace(/\/?$/, "/");
  if (process.env.GOOGLE_DRIVE_CLIENT_ID) {
    const { discardDriveFolder } = await import("./research-drive");
    await discardDriveFolder(prefix).catch(() => {});
  }
  if (usesBlob()) {
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor });
      if (page.blobs.length) await del(page.blobs.map((b) => b.url));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return;
  }
  await rm(/*turbopackIgnore: true*/ resolveKey(key), { recursive: true, force: true });
}
