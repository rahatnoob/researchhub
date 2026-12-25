// =============================================================
// FILE STORAGE — every read and write of uploaded files goes
// through here, so the rest of the app never cares WHERE files live.
//
// Two "drivers", picked from the environment:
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

// Delete one file (no error if it's already gone)
export async function deleteFile(key: string) {
  try {
    if (usesBlob()) await del(checkKey(key));
    else await unlink(/*turbopackIgnore: true*/ resolveKey(key));
  } catch {
    // already gone
  }
}

// Delete a whole folder of files (used by the seed script when it resets sample data)
export async function removeFolder(key: string) {
  if (usesBlob()) {
    const prefix = checkKey(key).replace(/\/?$/, "/");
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
